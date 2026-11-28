const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const GRACE = 20000;
const RETRY = 60000;
const WINDOW = 300000;
const MAX_ATTEMPTS = 3;
const POLL = 5000;
const REQUIRED = ['GetInputList', 'GetInputSettings', 'GetSourceActive', 'PressInputPropertiesButton'];

// OBS WebSocket v5 uses two base64 SHA-256 rounds for authentication.
const sha = (value) => createHash('sha256').update(value).digest('base64');

// Accept only local connection settings; credentials are persisted by main, never here.
function configuration(value) {
	if (!value || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535 ||
		typeof value.password !== 'string' || value.password.length > 1024)
		throw Error('Неверные настройки OBS WebSocket');
	return { port: value.port, password: value.password };
}

class ObsSocket {
	constructor(config, WebSocketImpl = globalThis.WebSocket) {
		this.config = configuration(config);
		this.WebSocket = WebSocketImpl;
		this.pending = new Map();
		this.ready = false;
	}

	// Connect to loopback only, without subscribing to scene or stream events.
	connect() {
		this.close();
		return new Promise((resolve, reject) => {
			let ws;
			try { ws = this.ws = new this.WebSocket(`ws://127.0.0.1:${this.config.port}`); }
			catch { reject(Error('Нет соединения с OBS WebSocket')); return; }
			const fail = () => {
				reject(Error('OBS отключён или пароль не принят'));
				this.close();
			};
			this.rejectConnect = reject;
			this.connectTimer = setTimeout(fail, 5000);
			ws.onmessage = (event) => {
				if (this.ws !== ws || typeof event.data !== 'string' || event.data.length > 2097152) return;
				let msg;
				try { msg = JSON.parse(event.data); } catch { return; }
				const { op, d } = msg || {};
				if (!d || typeof d !== 'object') return;
				if (op === 0 && !this.ready) {
					const identity = { rpcVersion: 1, eventSubscriptions: 0 };
					if (d.authentication) {
						const { salt, challenge } = d.authentication;
						if (typeof salt !== 'string' || typeof challenge !== 'string' || salt.length > 1024 || challenge.length > 1024) return fail();
						identity.authentication = sha(sha(this.config.password + salt) + challenge);
					}
					try { ws.send(JSON.stringify({ op: 1, d: identity })); } catch { fail(); }
				}
				if (op === 2) {
					clearTimeout(this.connectTimer);
					this.rejectConnect = null;
					this.ready = true;
					resolve();
				}
				if (op === 7) {
					const request = this.pending.get(d.requestId);
					if (!request) return;
					clearTimeout(request.timer);
					this.pending.delete(d.requestId);
					if (d.requestStatus?.result === true) request.resolve(d.responseData || {});
					else request.reject(Error('OBS отклонил запрос'));
				}
			};
			ws.onerror = fail;
			ws.onclose = fail;
		});
	}

	// Bound pending requests and make every wait cancellable on disconnect.
	request(type, data = {}) {
		if (!this.ready) return Promise.reject(Error('OBS не подключён'));
		if (this.pending.size >= 32) return Promise.reject(Error('Слишком много запросов к OBS'));
		return new Promise((resolve, reject) => {
			const id = randomUUID();
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(Error('OBS не ответил'));
			}, 5000);
			this.pending.set(id, { resolve, reject, timer });
			try {
				this.ws.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id, requestData: data } }));
			} catch {
				clearTimeout(timer);
				this.pending.delete(id);
				reject(Error('Нет соединения с OBS WebSocket'));
			}
		});
	}

	// Closing during authentication must settle that promise too.
	close() {
		this.ready = false;
		clearTimeout(this.connectTimer);
		this.rejectConnect?.(Error('OBS отключён'));
		this.rejectConnect = null;
		const ws = this.ws;
		this.ws = null;
		if (ws) {
			ws.onmessage = ws.onerror = ws.onclose = null;
			try { ws.close(); } catch {}
		}
		for (const request of this.pending.values()) {
			clearTimeout(request.timer);
			request.reject(Error('OBS отключён'));
		}
		this.pending.clear();
	}
}

class ObsRecovery {
	constructor({ overlay, store, config = null, changed = () => {}, now = Date.now, connect = (value) => new ObsSocket(value) }) {
		Object.assign(this, { overlay, store, changed, now, connect });
		this.config = config ? configuration(config) : null;
		this.status = 'Не подключено';
		this.missingSince = null;
		this.attempts = [];
		this.lastRecovery = 0;
		this.nextConnectAt = 0;
		this.generation = 0;
		this.socket = null;
	}

	// The UI never receives connection credentials.
	view() {
		const enabled = !!this.store.meta('obsAutoRecover', false);
		return {
			configured: !!this.config,
			enabled,
			connected: !!this.socket?.ready,
			status: enabled ? this.status : 'Защита выключена',
			lastRecovery: this.lastRecovery,
		};
	}

	// Match only the exact HTTP address or the existing profile-local loader.
	owns(settings) {
		if (!settings) return false;
		if (settings.is_local_file) {
			const file = this.overlay.file?.();
			if (settings.is_local_file !== true || typeof file !== 'string' || !path.isAbsolute(file) ||
				typeof settings.local_file !== 'string' || !path.isAbsolute(settings.local_file)) return false;
			try {
				const normalize = (value) => {
					const resolved = path.normalize(fs.realpathSync.native(value));
					return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
				};
				return normalize(settings.local_file) === normalize(file);
			} catch { return false; }
		}
		return typeof settings.url === 'string' && settings.url === this.overlay.url();
	}

	// A single timer also permits deterministic manual ticks in tests.
	start() {
		if (this.timer) return;
		this.closed = false;
		this.timer = setInterval(() => void this.tick(), POLL);
		this.timer.unref();
		void this.tick();
	}

	// Check capabilities after every connection, including reconnects after OBS restarts.
	async verify(socket) {
		const version = await socket.request('GetVersion');
		for (const name of REQUIRED) {
			if (!Array.isArray(version.availableRequests) || !version.availableRequests.includes(name))
				throw Error('Обновите OBS: отсутствует ' + name);
		}
	}

	// Probe explicit settings without writing passwords or enabling recovery implicitly.
	async configure(value) {
		if (this.busy || this.configuring)
			throw Error('Проверяется соединение с OBS. Повторите через несколько секунд.');
		const config = configuration(value);
		const generation = ++this.generation;
		this.configuring = true;
		let probe;
		try {
			probe = this.probe = this.connect(config);
			await probe.connect();
			await this.verify(probe);
			if (this.closed || generation !== this.generation) throw Error('Проверка OBS отменена');
			this.socket?.close();
			this.config = config;
			this.socket = this.store.meta('obsAutoRecover', false) ? probe : null;
			this.status = 'OBS подключён';
			this.missingSince = null;
			this.nextConnectAt = 0;
			this.changed();
			return this.view();
		} finally {
			if (probe !== this.socket) probe?.close();
			if (this.probe === probe) this.probe = null;
			if (generation === this.generation) this.configuring = false;
		}
	}

	// Adopt offline setup without connecting or resetting the recovery budget.
	usePrepared(value) {
		const config = configuration(value);
		this.generation++;
		this.socket?.close();
		this.probe?.close();
		this.socket = this.probe = null;
		this.configuring = false;
		this.config = config;
		this.status = 'Защита настроена. Запустите OBS';
		this.missingSince = null;
		this.nextConnectAt = 0;
		this.changed();
		return this.view();
	}

	// Cancel stale asynchronous work after disable, reconfiguration or disposal.
	current(generation, socket) {
		return !this.closed && generation === this.generation && socket === this.socket && !!this.store.meta('obsAutoRecover', false);
	}

	// Aggregate heartbeats cannot identify a particular input in an ambiguous set.
	sourceHealth(health, ownedCount, activeCount) {
		const { obsClients, obsActiveClients, obsInactiveClients, obsUnknownClients } = health;
		const counts = [obsClients, obsActiveClients, obsInactiveClients, obsUnknownClients];
		if (counts.some((count) => !Number.isInteger(count) || count < 0) ||
			obsClients !== obsActiveClients + obsInactiveClients + obsUnknownClients || obsUnknownClients > 0) return 'unknown';
		if (obsActiveClients === 0) return 'missing';
		if (ownedCount === 1 && activeCount === 1 && obsClients === 1 && obsActiveClients === 1) return 'healthy';
		return 'unknown';
	}

	// Refresh at most one active exact-URL browser source within each retry interval.
	async tick() {
		if (!this.config || !this.store.meta('obsAutoRecover', false) || this.closed) {
			if (this.socket) this.generation++;
			this.socket?.close();
			this.socket = null;
			this.missingSince = null;
			return;
		}
		if (this.busy || this.configuring) return;
		this.busy = true;
		const generation = this.generation;
		let socket = this.socket;
		try {
			const health = this.overlay.view();
			if (health.error) {
				this.status = 'Локальный оверлей недоступен';
				this.missingSince = null;
				return;
			}
			if (!socket?.ready) {
				if (this.now() < this.nextConnectAt) return;
				this.nextConnectAt = this.now() + POLL;
				socket?.close();
				socket = this.socket = this.connect(this.config);
				await socket.connect();
				if (!this.current(generation, socket)) return;
				await this.verify(socket);
			}
			if (!this.current(generation, socket)) return;
			const result = await socket.request('GetInputList', { inputKind: 'browser_source' });
			if (!this.current(generation, socket)) return;
			if (!Array.isArray(result.inputs) || result.inputs.length > 256) {
				this.missingSince = null;
				this.status = 'Активность источников OBS не определена';
				return;
			}
			let matched = 0;
			const active = [];
			for (const input of result.inputs) {
				if (!input || input.inputKind !== 'browser_source' || typeof input.inputName !== 'string' || input.inputName.length > 512) continue;
				const target = { inputName: input.inputName };
				const first = await socket.request('GetInputSettings', target);
				if (!this.current(generation, socket)) return;
				if (first.inputKind !== 'browser_source' || !this.owns(first.inputSettings)) continue;
				matched++;
				const state = await socket.request('GetSourceActive', { sourceName: input.inputName });
				if (!this.current(generation, socket)) return;
				if (state.videoActive !== true) continue;
				active.push(target);
			}
			if (!matched || !active.length) {
				this.missingSince = null;
				this.status = matched ? 'Источник неактивен в текущей сцене' : 'Источник с текущим URL не найден в OBS';
				return;
			}
			const live = this.overlay.view();
			if (live.error) { this.missingSince = null; return; }
			const healthState = this.sourceHealth(live, matched, active.length);
			if (healthState !== 'missing') {
				this.missingSince = null;
				this.status = healthState === 'healthy' ? 'Источник OBS отвечает' : 'Активность источников OBS не определена';
				return;
			}
			this.missingSince ??= this.now();
			this.status = 'Ожидание источника OBS';
			if (this.now() - this.missingSince < GRACE) return;
			this.attempts = this.attempts.filter((at) => this.now() - at < WINDOW);
			if (this.attempts.length >= MAX_ATTEMPTS) {
				this.status = 'Источник не восстановлен: проверьте OBS';
				return;
			}
			if (this.attempts.length && this.now() - this.attempts.at(-1) < RETRY) return;
			const target = active[0];
			// Recheck both activity and ownership immediately before the bounded refresh.
			const state = await socket.request('GetSourceActive', { sourceName: target.inputName });
			if (!this.current(generation, socket) || state.videoActive !== true) return;
			const current = await socket.request('GetInputSettings', target);
			const latest = this.overlay.view();
			if (!this.current(generation, socket) || latest.error) return;
			if (this.sourceHealth(latest, matched, active.length) !== 'missing') {
				this.missingSince = null;
				this.status = 'Активность источников OBS не определена';
				return;
			}
			if (current.inputKind !== 'browser_source' || !this.owns(current.inputSettings)) return;
			this.attempts.push(this.now());
			this.missingSince = this.now();
			await socket.request('PressInputPropertiesButton', { ...target, propertyName: 'refreshnocache' });
			if (!this.current(generation, socket)) return;
			this.lastRecovery = this.now();
			this.status = 'Источник обновлён; ожидание подключения';
			this.store.log?.('Автовосстановление OBS');
		} catch {
			if (this.current(generation, socket)) {
				this.status = 'Нет соединения с OBS WebSocket';
				socket?.close();
			}
		} finally {
			this.busy = false;
			if (!this.closed && generation === this.generation) this.changed();
		}
	}

	// Leave OBS scenes, streaming, recording and source settings untouched.
	close() {
		this.closed = true;
		this.generation++;
		clearInterval(this.timer);
		this.timer = null;
		this.socket?.close();
		this.probe?.close();
		this.socket = this.probe = null;
		this.configuring = false;
	}

	// Support both lifecycle names used by desktop services.
	dispose() {
		this.close();
	}
}

module.exports = { ObsSocket, ObsRecovery };

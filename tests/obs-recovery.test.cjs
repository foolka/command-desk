const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ObsRecovery, ObsSocket } = require('../core/obs-control.cjs');
const { prepareObs } = require('../core/obs-setup.cjs');

const URL = 'http://127.0.0.1:18857/lurk/test-private-token/';
const REQUIRED = ['GetInputList', 'GetInputSettings', 'GetSourceActive', 'PressInputPropertiesButton'];

// A fake OBS accepts only the explicitly allowed recovery requests.
function fixture(t) {
	const control = { now: 100000, healthy: 0, inactive: 0, unknown: 0, enabled: true, error: '', hook: null, failRefresh: false, connectError: false };
	const requests = [];
	const logs = [];
	const sockets = [];
	const sources = [
		{ inputName: 'other', inputKind: 'browser_source', settings: { url: 'https://other.test' }, active: true },
		{ inputName: 'ours', inputKind: 'browser_source', settings: { url: URL }, active: true },
	];
	let changed = 0;
	const connect = () => {
		const socket = {
			ready: false,
			closed: 0,
			async connect() {
				if (control.connectError) throw Error('Connection failed: private password must never reach status');
				this.ready = true;
			},
			close() { this.ready = false; this.closed++; },
			async request(type, data = {}) {
				assert.ok(['GetVersion', ...REQUIRED].includes(type), 'No scene, settings or streaming changes: ' + type);
				requests.push({ type, data });
				await control.hook?.(type, data);
				if (type === 'GetVersion') return { availableRequests: control.available || REQUIRED };
				if (type === 'GetInputList') {
					assert.deepEqual(data, { inputKind: 'browser_source' });
					return { inputs: sources.map(({ inputName, inputKind }) => ({ inputName, inputKind })) };
				}
				const input = sources.find((source) => source.inputName === (data.inputName || data.sourceName));
				assert.ok(input);
				if (type === 'GetInputSettings') return { inputKind: input.inputKind, inputSettings: { ...input.settings } };
				if (type === 'GetSourceActive') return { videoActive: input.active, videoShowing: true };
				if (type === 'PressInputPropertiesButton') {
					assert.equal(data.propertyName, 'refreshnocache');
					if (control.failRefresh) throw Error('Failed refresh');
					return {};
				}
			},
		};
		sockets.push(socket);
		return socket;
	};
	const recovery = new ObsRecovery({
		overlay: { url: () => URL, view: () => ({
			obsClients: control.healthy + control.inactive + control.unknown,
			obsActiveClients: control.healthy, obsInactiveClients: control.inactive, obsUnknownClients: control.unknown,
			error: control.error,
		}) },
		store: { meta: (key, fallback) => key === 'obsAutoRecover' ? control.enabled : fallback, log: (message) => logs.push(message) },
		config: { port: 4455, password: 'private-password' },
		now: () => control.now, connect, changed: () => { changed++; },
	});
	t.after(() => recovery.close());
	return {
		recovery, control, sources, requests, sockets, logs,
		advance: (ms) => { control.now += ms; },
		refreshes: () => requests.filter((item) => item.type === 'PressInputPropertiesButton'),
		changed: () => changed,
	};
}

test('static overlay recovery observes grace, exact ownership and a bounded retry budget', async (t) => {
	const f = fixture(t);
	await f.recovery.tick();
	assert.ok(f.requests.some((request) => request.type === 'GetInputList'));
	assert.equal(f.refreshes().length, 0);
	f.advance(19999);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 0);
	f.advance(1);
	await f.recovery.tick();
	assert.deepEqual(f.refreshes()[0].data, { inputName: 'ours', propertyName: 'refreshnocache' });
	assert.equal(f.requests.at(-2).type, 'GetInputSettings');
	assert.equal(f.requests.at(-3).type, 'GetSourceActive');
	for (let i = 0; i < 3; i++) { f.advance(60000); await f.recovery.tick(); }
	assert.equal(f.refreshes().length, 3);
	assert.match(f.recovery.view().status, /не восстановлен/);
	f.advance(120000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 4);
	assert.equal(JSON.stringify(f.recovery.view()).includes('private-password'), false);
	assert.equal(JSON.stringify(f.logs).includes('test-private-token'), false);
	assert.ok(f.recovery.lastRecovery > 0);
});

test('healthy, disabled, inactive and unavailable overlays are never refreshed', async (t) => {
	for (const mode of ['healthy', 'disabled', 'inactive', 'unavailable']) {
		const f = fixture(t);
		await f.recovery.tick();
		f.advance(30000);
		if (mode === 'healthy') f.control.healthy = 1;
		if (mode === 'disabled') f.control.enabled = false;
		if (mode === 'inactive') f.sources[1].active = false;
		if (mode === 'unavailable') f.control.error = 'EADDRINUSE';
		await f.recovery.tick();
		assert.equal(f.refreshes().length, 0, mode);
		if (mode === 'disabled') {
			assert.equal(f.recovery.socket, null);
			assert.equal(f.sockets[0].ready, false);
			assert.equal(f.recovery.view().status, 'Защита выключена');
		}
		if (mode === 'healthy') {
			assert.ok(f.requests.some((request) => request.type === 'GetInputList'));
			assert.equal(f.recovery.view().status, 'Источник OBS отвечает');
		}
	}
});

test('known inactive healthy clients cannot suppress recovery of the exact active broken source', async (t) => {
	const f = fixture(t);
	f.control.inactive = 1;
	f.sources.push({ inputName: 'background', inputKind: 'browser_source', settings: { url: URL }, active: false });
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 0);
	f.advance(20000);
	await f.recovery.tick();
	assert.deepEqual(f.refreshes().map((request) => request.data.inputName), ['ours']);
	assert.equal(f.recovery.attempts.length, 1);
	assert.equal(f.sources[2].active, false);
});

test('unknown, mixed and unbound heartbeats never prove all owned inputs healthy or trigger blind refresh', async (t) => {
	for (const mode of ['unknown', 'mixed-active', 'mixed-inactive', 'extra-client', 'legacy']) {
		const f = fixture(t);
		if (mode === 'unknown') f.control.unknown = 1;
		else f.control.healthy = 1;
		if (mode === 'mixed-active' || mode === 'mixed-inactive')
			f.sources.push({ inputName: 'second', inputKind: 'browser_source', settings: { url: URL }, active: mode === 'mixed-active' });
		if (mode === 'extra-client') f.control.healthy = 2;
		if (mode === 'legacy') f.recovery.overlay.view = () => ({ obsClients: 1, error: '' });
		await f.recovery.tick();
		f.advance(60000);
		await f.recovery.tick();
		assert.equal(f.recovery.view().status, 'Активность источников OBS не определена', mode);
		assert.equal(f.refreshes().length, 0, mode);
		assert.equal(f.recovery.attempts.length, 0, mode);
		assert.ok(f.requests.some((request) => request.type === 'GetInputSettings'), mode);
	}
});

test('unknown health arriving during the final ownership recheck cancels recovery', async (t) => {
	const f = fixture(t);
	await f.recovery.tick();
	f.advance(20000);
	let reads = 0;
	f.control.hook = async (type, data) => {
		if (type === 'GetInputSettings' && data.inputName === 'ours' && ++reads === 2) f.control.unknown = 1;
	};
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 0);
	assert.equal(f.recovery.view().status, 'Активность источников OBS не определена');
});

test('ownership never accepts prefixes, previews, another port, local files or another token', async (t) => {
	const f = fixture(t);
	assert.equal(f.recovery.owns({ url: URL }), true);
	for (const settings of [null, {}, { url: URL + 'extra' }, { url: URL + '?preview=1' }, { url: URL + '#x' },
		{ url: URL.slice(0, -1) }, { url: URL.replace('18857', '18858') }, { url: URL.replace('127.0.0.1', 'localhost') },
		{ url: URL.replace('test-private-token', 'another-token') }, { url: URL, is_local_file: true, local_file: 'profile/loader.html' }])
		assert.equal(f.recovery.owns(settings), false, JSON.stringify(settings));
	for (const inputKind of ['image_source', 'ffmpeg_source', 'scene']) {
		f.sources[1].inputKind = inputKind;
		await f.recovery.tick();
		f.advance(21000);
		await f.recovery.tick();
		assert.equal(f.refreshes().length, 0);
	}
});

test('local-file ownership uses the exact existing normalized realpath, never just a filename', async (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'command-lurker-local-'));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const file = path.join(root, 'Command Desk Lurkers OBS.html');
	const foreign = path.join(root, 'other', path.basename(file));
	fs.mkdirSync(path.dirname(foreign));
	fs.writeFileSync(file, '<!doctype html>');
	fs.writeFileSync(foreign, '<!doctype html>');
	const f = fixture(t);
	f.recovery.overlay.file = () => file;
	assert.equal(f.recovery.owns({ is_local_file: true, local_file: file }), true);
	assert.equal(f.recovery.owns({ is_local_file: true, local_file: path.join(root, 'other', '..', path.basename(file)) }), true);
	if (process.platform === 'win32')
		assert.equal(f.recovery.owns({ is_local_file: true, local_file: file.toUpperCase().replaceAll('\\', '/') }), true);
	for (const local_file of [foreign, '', path.basename(file), file + '?preview=1', file + '#preview', path.join(root, 'missing.html'), 'file:///' + file.replaceAll('\\', '/')])
		assert.equal(f.recovery.owns({ is_local_file: true, local_file, url: URL }), false, local_file);
	assert.equal(f.recovery.owns({ url: URL + '?preview=1', local_file: file }), false);
	f.sources[1].settings = { is_local_file: true, local_file: file };
	await f.recovery.tick();
	f.advance(20000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 1);
	f.advance(60000);
	f.control.hook = async (type) => {
		if (type === 'GetSourceActive') f.sources[1].settings.local_file = foreign;
	};
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 1);
	fs.unlinkSync(file);
	assert.equal(f.recovery.owns({ is_local_file: true, local_file: file }), false);
});

test('refresh rechecks ownership and health after asynchronous OBS calls', async (t) => {
	for (const mode of ['url', 'kind', 'heartbeat', 'disabled', 'error', 'closed']) {
		const f = fixture(t);
		await f.recovery.tick();
		f.advance(21000);
		f.control.hook = async (type) => {
			if (type !== 'GetSourceActive') return;
			if (mode === 'url') f.sources[1].settings.url = 'https://foreign.test';
			if (mode === 'kind') f.sources[1].inputKind = 'image_source';
			if (mode === 'heartbeat') f.control.healthy = 1;
			if (mode === 'disabled') f.control.enabled = false;
			if (mode === 'error') f.control.error = 'EADDRINUSE';
			if (mode === 'closed') f.recovery.close();
		};
		await f.recovery.tick();
		assert.equal(f.refreshes().length, 0, mode);
	}
});

test('transient health, reconnect, disable and reconfiguration do not reset refresh limits', async (t) => {
	const f = fixture(t);
	await f.recovery.tick();
	f.advance(20000);
	await f.recovery.tick();
	for (let i = 0; i < 5; i++) {
		f.control.healthy = 1;
		await f.recovery.tick();
		f.control.healthy = 0;
		await f.recovery.tick();
		f.advance(21000);
		await f.recovery.tick();
	}
	assert.equal(f.refreshes().length, 2);
	f.control.enabled = false;
	await f.recovery.tick();
	f.control.enabled = true;
	f.recovery.usePrepared({ port: 4455, password: 'new-secret' });
	await f.recovery.tick();
	f.advance(20000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 3);
	await f.recovery.configure({ port: 4455, password: 'another-secret' });
	await f.recovery.tick();
	f.advance(60000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 3);
	assert.equal(f.recovery.attempts.length, 3);
});

test('failed refreshes consume the same budget and connection retries are bounded', async (t) => {
	const f = fixture(t);
	f.control.failRefresh = true;
	await f.recovery.tick();
	f.advance(20000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 1);
	await f.recovery.tick();
	f.advance(59000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 1);
	f.advance(1000);
	await f.recovery.tick();
	assert.equal(f.refreshes().length, 2);
	f.control.connectError = true;
	await f.recovery.tick();
	const count = f.sockets.length;
	for (let i = 0; i < 10; i++) await f.recovery.tick();
	assert.equal(f.sockets.length, count);
	assert.equal(f.recovery.view().status.includes('private password'), false);
});

test('disabling while an OBS request is pending closes and cancels that recovery pass', async (t) => {
	const f = fixture(t);
	await f.recovery.tick();
	f.advance(21000);
	let release;
	const pending = new Promise((resolve) => { release = resolve; });
	let reached;
	const reachedRequest = new Promise((resolve) => { reached = resolve; });
	f.control.hook = async (type) => {
		if (type === 'GetInputList') { reached(); await pending; }
	};
	const tick = f.recovery.tick();
	await reachedRequest;
	f.control.enabled = false;
	await f.recovery.tick();
	assert.equal(f.recovery.socket, null);
	assert.equal(f.sockets[0].ready, false);
	release();
	await tick;
	assert.equal(f.refreshes().length, 0);
});

test('configuration validates capabilities, stays private and disconnects when disabled', async (t) => {
	const f = fixture(t);
	for (const value of [null, {}, { port: 1, password: '' }, { port: 4455.5, password: '' }, { port: 4455, password: 4 }, { port: 4455, password: 'x'.repeat(1025) }])
		await assert.rejects(f.recovery.configure(value), /Неверные настройки/);
	f.control.available = REQUIRED.slice(0, -1);
	await assert.rejects(f.recovery.configure({ port: 4455, password: '' }), /PressInputPropertiesButton/);
	assert.equal(f.sockets.at(-1).ready, false);
	f.control.available = REQUIRED;
	f.control.enabled = false;
	const view = await f.recovery.configure({ port: 4455, password: 'never-export', host: 'evil.test' });
	assert.equal(view.configured, true);
	assert.equal(view.connected, false);
	assert.equal(f.sockets.at(-1).ready, false);
	assert.deepEqual(f.recovery.config, { port: 4455, password: 'never-export' });
	assert.equal(JSON.stringify(view).includes('never-export'), false);
	assert.equal(f.refreshes().length, 0);
	assert.equal(f.logs.length, 0);
});

test('lifecycle calls are idempotent and disposal prevents future OBS actions', async (t) => {
	const f = fixture(t);
	f.control.enabled = false;
	f.recovery.start();
	const timer = f.recovery.timer;
	f.recovery.start();
	assert.equal(f.recovery.timer, timer);
	f.recovery.dispose();
	f.recovery.close();
	f.control.enabled = true;
	f.advance(600000);
	await f.recovery.tick();
	assert.equal(f.requests.length, 0);
	assert.equal(f.sockets.length, 0);
});

// All OBS configuration writes below target an isolated in-memory filesystem.
function setupFixture(initial = {}) {
	const file = 'isolated/config.json';
	const files = new Map([[file, typeof initial === 'string' ? initial : JSON.stringify(initial)]]);
	const backups = [];
	const writes = [];
	const control = { running: false, afterWrite: null };
	const io = {
		existsSync: (name) => files.has(name),
		readFileSync: (name) => { if (!files.has(name)) throw Error('Missing'); return files.get(name); },
		writeFileSync: (name, value, options) => {
			assert.equal(options.flag, 'wx');
			assert.equal(files.has(name), false);
			writes.push(name);
			files.set(name, value);
			control.afterWrite?.();
		},
		renameSync: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
		unlinkSync: (name) => files.delete(name),
	};
	const options = { io, running: () => control.running, backup: (raw) => backups.push(raw) };
	return { file, files, backups, writes, control, options };
}

test('prepareObs preserves unrelated fields, backs up first and never writes while OBS runs', () => {
	const original = { server_enabled: false, server_port: 4455, auth_required: false, unrelated: { preserve: true } };
	const f = setupFixture(original);
	f.control.running = true;
	assert.throws(() => prepareObs(f.file, f.options), /закройте OBS/);
	assert.deepEqual(f.writes, []);
	f.control.running = false;
	const result = prepareObs(f.file, f.options);
	assert.equal(result.prepared, true);
	assert.equal(result.config.port, 4455);
	assert.match(result.config.password, /^[a-zA-Z0-9_-]{32}$/);
	assert.deepEqual(JSON.parse(f.backups[0]), original);
	assert.deepEqual(JSON.parse(f.files.get(f.file)), { ...original, server_enabled: true, auth_required: true, server_password: result.config.password });
	f.control.running = true;
	assert.equal(prepareObs(f.file, f.options).prepared, false);
	assert.equal(f.writes.length, 1);
	assert.equal(f.backups.length, 1);
});

test('prepareObs preserves enabled unauthenticated servers and existing passwords', () => {
	for (const enabled of [true, false]) {
		const f = setupFixture({ server_enabled: enabled, auth_required: true, server_password: 'existing-secret', server_port: 4456 });
		assert.deepEqual(prepareObs(f.file, f.options).config, { port: 4456, password: 'existing-secret' });
		assert.equal(f.writes.length, enabled ? 0 : 1);
	}
	const f = setupFixture({ server_enabled: true, auth_required: false, server_port: 4455, server_password: 'unused' });
	f.control.running = true;
	assert.deepEqual(prepareObs(f.file, f.options), { config: { port: 4455, password: '' }, prepared: false });
	assert.equal(f.writes.length, 0);
});

test('prepareObs refuses corrupt settings, zero ports and changes during preparation', () => {
	for (const initial of ['{', 'null', '[]', { server_port: 0 }, { server_port: 65536 }, { server_port: 4455, auth_required: true, server_password: 1 }]) {
		const f = setupFixture(initial);
		assert.throws(() => prepareObs(f.file, f.options));
		assert.equal(f.writes.length, 0);
	}
	for (const during of ['backup', 'write-running', 'write-settings']) {
		const f = setupFixture({ server_enabled: false, server_port: 4455 });
		if (during === 'backup') f.options.backup = () => { f.control.running = true; };
		if (during === 'write-running') f.control.afterWrite = () => { f.control.running = true; };
		if (during === 'write-settings') f.control.afterWrite = () => { f.files.set(f.file, '{"userChanged":true}'); };
		assert.throws(() => prepareObs(f.file, f.options), /изменились/);
		assert.equal(f.files.size, 1);
		assert.equal(JSON.parse(f.files.get(f.file)).server_enabled, during === 'write-settings' ? undefined : false);
	}
});

// A minimal WebSocket harness never opens a real connection to OBS.
function socketFixture(t) {
	const sent = [];
	let ws;
	class FakeWebSocket {
		constructor(url) { this.url = url; ws = this; }
		send(value) { sent.push(JSON.parse(value)); }
		close() { this.closed = true; }
	}
	const socket = new ObsSocket({ port: 4455, password: 'secret' }, FakeWebSocket);
	t.after(() => socket.close());
	return { socket, sent, ws: () => ws, receive: (op, d) => ws.onmessage?.({ data: JSON.stringify({ op, d }) }) };
}

test('OBS socket authenticates only loopback, sends no subscriptions and settles requests', async (t) => {
	const f = socketFixture(t);
	const connecting = f.socket.connect();
	assert.equal(f.ws().url, 'ws://127.0.0.1:4455');
	f.receive(0, { authentication: { salt: 'salt', challenge: 'challenge' } });
	const sha = (value) => createHash('sha256').update(value).digest('base64');
	assert.deepEqual(f.sent[0], { op: 1, d: { rpcVersion: 1, eventSubscriptions: 0, authentication: sha(sha('secretsalt') + 'challenge') } });
	f.receive(2, {});
	await connecting;
	const request = f.socket.request('GetVersion');
	const id = f.sent.at(-1).d.requestId;
	f.receive(7, { requestId: id, requestStatus: { result: true }, responseData: { obsVersion: 'test' } });
	assert.deepEqual(await request, { obsVersion: 'test' });
	const pending = f.socket.request('GetInputList');
	const rejection = assert.rejects(pending, /отключён/);
	f.socket.close();
	await rejection;
	assert.equal(f.socket.pending.size, 0);
});

test('closing during identification or malformed replies cannot hang authentication', async (t) => {
	const f = socketFixture(t);
	const connecting = f.socket.connect();
	const rejection = assert.rejects(connecting, /отключён/);
	f.ws().onmessage({ data: '{' });
	f.receive(7, { requestId: 'unknown' });
	f.socket.close();
	await rejection;
	assert.equal(f.ws().closed, true);
	const retry = f.socket.connect();
	const failed = assert.rejects(retry, /отключён/);
	f.receive(0, { authentication: { salt: {}, challenge: 'bad' } });
	await failed;
});

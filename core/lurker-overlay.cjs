const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');

const PORT = 18857;
const BODY_LIMIT = 2048;
const BODY_TIMEOUT = 3000;
const CLIENT_TTL = 12000;
const MAX_CLIENTS = 50;
const ROOT = path.join(__dirname, '../overlay');
const FILES = new Map([
	['index.html', 'text/html; charset=utf-8'],
	['layout.js', 'text/javascript; charset=utf-8'],
	['overlay.js', 'text/javascript; charset=utf-8'],
	['style.css', 'text/css; charset=utf-8'],
]);
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://jtvnw.net https://*.jtvnw.net https://*.twitchcdn.net; connect-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors file: http://absolute";

// Bound both the bytes and the time spent receiving a heartbeat.
function readHeartbeat(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		const finish = (status, value) => {
			clearTimeout(timer);
			req.off('data', data);
			req.off('end', end);
			req.off('aborted', aborted);
			req.off('error', aborted);
			if (status) {
				req.resume();
				reject(Object.assign(Error('Invalid heartbeat'), { status }));
			} else resolve(value);
		};
		const data = (chunk) => {
			size += chunk.length;
			if (size > BODY_LIMIT) return finish(413);
			chunks.push(chunk);
		};
		const end = () => {
			try { finish(0, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
			catch { finish(400); }
		};
		const aborted = () => finish(400);
		const timer = setTimeout(() => finish(408), BODY_TIMEOUT);
		timer.unref();
		req.on('data', data);
		req.once('end', end);
		req.once('aborted', aborted);
		req.once('error', aborted);
		if (Number(req.headers['content-length']) > BODY_LIMIT) finish(413);
	});
}

class LurkerOverlay {
	constructor({ store, lurkers, port = PORT, now = Date.now }) {
		if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535)))
			throw Error('Invalid overlay port');
		Object.assign(this, { store, lurkers, port, now });
		let key = store.meta('lurkerOverlayKey');
		if (key == null) {
			key = randomBytes(32).toString('base64url');
			store.setMeta('lurkerOverlayKey', key);
		}
		if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{32,128}$/.test(key))
			throw Error('Invalid overlay key');
		this.key = key;
		this.keyDigest = createHash('sha256').update(key).digest();
		this.clients = new Map();
		this.assets = new Map();
		this.version = '';
		this.error = '';
	}

	// Keep the published address stable, including when listening fails.
	url() {
		return `http://127.0.0.1:${this.port}/lurk/${this.key}/`;
	}

	// The loader is profile-local and is never exposed through HTTP.
	file() {
		return this.store.root ? path.join(this.store.root, 'Command Desk Lurkers OBS.html') : '';
	}

	// A local parent can outlive an unavailable HTTP child at OBS startup.
	writeLoader() {
		const file = this.file();
		if (!file) return;
		const origin = new URL(this.url()).origin;
		const script = `
const frame = document.querySelector('.b-lurker-loader__source');
const address = ${JSON.stringify(this.url())};
const origin = ${JSON.stringify(origin)};
const clientId = 'loader-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('');
let active = null;
let lastReply = Date.now();
let sequence = 0;
frame.src = address;
window.addEventListener('obsSourceActiveChanged', (event) => {
\tif (typeof event.detail?.active === 'boolean') active = event.detail.active;
});
window.addEventListener('message', (event) => {
\tif (event.source !== frame.contentWindow || event.origin !== origin) return;
\tif (event.data?.type === 'lurker-loader-ready' && event.data.clientId === clientId && event.data.sequence === sequence) lastReply = Date.now();
});
setInterval(() => {
\tif (Date.now() - lastReply >= 12000) {
\t\tframe.src = address + '?loader=' + Date.now();
\t\tlastReply = Date.now();
\t}
\tframe.contentWindow.postMessage({ type: 'lurker-loader-probe', clientId, sequence: ++sequence, obs: !!window.obsstudio, active, visible: !document.hidden }, origin);
}, 3000);
`;
		const style = '\n.b-lurker-loader {\n\tmargin: 0;\n\tbackground: transparent;\n\toverflow: hidden;\n}\n.b-lurker-loader__source {\n\tposition: fixed;\n\tinset: 0;\n\twidth: 100%;\n\theight: 100%;\n\tborder: 0;\n}\n';
		const digest = (value) => createHash('sha256').update(value).digest('base64');
		const csp = `default-src 'none'; frame-src ${origin}; script-src 'sha256-${digest(script)}'; style-src 'sha256-${digest(style)}'; base-uri 'none'; object-src 'none'`;
		const html = `<!doctype html>
<html lang="en">
\t<head>
\t\t<meta charset="utf-8">
\t\t<meta http-equiv="Content-Security-Policy" content="${csp}">
\t\t<meta name="referrer" content="no-referrer">
\t\t<title>Command Desk Lurkers OBS</title>
\t\t<style>${style}</style>
\t</head>
\t<body class="b-lurker-loader">
\t\t<iframe class="b-lurker-loader__source" title="Command Desk Lurkers"></iframe>
\t\t<script>${script}</script>
\t</body>
</html>
`;
		if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === html) return;
		const temp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
		try {
			fs.writeFileSync(temp, html, { flag: 'wx', mode: 0o600, flush: true });
			fs.renameSync(temp, file);
		} finally {
			if (fs.existsSync(temp)) fs.unlinkSync(temp);
		}
	}

	// The child relays only this loader's versioned OBS heartbeat, never application mutations.
	clientScript() {
		return `window.LURKER_VERSION = ${JSON.stringify(this.version)};
(() => {
\tlet pending = false;
\twindow.addEventListener('message', async (event) => {
\t\tconst data = event.data;
\t\tif (window.parent === window || event.source !== window.parent || !['null', 'http://absolute'].includes(event.origin) ||
\t\t\tdata?.type !== 'lurker-loader-probe' || typeof data.obs !== 'boolean' ||
\t\t\t(data.active !== undefined && data.active !== null && typeof data.active !== 'boolean') ||
\t\t\t(data.visible !== undefined && typeof data.visible !== 'boolean') ||
\t\t\ttypeof data.clientId !== 'string' || !/^loader-[a-zA-Z0-9_-]{1,64}$/.test(data.clientId) ||
\t\t\t!Number.isSafeInteger(data.sequence) || new URLSearchParams(location.search).has('preview') || pending) return;
\t\tpending = true;
\t\tconst controller = new AbortController();
\t\tconst timeout = setTimeout(() => controller.abort(), 2500);
\t\ttry {
\t\t\tconst state = await fetch('./state?clientVersion=' + window.LURKER_VERSION, { cache: 'no-store', signal: controller.signal });
\t\t\tif (state.status === 409) { location.reload(); return; }
\t\t\tif (!state.ok) return;
\t\t\tconst renderer = window.LurkerRenderer?.getState?.();
\t\t\tif (!renderer?.fresh || renderer.version !== window.LURKER_VERSION || renderer.reloading) return;
\t\t\tconst response = await fetch('./heartbeat', {
\t\t\t\tmethod: 'POST', cache: 'no-store', signal: controller.signal,
\t\t\t\theaders: { 'Content-Type': 'application/json' },
\t\t\t\t// An already-open older loader has no activity evidence; keep it unknown.
\t\t\t\tbody: JSON.stringify({ version: window.LURKER_VERSION, obs: data.obs, clientId: data.clientId, active: data.active ?? null, visible: data.visible ?? !document.hidden }),
\t\t\t});
\t\t\tif (response.status === 409) { location.reload(); return; }
\t\t\tif (response.ok) event.source.postMessage({ type: 'lurker-loader-ready', clientId: data.clientId, sequence: data.sequence }, event.origin === 'null' ? '*' : event.origin);
\t\t} catch {} finally { clearTimeout(timeout); pending = false; }
\t});
})();
`;
	}

	// Expired or clock-invalid clients must not suppress OBS recovery.
	prune() {
		const now = this.now();
		for (const [id, client] of this.clients) {
			if (client.version !== this.version || now < client.at || now - client.at >= CLIENT_TTL)
				this.clients.delete(id);
		}
	}

	// Expose transport health without changing the lurker roster.
	view() {
		this.prune();
		const clients = [...this.clients.values()];
		return {
			url: this.url(), error: this.error, obsClients: clients.length, version: this.version,
			obsActiveClients: clients.filter((client) => client.active === true).length,
			obsInactiveClients: clients.filter((client) => client.active === false).length,
			obsUnknownClients: clients.filter((client) => client.active === null).length,
		};
	}

	// Serve a consistent asset snapshot and include every asset in its version.
	loadAssets() {
		const hash = createHash('sha256').update('lurker-overlay:2\0').update(require('../package.json').version);
		const assets = new Map();
		for (const [name, type] of FILES) {
			const content = fs.readFileSync(path.join(ROOT, name));
			hash.update('\0' + name + '\0').update(content);
			assets.set(name, { content, type });
		}
		this.assets = assets;
		this.version = hash.digest('hex');
	}

	// Authenticate a literal path, never a decoded filesystem location.
	route(req) {
		if (![`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes(req.headers.host))
			return { status: 403 };
		if (typeof req.url !== 'string' || req.url.length > 2048) return { status: 414 };
		const match = /^\/lurk\/([a-zA-Z0-9_-]{1,128})\/([a-z.]*)(?:\?[^#]*)?$/.exec(req.url);
		if (!match) return { status: 404 };
		const candidate = createHash('sha256').update(match[1]).digest();
		if (!timingSafeEqual(candidate, this.keyDigest)) return { status: 403 };
		const origin = `http://${req.headers.host}`;
		if (req.headers.origin && req.headers.origin !== origin) return { status: 403 };
		const url = new URL(req.url, origin);
		const name = match[2] || 'index.html';
		if (['state', 'heartbeat'].includes(name) && req.headers['sec-fetch-site'] === 'cross-site')
			return { status: 403 };
		let preview = url.searchParams.has('preview');
		if (req.headers.referer) {
			try { preview ||= new URL(req.headers.referer).searchParams.has('preview'); }
			catch { return { status: 403 }; }
		}
		return { name, url, preview };
	}

	// HTTP only reads snapshots; heartbeat updates transport health, not engine state.
	async handle(req, res) {
		res.setHeader('Cache-Control', 'no-store');
		res.setHeader('X-Content-Type-Options', 'nosniff');
		res.setHeader('Referrer-Policy', 'no-referrer');
		res.setHeader('Content-Security-Policy', CSP);
		const reply = (status, body, type = 'application/json; charset=utf-8') => {
			if (res.destroyed || res.writableEnded) return;
			if (status >= 400 && req.method === 'POST') {
				res.setHeader('Connection', 'close');
				req.resume();
			}
			res.writeHead(status, { 'Content-Type': type });
			res.end(req.method === 'HEAD' ? undefined : (typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body));
		};
		try {
			const route = this.route(req);
			if (route.status) return reply(route.status, { error: 'Unavailable' });
			const { name, url, preview } = route;
			if (!FILES.has(name) && !['client.js', 'state', 'heartbeat'].includes(name))
				return reply(404, { error: 'Not found' });
			const methods = name === 'heartbeat' ? ['POST'] : ['GET', 'HEAD'];
			if (!methods.includes(req.method)) {
				res.setHeader('Allow', methods.join(', '));
				return reply(405, { error: 'Method not allowed' });
			}
			if (name === 'heartbeat') {
				if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') || req.headers['content-encoding'])
					return reply(415, { error: 'JSON required' });
				const body = await readHeartbeat(req);
				if (this.closed) return reply(503, { error: 'Unavailable' });
				if (!body || Array.isArray(body) || typeof body !== 'object' || typeof body.obs !== 'boolean' ||
					typeof body.version !== 'string' || body.version.length > 128 ||
					typeof body.clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(body.clientId))
					return reply(400, { error: 'Invalid heartbeat' });
				this.prune();
				if (body.version !== this.version) {
					this.clients.delete(body.clientId);
					return reply(409, { version: this.version, reload: true });
				}
				if ((body.active !== null && typeof body.active !== 'boolean') || typeof body.visible !== 'boolean')
					return reply(400, { error: 'Invalid heartbeat activity' });
				if (body.obs && !preview) {
					if (!this.clients.has(body.clientId) && this.clients.size >= MAX_CLIENTS)
						return reply(429, { error: 'Too many clients' });
					this.clients.set(body.clientId, { at: this.now(), version: body.version, active: body.active, visible: body.visible });
				} else this.clients.delete(body.clientId);
				return reply(200, { version: this.version, ok: true });
			}
			if (name === 'state') {
				if (url.searchParams.get('clientVersion') !== this.version)
					return reply(409, { version: this.version, reload: true });
				const snapshot = this.lurkers.snapshot();
				const { settings, members, revision = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') } = snapshot;
				return reply(200, { version: this.version, settings, members, revision });
			}
			if (name === 'client.js')
				return reply(200, this.clientScript(), 'text/javascript; charset=utf-8');
			const asset = this.assets.get(name);
			return reply(200, asset.content, asset.type);
		} catch (error) {
			return reply([400, 408, 413].includes(error.status) ? error.status : 503, { error: 'Unavailable' });
		}
	}

	// Resolve with health on failure so a busy fixed port cannot crash the desktop app.
	start() {
		if (this.starting) return this.starting;
		if (this.server?.listening) return Promise.resolve(this.view());
		this.closed = false;
		this.clients.clear();
		try { this.loadAssets(); }
		catch {
			this.error = 'overlayAssetsUnavailable';
			return Promise.resolve(this.view());
		}
		const server = http.createServer({ maxHeaderSize: 8192 }, (req, res) => void this.handle(req, res));
		this.server = server;
		server.requestTimeout = 10000;
		server.headersTimeout = 5000;
		server.keepAliveTimeout = 2000;
		server.maxRequestsPerSocket = 100;
		server.on('error', (error) => {
			this.error = error.code === 'EADDRINUSE' ? 'EADDRINUSE' : 'overlayListenFailed';
		});
		this.starting = new Promise((resolve) => {
			const failed = () => resolve(this.view());
			server.once('error', failed);
			try {
				server.listen(this.port, '127.0.0.1', () => {
					server.off('error', failed);
					if (this.closed) server.close();
					else {
						if (this.port === 0) this.port = server.address().port;
						this.error = '';
						try { this.writeLoader(); } catch { this.error = 'overlayLoaderUnavailable'; }
					}
					resolve(this.view());
				});
			} catch {
				server.off('error', failed);
				this.error = 'overlayListenFailed';
				resolve(this.view());
			}
		}).finally(() => { this.starting = null; });
		return this.starting;
	}

	// Stop transport only; the persistent roster belongs to the lurker engine.
	async close() {
		this.closed = true;
		this.clients.clear();
		await this.starting;
		const server = this.server;
		if (!server) return;
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
		if (this.server === server) this.server = null;
	}
}

module.exports = { LurkerOverlay, Overlay: LurkerOverlay, PORT, BODY_LIMIT, BODY_TIMEOUT, CLIENT_TTL, MAX_CLIENTS };

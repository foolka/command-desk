const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { Overlay, LurkerOverlay, PORT, BODY_LIMIT, BODY_TIMEOUT, CLIENT_TTL, MAX_CLIENTS } = require('../core/lurker-overlay.cjs');

// Use a temporary profile and in-memory assets, without editing another agent's files.
async function fixture(t, options = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'command-lurker-overlay-'));
	const assets = new Map([
		['index.html', '<!doctype html>\n<html><body>Overlay</body></html>\n'],
		['layout.js', 'window.layout = {};\n'],
		['overlay.js', 'window.overlay = {};\n'],
		['style.css', '.b-overlay {\n\tcolor: white;\n}\n'],
	]);
	const readFileSync = fs.readFileSync;
	t.mock.method(fs, 'readFileSync', (file, ...args) => {
		if (path.dirname(String(file)) === path.resolve(__dirname, '../overlay')) {
			const value = assets.get(path.basename(file));
			if (value === undefined) throw Error('Missing test asset');
			return args[0] === 'utf8' ? value : Buffer.from(value);
		}
		return readFileSync(file, ...args);
	});
	let now = 100000;
	const metadata = new Map();
	const writes = [];
	const store = {
		root,
		meta: (key, fallback = null) => metadata.has(key) ? metadata.get(key) : fallback,
		setMeta: (key, value) => { metadata.set(key, value); writes.push(key); },
	};
	const snapshot = { settings: { enabled: true, width: 600 }, members: [{ id: 'viewer', name: 'Viewer' }], revision: 7 };
	const lurkers = { snapshot: () => structuredClone(snapshot) };
	const overlay = new Overlay({ store, lurkers, port: 0, now: () => now, ...options });
	t.after(async () => {
		await overlay.close();
		fs.rmSync(root, { recursive: true, force: true });
	});
	await overlay.start();
	return { overlay, store, snapshot, assets, writes, now: () => now, advance: (ms) => { now += ms; } };
}

// Send raw HTTP paths so URL normalization cannot hide traversal attempts.
function request(overlay, suffix = '', options = {}) {
	const base = new URL(overlay.url());
	const { rawPath, body, chunks, stall, ...rest } = options;
	return new Promise((resolve, reject) => {
		const req = http.request({ hostname: '127.0.0.1', port: base.port, path: rawPath ?? base.pathname + suffix, agent: false, ...rest }, (res) => {
			const data = [];
			res.on('data', (chunk) => data.push(chunk));
			res.on('end', () => {
				const text = Buffer.concat(data).toString('utf8');
				resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
				req.destroy();
			});
		});
		req.on('error', reject);
		if (stall) { req.flushHeaders(); req.write('{'); }
		else if (chunks) { for (const chunk of chunks) req.write(chunk); req.end(); }
		else req.end(body);
	});
}

// Keep all heartbeat calls explicit about their version and OBS identity.
function heartbeat(overlay, value = {}, options = {}) {
	return request(overlay, options.suffix || 'heartbeat', {
		method: 'POST', headers: { 'Content-Type': 'application/json', ...options.headers },
		body: JSON.stringify({ version: overlay.view().version, clientId: 'obs-client', obs: true, active: null, visible: true, ...value }),
	});
}

test('exports, persistent random key, fixed production URL and profile loader', async (t) => {
	const f = await fixture(t);
	assert.equal(Overlay, LurkerOverlay);
	assert.equal(PORT, 18857);
	assert.match(f.store.meta('lurkerOverlayKey'), /^[a-zA-Z0-9_-]{43}$/);
	const next = new Overlay({ store: f.store, lurkers: { snapshot: () => f.snapshot } });
	assert.equal(next.url(), `http://127.0.0.1:18857/lurk/${f.store.meta('lurkerOverlayKey')}/`);
	assert.deepEqual(f.writes, ['lurkerOverlayKey']);
	assert.equal(f.overlay.file(), path.join(f.store.root, 'Command Desk Lurkers OBS.html'));
	assert.ok(fs.existsSync(f.overlay.file()));
	assert.equal(f.overlay.view().error, '');
	assert.equal(f.overlay.view().obsClients, 0);
	assert.match(f.overlay.view().version, /^[a-f0-9]{64}$/);
});

test('restarting a port-zero test server preserves its resolved URL, key and unchanged loader', async (t) => {
	const f = await fixture(t);
	const url = f.overlay.url();
	const file = f.overlay.file();
	const before = fs.readFileSync(file, 'utf8');
	const modified = fs.statSync(file).mtimeMs;
	const writes = [];
	const writeFileSync = fs.writeFileSync;
	t.mock.method(fs, 'writeFileSync', (name, ...args) => { writes.push(name); return writeFileSync(name, ...args); });
	await f.overlay.close();
	await f.overlay.start();
	assert.equal(f.overlay.url(), url);
	assert.equal(f.overlay.file(), file);
	assert.equal(fs.statSync(file).mtimeMs, modified);
	assert.equal(fs.readFileSync(file, 'utf8'), before);
	assert.deepEqual(writes, []);
	await f.overlay.close();
	const next = new Overlay({ store: f.store, lurkers: { snapshot: () => f.snapshot }, port: f.overlay.port });
	try {
		await next.start();
		assert.equal(next.url(), url);
		assert.equal(next.file(), file);
		assert.deepEqual(writes, []);
	} finally { await next.close(); }
});

test('versioned state is read-only; state fetch and preview never count as OBS', async (t) => {
	const f = await fixture(t);
	const version = f.overlay.view().version;
	const state = await request(f.overlay, 'state?clientVersion=' + version);
	assert.equal(state.status, 200);
	assert.deepEqual(state.json(), { version, ...f.snapshot });
	assert.equal(f.overlay.view().obsClients, 0);
	await heartbeat(f.overlay, { obs: false });
	await heartbeat(f.overlay, {}, { suffix: 'heartbeat?preview=1' });
	await heartbeat(f.overlay, {}, { suffix: 'heartbeat?preview=0' });
	await heartbeat(f.overlay, {}, { headers: { Referer: f.overlay.url() + '?preview=1' } });
	assert.equal(f.overlay.view().obsClients, 0);
	assert.deepEqual(f.writes, ['lurkerOverlayKey']);
	for (const suffix of ['state', 'state?clientVersion=old']) {
		const old = await request(f.overlay, suffix);
		assert.equal(old.status, 409);
		assert.deepEqual(old.json(), { version, reload: true });
	}
	assert.equal((await request(f.overlay, 'state', { method: 'POST', body: '{}' })).status, 405);
	assert.equal((await request(f.overlay, 'clear', { method: 'POST', body: '{}' })).status, 404);
});

test('only current valid OBS heartbeats count, expire and revoke stale identities', async (t) => {
	const f = await fixture(t);
	assert.equal((await heartbeat(f.overlay)).status, 200);
	assert.equal(f.overlay.view().obsClients, 1);
	f.advance(CLIENT_TTL - 1);
	assert.equal(f.overlay.view().obsClients, 1);
	await request(f.overlay, 'state?clientVersion=' + f.overlay.view().version);
	f.advance(1);
	assert.equal(f.overlay.view().obsClients, 0);
	await heartbeat(f.overlay);
	const stale = await heartbeat(f.overlay, { version: 'old' });
	assert.equal(stale.status, 409);
	assert.equal(stale.json().reload, true);
	assert.equal(f.overlay.view().obsClients, 0);
	for (const value of [{ obs: 'true' }, { obs: 1 }, { clientId: '../bad' }, { clientId: '' }, { clientId: 'x'.repeat(81) }, { version: null }])
		assert.equal((await heartbeat(f.overlay, value)).status, 400);
	assert.equal(f.overlay.view().obsClients, 0);
});

test('OBS activity is tri-state: visible unknown clients are not promoted to known active', async (t) => {
	const f = await fixture(t);
	await heartbeat(f.overlay, { clientId: 'unknown', active: null, visible: true });
	await heartbeat(f.overlay, { clientId: 'hidden-unknown', active: null, visible: false });
	await heartbeat(f.overlay, { clientId: 'active', active: true, visible: true });
	await heartbeat(f.overlay, { clientId: 'inactive', active: false, visible: true });
	assert.equal(f.overlay.view().obsClients, 4);
	assert.equal(f.overlay.view().obsActiveClients, 1);
	assert.equal(f.overlay.view().obsInactiveClients, 1);
	assert.equal(f.overlay.view().obsUnknownClients, 2);
	await heartbeat(f.overlay, { clientId: 'active', active: false, visible: false });
	assert.equal(f.overlay.view().obsActiveClients, 0);
	assert.equal(f.overlay.view().obsInactiveClients, 2);
	await heartbeat(f.overlay, { clientId: 'preview', active: true }, { suffix: 'heartbeat?preview=1' });
	assert.equal(f.overlay.view().obsClients, 4);
	for (const value of [{ active: undefined }, { active: 'true' }, { active: 0 }, { visible: null }, { visible: undefined }])
		assert.equal((await heartbeat(f.overlay, value)).status, 400);
	const old = await heartbeat(f.overlay, { version: 'previous-protocol', active: undefined, visible: undefined });
	assert.equal(old.status, 409);
	f.advance(CLIENT_TTL);
	assert.equal(f.overlay.view().obsClients, 0);
	assert.equal(f.overlay.view().obsActiveClients, 0);
	assert.equal(f.overlay.view().obsUnknownClients, 0);
});

test('client tracking is bounded and expires before admitting new clients', async (t) => {
	const f = await fixture(t);
	for (let i = 0; i < MAX_CLIENTS; i++)
		assert.equal((await heartbeat(f.overlay, { clientId: 'obs-' + i })).status, 200);
	assert.equal(f.overlay.view().obsClients, MAX_CLIENTS);
	assert.equal((await heartbeat(f.overlay, { clientId: 'overflow' })).status, 429);
	assert.equal((await heartbeat(f.overlay, { clientId: 'obs-0' })).status, 200);
	f.advance(CLIENT_TTL);
	assert.equal((await heartbeat(f.overlay, { clientId: 'new' })).status, 200);
	assert.equal(f.overlay.view().obsClients, 1);
});

test('rejects malicious hosts, tokens, paths and cross-origin requests without exposure', async (t) => {
	const f = await fixture(t);
	const base = new URL(f.overlay.url());
	for (const host of ['evil.test', '127.0.0.1.evil.test:' + base.port, 'localhost', '127.0.0.1:' + (+base.port + 1), 'user@127.0.0.1:' + base.port])
		assert.equal((await request(f.overlay, '', { headers: { Host: host } })).status, 403);
	assert.equal((await request(f.overlay, '', { headers: { Host: 'localhost:' + base.port } })).status, 200);
	assert.equal((await request(f.overlay, '', { rawPath: base.pathname.replace(f.store.meta('lurkerOverlayKey'), 'z'.repeat(43)) })).status, 403);
	for (const suffix of ['../package.json', '%2e%2e/package.json', '%2Fstate', 'a/../../package.json', 'index.html/anything', 'style.css%00', '..\\package.json', 'Command%20Desk%20Lurkers%20OBS.html'])
		assert.equal((await request(f.overlay, suffix)).status, 404, suffix);
	for (const rawPath of ['http://evil.test' + base.pathname, '//evil.test' + base.pathname, '/package.json', '/state', '/overlay/index.html'])
		assert.equal((await request(f.overlay, '', { rawPath })).status, 404);
	for (const origin of ['https://evil.test', 'null', 'file://'])
		assert.equal((await heartbeat(f.overlay, {}, { headers: { Origin: origin } })).status, 403);
	assert.equal((await heartbeat(f.overlay, {}, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
	assert.equal(f.overlay.view().obsClients, 0);
});

test('all assets are authenticated and uncached; CSP permits file preview and exact OBS mapped origin', async (t) => {
	const f = await fixture(t);
	for (const suffix of ['', 'index.html', 'layout.js', 'overlay.js', 'style.css', 'client.js']) {
		const response = await request(f.overlay, suffix);
		assert.equal(response.status, 200);
		assert.equal(response.headers['cache-control'], 'no-store');
		assert.equal(response.headers['x-content-type-options'], 'nosniff');
		assert.equal(response.headers['referrer-policy'], 'no-referrer');
		assert.equal(response.headers['access-control-allow-origin'], undefined);
		assert.match(response.headers['content-security-policy'], /frame-ancestors file: http:\/\/absolute$/);
		assert.doesNotMatch(response.headers['content-security-policy'], /frame-ancestors 'none'/);
		assert.match(response.headers['content-security-policy'], /img-src 'self' data: https:\/\/jtvnw.net https:\/\/\*.jtvnw.net/);
		assert.equal((await request(f.overlay, suffix, { method: 'HEAD' })).text, '');
	}
	const client = await request(f.overlay, 'client.js');
	assert.match(client.text, new RegExp('window.LURKER_VERSION = "' + f.overlay.view().version + '";'));
});

test('heartbeat body is JSON-only and bounded for declared, chunked and stalled bodies', async (t) => {
	const f = await fixture(t);
	for (const body of ['{', 'null', '[]', 'true']) {
		const result = await request(f.overlay, 'heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
		assert.equal(result.status, 400);
	}
	assert.equal((await request(f.overlay, 'heartbeat', { method: 'POST', body: '{}' })).status, 415);
	const headers = { 'Content-Type': 'application/json' };
	assert.equal((await request(f.overlay, 'heartbeat', { method: 'POST', headers, body: 'x'.repeat(BODY_LIMIT + 1) })).status, 413);
	assert.equal((await request(f.overlay, 'heartbeat', { method: 'POST', headers, chunks: ['x'.repeat(BODY_LIMIT), 'x'] })).status, 413);
	const started = Date.now();
	assert.equal((await request(f.overlay, 'heartbeat', { method: 'POST', headers, stall: true })).status, 408);
	assert.ok(Date.now() - started < BODY_TIMEOUT + 3000);
	assert.equal(f.overlay.view().obsClients, 0);
	assert.equal(f.overlay.server.requestTimeout, 10000);
});

test('restart rejects live old JS and keeps the same URL, roster and settings', async (t) => {
	const f = await fixture(t);
	const oldUrl = f.overlay.url();
	const oldVersion = f.overlay.view().version;
	await heartbeat(f.overlay);
	await f.overlay.close();
	f.assets.set('overlay.js', 'window.overlay = { updated: true };\n');
	await f.overlay.start();
	assert.equal(f.overlay.url(), oldUrl);
	assert.notEqual(f.overlay.view().version, oldVersion);
	assert.equal(f.overlay.view().obsClients, 0);
	assert.equal((await heartbeat(f.overlay, { version: oldVersion })).status, 409);
	assert.equal((await request(f.overlay, 'state?clientVersion=' + oldVersion)).status, 409);
	const current = await request(f.overlay, 'state?clientVersion=' + f.overlay.view().version);
	assert.deepEqual(current.json().members, f.snapshot.members);
	assert.deepEqual(current.json().settings, f.snapshot.settings);
	assert.equal(current.json().revision, f.snapshot.revision);
	assert.deepEqual(f.writes, ['lurkerOverlayKey']);
});

test('asset content and app version hash is deterministic and missing assets do not crash', async (t) => {
	const f = await fixture(t);
	const hash = createHash('sha256').update('lurker-overlay:2\0').update(require('../package.json').version);
	for (const [name, content] of f.assets) hash.update('\0' + name + '\0').update(content);
	assert.equal(f.overlay.view().version, hash.digest('hex'));
	await f.overlay.close();
	f.assets.delete('layout.js');
	assert.equal((await f.overlay.start()).error, 'overlayAssetsUnavailable');
	assert.equal(f.overlay.server, null);
});

test('failed fixed-port listen resolves an error without switching URL or crashing', async (t) => {
	const f = await fixture(t);
	const occupied = new Overlay({ store: f.store, lurkers: { snapshot: () => f.snapshot }, port: f.overlay.port });
	t.after(() => occupied.close());
	const expected = occupied.url();
	const result = await occupied.start();
	assert.equal(result.error, 'EADDRINUSE');
	assert.equal(occupied.url(), expected);
	assert.equal(occupied.server.listening, false);
	await occupied.close();
	await occupied.close();
});

test('loader retries unavailable iframe, validates replies and never reloads a healthy iframe', async (t) => {
	const f = await fixture(t);
	const html = fs.readFileSync(f.overlay.file(), 'utf8');
	const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
	const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
	for (const content of [script, style])
		assert.ok(html.includes('sha256-' + createHash('sha256').update(content).digest('base64')));
	let now = 0;
	let interval;
	const listeners = new Map();
	const probes = [];
	const assignments = [];
	const frame = { contentWindow: { postMessage: (data, origin) => probes.push({ data, origin }) }, set src(value) { assignments.push(value); } };
	const document = { querySelector: () => frame, hidden: false };
	vm.runInNewContext(script, {
		document, crypto: { getRandomValues: (bytes) => bytes.fill(42) }, Date: { now: () => now },
		window: { obsstudio: {}, addEventListener: (name, callback) => { listeners.set(name, callback); } },
		setInterval: (callback) => { interval = callback; },
	});
	assert.deepEqual(assignments, [f.overlay.url()]);
	now = 12000;
	interval();
	assert.equal(probes.at(-1).data.clientId, 'loader-' + '2a'.repeat(16));
	assert.equal(assignments.length, 2);
	assert.equal(probes.at(-1).data.active, null);
	assert.equal(probes.at(-1).data.visible, true);
	const message = listeners.get('message');
	for (let i = 0; i < 10; i++) {
		now += 3000;
		interval();
		const { data, origin } = probes.at(-1);
		assert.equal(data.obs, true);
		message({ source: frame.contentWindow, origin, data: { ...data, type: 'lurker-loader-ready' } });
	}
	assert.equal(assignments.length, 2);
	now += 12000;
	message({ source: {}, origin: 'https://evil.test', data: { type: 'lurker-loader-ready' } });
	interval();
	assert.equal(assignments.length, 3);
	listeners.get('obsSourceActiveChanged')({ detail: { active: false } });
	document.hidden = true;
	interval();
	assert.equal(probes.at(-1).data.active, false);
	assert.equal(probes.at(-1).data.visible, false);
	listeners.get('obsSourceActiveChanged')({ detail: { active: 'true' } });
	interval();
	assert.equal(probes.at(-1).data.active, false);
	listeners.get('obsSourceActiveChanged')({ detail: { active: true } });
	document.hidden = false;
	interval();
	assert.equal(probes.at(-1).data.active, true);
});

test('loader child relays versioned heartbeats only for its file parent and reloads old code', async (t) => {
	const f = await fixture(t);
	let listener;
	let reloads = 0;
	let stale = false;
	const requests = [];
	const replies = [];
	const parent = { postMessage: (value, origin) => replies.push({ value, origin }) };
	const location = { search: '', reload: () => { reloads++; } };
	const window = {
		parent, addEventListener: (name, callback) => { listener = callback; },
		LurkerRenderer: { getState: () => ({ fresh: true, version: f.overlay.view().version, reloading: false }) },
	};
	vm.runInNewContext(f.overlay.clientScript(), {
		window, document: { hidden: false }, location, URLSearchParams, AbortController, setTimeout, clearTimeout,
		fetch: async (url, options) => { requests.push({ url, options }); return { ok: !stale, status: stale ? 409 : 200 }; },
	});
	const event = { source: parent, origin: 'null', data: { type: 'lurker-loader-probe', clientId: 'loader-uuid', sequence: 1, obs: true, active: null, visible: true } };
	await listener({ ...event, origin: 'https://evil.test' });
	await listener({ ...event, source: {} });
	assert.equal(requests.length, 0);
	await listener(event);
	assert.equal(requests.length, 2);
	assert.equal(requests[1].url, './heartbeat');
	assert.deepEqual(JSON.parse(requests[1].options.body), { version: f.overlay.view().version, obs: true, clientId: 'loader-uuid', active: null, visible: true });
	assert.equal(replies.length, 1);
	assert.equal(replies[0].origin, '*');
	location.search = '?preview=1';
	await listener(event);
	assert.equal(requests.length, 2);
	location.search = '';
	stale = true;
	await listener(event);
	assert.equal(reloads, 1);
	assert.equal(replies.length, 1);
	stale = false;
	for (const origin of ['http://absolute.evil.test', 'http://absolute:8080', 'https://absolute'])
		await listener({ ...event, origin });
	assert.equal(requests.length, 3);
	await listener({ ...event, origin: 'http://absolute', data: { ...event.data, active: false, visible: false } });
	assert.equal(requests.length, 5);
	assert.deepEqual(JSON.parse(requests.at(-1).options.body), { version: f.overlay.view().version, obs: true, clientId: 'loader-uuid', active: false, visible: false });
	assert.equal(replies.at(-1).origin, 'http://absolute');
	await listener({ ...event, origin: 'http://absolute', data: { ...event.data, active: undefined, visible: undefined } });
	assert.equal(requests.length, 7);
	assert.deepEqual(JSON.parse(requests.at(-1).options.body), { version: f.overlay.view().version, obs: true, clientId: 'loader-uuid', active: null, visible: true });
});

test('ASAR-loaded server reads packaged assets and writes the loader only in its isolated profile', async (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'command-lurker-asar-'));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const source = path.join(root, 'source');
	const archive = path.join(root, 'app.asar');
	const profile = path.join(root, 'profile');
	for (const folder of [path.join(source, 'core'), path.join(source, 'overlay'), profile]) fs.mkdirSync(folder, { recursive: true });
	fs.copyFileSync(path.join(__dirname, '../core/lurker-overlay.cjs'), path.join(source, 'core/lurker-overlay.cjs'));
	fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'isolated-overlay-test', version: '1.2.3' }));
	for (const name of ['index.html', 'layout.js', 'overlay.js', 'style.css'])
		fs.writeFileSync(path.join(source, 'overlay', name), name === 'index.html' ? '<!doctype html>\n<html></html>\n' : '/* packaged asset */\n');
	await require('@electron/asar').createPackage(source, archive);
	const script = `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Overlay } = require(path.join(process.argv[1], 'core/lurker-overlay.cjs'));
const metadata = new Map();
const store = { root: process.argv[2], meta: (key) => metadata.get(key), setMeta: (key, value) => metadata.set(key, value) };
const overlay = new Overlay({ store, port: 0, lurkers: { snapshot: () => ({ settings: {}, members: [], revision: 1 }) } });
(async () => {
\ttry {
\t\tassert.equal((await overlay.start()).error, '');
\t\tassert.equal(path.dirname(overlay.file()), process.argv[2]);
\t\tconst modified = fs.statSync(overlay.file()).mtimeMs;
\t\tconst url = overlay.url();
\t\tawait overlay.close();
\t\tawait overlay.start();
\t\tassert.equal(overlay.url(), url);
\t\tassert.equal(fs.statSync(overlay.file()).mtimeMs, modified);
\t\tassert.ok(fs.readFileSync(overlay.file(), 'utf8').includes('lurker-loader-probe'));
\t\tprocess.stdout.write('asar-overlay-ok');
\t} finally { await overlay.close(); }
})().catch((error) => { process.stderr.write(error.stack); process.exitCode = 1; });
`;
	const result = spawnSync(require('electron'), ['-e', script, archive, profile], {
		env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true, timeout: 20000,
	});
	assert.equal(result.error, undefined);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /asar-overlay-ok/);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { DEFAULTS } = require('../overlay/layout.js');

const root = path.resolve(__dirname, '..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'command-desk-lurker-overlay-'));
const prefix = '/lurk/fixture-key/';
const fixtures = new Map();
const errors = [];
const external = [];
const heartbeats = [];
const avatarRequests = new Map();
const model = { version: 'fixture-v1', settings: { ...DEFAULTS }, members: [], revision: 1 };
let browser;
let server;
let origin;
let failure = false;
let hanging = false;
let mismatch200 = false;
let clientLoads = 0;
let stateRequests = 0;
let conflicts = 0;
let abortedRequests = 0;

// All members and raster fixtures are synthetic; no Twitch or application profile is opened.
function roster(count, offset = 0) {
	return Array.from({ length: count }, (_, index) => ({
		id: `fixture-${offset + index}`,
		login: `fixture_${offset + index}`,
		name: `Guest ${offset + index}`,
		avatarUrl: `${prefix}avatar-${(offset + index) % 3}.png`,
		joinedAt: 1700000000000 + offset + index
	}));
}

// Bump the same presentation revision contract used by the real server.
function update(members, settings = {}) {
	model.members = members;
	model.settings = { ...model.settings, ...settings };
	model.revision++;
}

// Serve only a nested source path, so accidental root-relative asset URLs fail the test.
function serve(request, response) {
	const url = new URL(request.url, 'http://127.0.0.1');
	response.setHeader('Cache-Control', 'no-store');
	if (url.pathname === '/host.html') {
		response.setHeader('Content-Type', 'text/html');
		response.end(`<!doctype html><html><head><style>html{color-scheme:dark}body{margin:0;background:#632a48}iframe{width:600px;height:180px;border:0;color-scheme:normal}</style></head><body><iframe sandbox="allow-scripts allow-same-origin" src="${prefix}?preview=1"></iframe></body></html>`);
		return;
	}
	if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
	const resource = url.pathname.slice(prefix.length);
	if (resource === 'client.js') {
		clientLoads++;
		response.setHeader('Content-Type', 'application/javascript');
		response.end(`window.LURKER_VERSION=${JSON.stringify(model.version)};`);
		return;
	}
	if (resource === 'state') {
		stateRequests++;
		assert.ok(url.searchParams.has('clientVersion'));
		if (hanging) {
			response.on('close', () => { abortedRequests++; });
			return;
		}
		if (failure) { response.writeHead(503).end(); return; }
		if (url.searchParams.get('clientVersion') !== model.version && !mismatch200) {
			conflicts++;
			response.writeHead(409).end();
			return;
		}
		response.setHeader('Content-Type', 'application/json');
		response.end(JSON.stringify(model));
		return;
	}
	if (resource === 'heartbeat') {
		let body = '';
		request.on('data', data => { body += data; });
		request.on('end', () => {
			const beat = JSON.parse(body);
			assert.ok(beat.active === null || typeof beat.active === 'boolean');
			assert.equal(typeof beat.visible, 'boolean');
			heartbeats.push(beat);
			response.writeHead(204).end();
		});
		return;
	}
	if (resource.startsWith('retry-')) {
		const count = (avatarRequests.get(resource) || 0) + 1;
		avatarRequests.set(resource, count);
		if (resource !== 'retry-transient.png' || count < 3) {
			response.writeHead(503).end();
		} else {
			response.setHeader('Content-Type', 'image/png');
			response.end(fixtures.get('avatar-2.png'));
		}
		return;
	}
	if (fixtures.has(resource)) {
		response.setHeader('Content-Type', 'image/png');
		if (resource === 'slow.png') {
			const timer = setTimeout(() => response.end(fixtures.get(resource)), 1800);
			response.on('close', () => clearTimeout(timer));
		} else response.end(fixtures.get(resource));
		return;
	}
	const files = new Map([['', 'index.html'], ['index.html', 'index.html'], ['layout.js', 'layout.js'], ['overlay.js', 'overlay.js'], ['style.css', 'style.css']]);
	if (files.has(resource)) {
		const file = files.get(resource);
		response.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
		response.end(fs.readFileSync(path.join(root, 'overlay', file)));
		return;
	}
	response.writeHead(404).end();
}

// Query diagnostic copies; the production renderer exposes no mutation methods.
async function state(page) {
	return page.evaluate(() => window.LurkerRenderer.getState());
}

// Observe asynchronous network completion with real Node time while browser time is paused.
async function eventually(check, message, timeout = 5000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		if (await check()) return;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	assert.fail(message);
}

// Wait for a particular snapshot to have no remaining animation or image work.
async function settled(page, revision = model.revision) {
	await page.waitForFunction(rev => {
		const current = window.LurkerRenderer?.getState();
		return current && current.revision === rev && !current.rafPending && current.activeImages === 0 && current.nodes.every(node => node.mode === 'steady');
	}, revision, { timeout: 15000 });
	return state(page);
}

// Count actual canvas alpha, pixel colors and row fragmentation, not just DOM presence.
async function pixels(page) {
	return page.evaluate(() => {
		const canvas = document.querySelector('canvas');
		const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
		let nonzero = 0;
		let opaque = 0;
		let checksum = 2166136261;
		const colors = new Set();
		for (let index = 0; index < data.length; index += 4) {
			if (data[index + 3]) nonzero++;
			if (data[index + 3] === 255) opaque++;
			if (data[index + 3] > 128) colors.add((data[index] << 16) | (data[index + 1] << 8) | data[index + 2]);
			checksum = Math.imul(checksum ^ (data[index] + data[index + 1] * 3 + data[index + 2] * 7 + data[index + 3] * 11), 16777619);
		}
		return { nonzero, opaque, colors: colors.size, checksum, cornerAlpha: data[3], width: canvas.width, height: canvas.height };
	});
}

// Retain PNG evidence outside the repo and verify document-level transparency too.
async function screenshot(page, name, decoder) {
	const buffer = await page.screenshot({ path: path.join(output, `${name}.png`), omitBackground: true });
	return decoder.evaluate(async data => {
		const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
		const canvas = document.createElement('canvas');
		canvas.width = image.width;
		canvas.height = image.height;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(image, 0, 0);
		const bottom = Array.from(ctx.getImageData(image.width - 1, image.height - 1, 1, 1).data);
		image.close();
		return { bottom };
	}, buffer.toString('base64'));
}

// Verify both target and in-flight geometry against the active container.
function bounds(current) {
	for (const node of [...current.visible, ...current.nodes]) {
		assert.ok(node.x >= 0 && node.x + node.size <= current.width + 1e-5, JSON.stringify(node));
	}
	assert.ok(current.activeImages <= 6);
	assert.ok(current.cachedTiles <= 288);
	assert.ok(current.nodes.length <= 280);
}

// A fixture page generates PNG initials using canvas, not SVG or downloaded avatars.
async function createFixtures(page) {
	const images = await page.evaluate(() => ['#2875cd', '#cb4668', '#24966f'].map((color, index) => {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 160;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, 160, 160);
		ctx.fillStyle = '#ffffff';
		ctx.font = '600 60px Arial';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(['AL', 'BK', 'CM'][index], 80, 83);
		return canvas.toDataURL('image/png');
	}));
	for (const [index, image] of images.entries()) {
		const buffer = Buffer.from(image.split(',')[1], 'base64');
		fixtures.set(`avatar-${index}.png`, buffer);
		fs.writeFileSync(path.join(output, `fixture-${index}.png`), buffer);
	}
	fixtures.set('slow.png', fixtures.get('avatar-1.png'));
	return images;
}

// Advance retry deadlines exactly; no real backoff sleeps or server revision changes are needed.
async function testAvatarRetries(context) {
	const page = await context.newPage();
	page.on('pageerror', error => errors.push(error.message));
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
	await page.goto(origin + prefix + '?preview=1');
	await settled(page);
	await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
	let revision = 0;
	// A top-level preview is its own parent and still uses the actual isolated message API.
	const show = async (members, settings = {}) => {
		const next = `retry-${++revision}`;
		await page.evaluate(snapshot => window.postMessage(snapshot, '*'), {
			type: 'command-desk-lurk-preview', members, revision: next,
			settings: { ...DEFAULTS, ...settings }
		});
		await eventually(async () => (await state(page)).revision === next, 'Preview snapshot was not applied');
		await page.clock.runFor(32);
		await eventually(async () => !(await state(page)).activeImages, 'Fixture image request did not finish');
		await page.clock.runFor(32);
	};
	const member = name => ({ ...roster(1)[0], id: name, avatarUrl: `${prefix}${name}.png` });
	await show([member('retry-transient')]);
	let current = await state(page);
	assert.equal(current.nodes[0].imageStatus, 'failed');
	assert.equal(avatarRequests.get('retry-transient.png'), 1);
	assert.equal(current.imageRetryPending, true);
	const revisionBeforeRetry = current.revision;
	const idleFrames = current.renderCount;
	const fallbackPixels = await pixels(page);
	const firstDelay = current.nodes[0].retryInMs;
	assert.ok(firstDelay >= 1900 && firstDelay <= 2250);
	await page.clock.runFor(Math.floor(firstDelay) - 1);
	assert.equal(avatarRequests.get('retry-transient.png'), 1, 'No request before the retry deadline');
	assert.equal((await state(page)).renderCount, idleFrames, 'Waiting for a retry must not use RAF');
	await page.clock.runFor(2);
	await eventually(async () => (await state(page)).nodes[0].imageFailures === 2, 'Second temporary failure was not retried');
	current = await state(page);
	assert.equal(avatarRequests.get('retry-transient.png'), 2);
	assert.equal(current.renderCount, idleFrames, 'An unchanged fallback must not redraw after another failure');
	assert.equal(current.rafPending, false);
	assert.ok(current.nodes[0].retryInMs >= 3990 && current.nodes[0].retryInMs <= 4250, 'Retry backoff must increase');
	await page.clock.runFor(Math.ceil(current.nodes[0].retryInMs) + 1);
	await eventually(async () => (await state(page)).nodes[0].imageStatus === 'ready', 'Transient avatar did not recover');
	await page.clock.runFor(32);
	current = await state(page);
	assert.equal(current.revision, revisionBeforeRetry);
	assert.equal(avatarRequests.get('retry-transient.png'), 3);
	assert.equal(current.imageRetryPending, false);
	assert.equal(current.rafPending, false);
	assert.equal(current.renderCount, idleFrames + 1, 'Successful retry needs exactly one static redraw');
	assert.notEqual((await pixels(page)).checksum, fallbackPixels.checksum);
	await page.screenshot({ path: path.join(output, 'avatar-retry-recovered.png'), omitBackground: true });

	await show([member('retry-hidden')]);
	assert.equal((await state(page)).imageRetryPending, true);
	await show([member('retry-hidden'), ...roster(30)]);
	current = await state(page);
	assert.equal(current.hiddenCount, 21);
	assert.equal(current.imageRetryPending, false);
	const hiddenFrames = current.renderCount;
	await page.clock.runFor(61000);
	assert.equal(avatarRequests.get('retry-hidden.png'), 1, 'Capacity-hidden entries must not retry');
	assert.equal((await state(page)).renderCount, hiddenFrames);
	await show([member('retry-hidden')]);
	assert.equal(avatarRequests.get('retry-hidden.png'), 2, 'Restored visible entries may retry their expired deadline');
	await show([]);
	await page.clock.runFor(61000);
	assert.equal(avatarRequests.get('retry-hidden.png'), 2, 'Removed entries must not retry');

	await show([member('retry-evicted')]);
	assert.equal(avatarRequests.get('retry-evicted.png'), 1);
	for (const offset of [20000, 21000]) {
		await show(roster(256, offset).map(item => ({ ...item, avatarUrl: '' })), { size: 1, width: 600, overlapStep: 0 });
		assert.ok((await state(page)).cachedTiles <= 288);
	}
	assert.equal((await state(page)).imageRetryPending, false);
	await show([member('retry-evicted')]);
	assert.equal(avatarRequests.get('retry-evicted.png'), 2, 'Evicted entry must be a cold load when explicitly restored');
	assert.equal((await state(page)).nodes[0].imageFailures, 1, 'An evicted failure must not leave a retry record behind');
	await show([member('retry-disposed')]);
	assert.equal((await state(page)).imageRetryPending, true);
	await page.evaluate(() => dispatchEvent(new Event('pagehide')));
	current = await state(page);
	assert.equal(current.imageRetryPending, false);
	assert.equal(current.cachedTiles, 0);
	await page.clock.runFor(61000);
	assert.equal(avatarRequests.get('retry-disposed.png'), 1, 'Disposed sources must cancel retry timers');
	assert.equal(avatarRequests.get('retry-evicted.png'), 2);
	assert.equal((await state(page)).renderCount, current.renderCount);
	await page.close();
	console.log('PASS: deterministic avatar backoff/recovery, unchanged revision, idle RAF, no hidden/removed/evicted/disposed retries.');
}

// Run the standalone suite without starting Electron or accessing any real profile.
async function run() {
	const candidates = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
	const executablePath = candidates.find(candidate => candidate && fs.existsSync(candidate));
	browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true });
	const context = await browser.newContext({ viewport: { width: 900, height: 240 }, deviceScaleFactor: 1 });
	const decoder = await context.newPage();
	const images = await createFixtures(decoder);
	server = http.createServer(serve);
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	origin = `http://127.0.0.1:${server.address().port}`;
	await context.route('**/*', route => {
		if (route.request().url().startsWith(origin + '/')) return route.continue();
		external.push(route.request().url());
		return route.abort();
	});
	const page = await context.newPage();
	page.on('pageerror', error => errors.push(error.message));
	await page.addInitScript(() => { window.obsstudio = {}; });
	update(roster(1), { enterMs: 1000, exitMs: 600, slideMs: 650 });
	await page.goto(origin + prefix);
	await page.waitForFunction(() => window.LurkerRenderer?.getState().nodes.some(node => node.mode === 'enter' && node.p > 0.25 && node.p < 0.55));
	const entryPixels = await pixels(page);
	await screenshot(page, 'enter-digital-blocks', decoder);
	await settled(page);
	const solidPixels = await pixels(page);
	assert.ok(solidPixels.nonzero > 5000);
	assert.equal(solidPixels.cornerAlpha, 0);
	assert.ok(entryPixels.nonzero < solidPixels.nonzero, 'Entry must reveal blocks, not instantly draw a complete tile');
	assert.ok(entryPixels.colors < solidPixels.colors, 'Coarse entry has fewer colors than resolved initials');
	const transparent = await screenshot(page, 'steady-transparent', decoder);
	assert.equal(transparent.bottom[3], 0, 'OBS document background must remain transparent');
	const stableFrames = (await state(page)).renderCount;
	const stablePolls = stateRequests;
	const stableLoads = clientLoads;
	await page.waitForTimeout(1700);
	assert.ok(stateRequests >= stablePolls + 2);
	assert.equal((await state(page)).renderCount, stableFrames, 'Unchanged polls must not start RAF');
	assert.equal(clientLoads, stableLoads, 'Nested client.js must not trigger reload loops');
	assert.equal(heartbeats[0].obs, false, 'Startup must not advertise OBS health before the first valid snapshot');
	assert.equal(heartbeats[0].active, null, 'Initial visibility must not invent a confirmed active state');
	assert.equal(heartbeats[0].visible, true);
	await eventually(() => heartbeats.some(beat => beat.version === model.version && beat.obs === true && typeof beat.clientId === 'string' && beat.clientId.length > 8), 'Fresh direct OBS source did not report healthy');
	let activityBeatIndex = heartbeats.length;
	await page.evaluate(() => dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: true } })));
	await eventually(() => heartbeats.slice(activityBeatIndex).some(beat => beat.obs && beat.active === true && beat.visible), 'Confirmed OBS activity was not reported');
	activityBeatIndex = heartbeats.length;
	await page.evaluate(() => {
		dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: false } }));
		dispatchEvent(new CustomEvent('obsSourceVisibleChanged', { detail: { visible: false } }));
		dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: 'true' } }));
		dispatchEvent(new CustomEvent('obsSourceVisibleChanged', { detail: { visible: 'true' } }));
	});
	await eventually(() => heartbeats.slice(activityBeatIndex).some(beat => beat.obs && beat.active === false && beat.visible === false), 'Inactive/hidden OBS events must be reported without truthy string coercion');
	await page.evaluate(() => {
		dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: true } }));
		dispatchEvent(new CustomEvent('obsSourceVisibleChanged', { detail: { visible: true } }));
	});
	console.log('PASS: nested bootstrap, coarse entry pixels, transparent PNG, idle RAF, OBS heartbeat.');

	update([]);
	await page.waitForFunction(() => window.LurkerRenderer.getState().nodes.some(node => node.mode === 'exit' && node.p > 0.2 && node.p < 0.6));
	const exitPixels = await pixels(page);
	assert.ok(exitPixels.nonzero > 0 && exitPixels.opaque < solidPixels.opaque / 2);
	assert.notEqual(exitPixels.checksum, solidPixels.checksum);
	await screenshot(page, 'exit-small-particles', decoder);
	await settled(page);
	assert.equal((await pixels(page)).nonzero, 0);

	update(roster(30), { enterMs: 350, exitMs: 320, slideMs: 650 });
	await settled(page);
	assert.deepEqual((await state(page)).visible.map(tile => tile.id), roster(30).slice(20).map(member => member.id));
	update(roster(22));
	await page.waitForFunction(() => window.LurkerRenderer.getState().nodes.some(node => node.id === 'fixture-12' && node.mode === 'restore'));
	await settled(page);
	assert.deepEqual((await state(page)).visible.map(tile => tile.id), roster(22).slice(12).map(member => member.id));
	const beforeSlide = await state(page);
	update(model.members, { direction: 'left' });
	await page.waitForFunction(rev => window.LurkerRenderer.getState().revision === rev, model.revision);
	await page.waitForTimeout(120);
	const duringSlide = await state(page);
	const moving = duringSlide.nodes.find(node => node.id === 'fixture-21');
	assert.ok(moving.x > 0 && moving.x < beforeSlide.visible.at(-1).x, 'Direction changes must slide through intermediate positions');
	await screenshot(page, 'direction-mid-slide', decoder);
	await settled(page);
	const left = await state(page);
	assert.equal(left.visible.at(-1).id, 'fixture-21');
	assert.equal(left.visible.at(-1).x, 0);
	const topPixel = await page.evaluate(() => Array.from(document.querySelector('canvas').getContext('2d').getImageData(10, 40, 1, 1).data));
	assert.deepEqual(topPixel, [40, 117, 205, 255], 'Newest tile paints over older tiles even when direction is left');
	await screenshot(page, 'restored-left-stack', decoder);
	console.log('PASS: small exit particles, hidden restoration, smooth slide, newest-on-top direction reversal.');

	update(roster(10000), { direction: 'right' });
	await settled(page);
	assert.equal((await state(page)).memberCount, 10000);
	for (const width of [1920, 601, 600, 375, 374, 320, 79, 24]) {
		await page.setViewportSize({ width, height: 240 });
		await page.waitForTimeout(20);
		bounds(await state(page));
		await settled(page);
		bounds(await state(page));
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
		await screenshot(page, `resize-${width}`, decoder);
	}
	await page.setViewportSize({ width: 900, height: 240 });
	update([{ ...roster(1)[0], id: 'race', avatarUrl: `${prefix}slow.png` }], { enterMs: 0 });
	await page.waitForFunction(() => window.LurkerRenderer.getState().nodes.some(node => node.id === 'race' && node.imageStatus === 'loading'));
	update([{ ...roster(1)[0], id: 'race', avatarUrl: `${prefix}avatar-2.png` }]);
	await settled(page);
	const racePixels = await pixels(page);
	await page.waitForTimeout(2000);
	assert.equal((await pixels(page)).checksum, racePixels.checksum, 'Late old avatar must not replace the current tile');
	update([{ ...roster(1)[0], avatarUrl: `${prefix}missing.png`, name: 'Fallback Guest' }]);
	await settled(page);
	assert.equal((await state(page)).nodes[0].imageStatus, 'failed');
	assert.ok((await pixels(page)).nonzero > 5000);
	await screenshot(page, 'initials-fallback', decoder);
	console.log('PASS: 10,000 members, live resize boundaries, bounded images/cache, late-load race, fallback initials.');

	await page.emulateMedia({ reducedMotion: 'reduce' });
	update(roster(3), { enterMs: 1000, slideMs: 1000, exitMs: 1000 });
	await settled(page);
	assert.ok((await state(page)).nodes.every(node => node.mode === 'steady'));
	update(roster(2), { direction: 'left' });
	await settled(page);
	assert.equal((await state(page)).nodes.length, 2);
	await screenshot(page, 'reduced-motion', decoder);
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	update(model.members, { enterMs: 200, exitMs: 200, slideMs: 200 });
	await settled(page);
	hanging = true;
	await page.waitForTimeout(4300);
	assert.ok(abortedRequests > 0, 'Hung GET must be aborted at the request deadline');
	hanging = false;
	await page.waitForTimeout(1500);
	await settled(page);
	failure = true;
	await page.waitForTimeout(2200);
	assert.ok((await pixels(page)).nonzero > 0, 'Brief outages retain the current visual');
	await page.waitForFunction(() => !window.LurkerRenderer.getState().fresh && window.LurkerRenderer.getState().nodes.length === 0, null, { timeout: 18000 });
	assert.equal((await pixels(page)).nonzero, 0);
	assert.equal(model.members.length, 2);
	assert.equal((await state(page)).memberCount, 2);
	await screenshot(page, 'stale-transparent', decoder);
	const staleBeatIndex = heartbeats.length;
	await eventually(() => heartbeats.length > staleBeatIndex, 'Stale direct source stopped sending health updates');
	assert.ok(heartbeats.slice(staleBeatIndex).every(beat => beat.obs === false), 'A stale renderer must withdraw OBS health');
	failure = false;
	await page.waitForFunction(() => window.LurkerRenderer.getState().fresh);
	await settled(page);
	assert.ok((await pixels(page)).nonzero > 0, 'Same-revision reconnect restores retained members');
	const recoveredBeatIndex = heartbeats.length;
	await eventually(() => heartbeats.slice(recoveredBeatIndex).some(beat => beat.obs === true), 'Fresh reconnect did not restore OBS health');
	console.log('PASS: reduced motion, request abort timeout, brief-outage hold, stale hide/heartbeat withdrawal, same-revision reconnect.');

	const previousClientId = heartbeats[0].clientId;
	model.version = 'fixture-v2';
	await page.waitForFunction(() => window.LURKER_VERSION === 'fixture-v2', null, { timeout: 10000 });
	await settled(page);
	assert.ok(conflicts > 0);
	assert.equal(model.members.length, 2);
	assert.ok(heartbeats.some(beat => beat.version === 'fixture-v2' && beat.clientId === previousClientId));
	mismatch200 = true;
	model.version = 'fixture-v3';
	await page.waitForFunction(() => window.LURKER_VERSION === 'fixture-v3', null, { timeout: 10000 });
	await settled(page);
	await page.close();

	const host = await context.newPage();
	host.on('pageerror', error => errors.push(error.message));
	const beatsBeforePreview = heartbeats.length;
	await host.goto(origin + '/host.html');
	const frame = host.frames().find(candidate => candidate.url().includes('?preview=1'));
	await settled(frame);
	const sample = { type: 'command-desk-lurk-preview', revision: 'local-sample', settings: { ...DEFAULTS, size: 110, borderColor: '#f1ba54', enterMs: 200 }, members: [{ id: 'sample', login: 'sample', name: 'Sample Guest', avatarUrl: images[1], joinedAt: 1 }] };
	await host.evaluate(message => document.querySelector('iframe').contentWindow.postMessage(message, '*'), sample);
	await settled(frame, 'local-sample');
	assert.equal((await state(frame)).override, true);
	assert.equal((await state(frame)).version, model.version);
	const pollsBeforeOverride = stateRequests;
	await frame.evaluate(() => { window.obsstudio = {}; });
	await host.waitForTimeout(3400);
	assert.equal(stateRequests, pollsBeforeOverride, 'Override must stop polling, not merely ignore its result');
	assert.equal(heartbeats.length, beatsBeforePreview, 'Preview may never advertise an OBS heartbeat');
	await frame.evaluate(() => window.postMessage({ type: 'command-desk-lurk-preview', reset: true }, '*'));
	await host.waitForTimeout(100);
	assert.equal((await state(frame)).override, true, 'Only the actual parent may control preview');
	const previewPNG = await screenshot(host, 'iframe-isolated-preview', decoder);
	assert.deepEqual(previewPNG.bottom, [99, 42, 72, 255]);
	await host.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ type: 'command-desk-lurk-preview', reset: true }, '*'));
	await settled(frame);
	assert.equal((await state(frame)).override, false);
	assert.equal((await state(frame)).memberCount, model.members.length);
	await host.addInitScript(() => { window.obsstudio = {}; });
	await frame.goto(origin + prefix);
	await settled(frame);
	assert.equal(await frame.evaluate(() => !!window.obsstudio), true);
	await host.waitForTimeout(3400);
	assert.equal(heartbeats.length, beatsBeforePreview, 'An OBS-injected non-preview iframe must not double-count its loader');
	await host.close();
	console.log('PASS: 409 and payload-version reload, stable client identity, isolated preview/reset, no preview or nested-source heartbeat.');

	const dense = await browser.newContext({ viewport: { width: 600, height: 240 }, deviceScaleFactor: 3, reducedMotion: 'reduce' });
	const retina = await dense.newPage();
	retina.on('pageerror', error => errors.push(error.message));
	await retina.goto(origin + prefix + '?preview=1');
	await settled(retina);
	assert.equal((await state(retina)).dpr, 2);
	assert.equal((await pixels(retina)).width, 1200);
	await screenshot(retina, 'dpr-capped-two', decoder);
	await dense.close();
	await testAvatarRetries(context);
	assert.deepEqual(errors, []);
	assert.deepEqual(external, []);
	assert.ok(heartbeats.every(beat => typeof beat.version === 'string' && typeof beat.obs === 'boolean' && typeof beat.clientId === 'string' && (beat.active === null || typeof beat.active === 'boolean') && typeof beat.visible === 'boolean'));
	console.log(`PASS: DPR cap, no page errors, no external requests. PNG evidence: ${output}`);
}

run().catch(error => {
	console.error(error);
	console.error(`PNG evidence: ${output}`);
	process.exitCode = 1;
}).finally(async () => {
	if (browser) await browser.close();
	if (server) {
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});

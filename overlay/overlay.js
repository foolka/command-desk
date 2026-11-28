(function () {
	'use strict';
	const canvas = document.querySelector('.js-lurker');
	const context = canvas.getContext('2d', { alpha: true });
	const layoutApi = window.LurkerLayout;
	const preview = new URLSearchParams(location.search).get('preview') === '1';
	const directSource = !preview && window === parent;
	const version = String(window.LURKER_VERSION || '');
	const motion = matchMedia('(prefers-reduced-motion: reduce)');
	const nodes = new Map();
	const cache = new Map();
	const requests = new Set();
	const MAX_IMAGES = 6;
	const MAX_CACHE = 288;
	const MAX_CACHE_PIXELS = 8 * 1024 * 1024;
	const MAX_EXITING = 24;
	const MAX_SHARDS = 12000;
	const IMAGE_RETRY_BASE_MS = 2000;
	const IMAGE_RETRY_MAX_MS = 30000;
	let members = [];
	let settings = layoutApi.normalizeSettings({});
	let layout = layoutApi.computeLayout([], settings, innerWidth, innerHeight);
	let revision = null;
	let fresh = false;
	let override = false;
	let stopped = false;
	let reloading = false;
	let frame = 0;
	let renderCount = 0;
	let activeImages = 0;
	let pollTimer = 0;
	let beatTimer = 0;
	let staleTimer = 0;
	let imageRetryTimer = 0;
	let pollController = null;
	let dpr = 1;
	let clientId = '';
	let obsActive = null;
	let obsVisible = !document.hidden;

	// Reuse a tab identity through version reloads, without touching the application profile.
	function getClientId() {
		let id = '';
		try { id = sessionStorage.getItem('command-desk-lurk-client') || ''; } catch (_) { /* Storage can be disabled in OBS. */ }
		if (!id) id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `lurk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		try { sessionStorage.setItem('command-desk-lurk-client', id); } catch (_) { /* An in-memory identity is sufficient. */ }
		return id;
	}

	// Produce deterministic effects and initials colors without retaining particle objects.
	function hash(text) {
		let value = 2166136261;
		for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
		return value >>> 0;
	}

	// Smoothly ease movement and opacity to rest.
	function ease(value) {
		return 1 - Math.pow(1 - Math.max(0, Math.min(1, value)), 3);
	}

	// Read a bounded animation fraction, including zero-duration reduced motion.
	function progress(now, start, duration) {
		return duration ? Math.max(0, Math.min(1, (now - start) / duration)) : 1;
	}

	// Draw rounded paths without relying on newer OBS canvas APIs.
	function rounded(ctx, x, y, width, height, radius) {
		const r = Math.max(0, Math.min(radius, width / 2, height / 2));
		ctx.beginPath();
		ctx.moveTo(x + r, y);
		ctx.arcTo(x + width, y, x + width, y + height, r);
		ctx.arcTo(x + width, y + height, x, y + height, r);
		ctx.arcTo(x, y + height, x, y, r);
		ctx.arcTo(x, y, x + width, y, r);
		ctx.closePath();
	}

	// Accept real raster avatar sources only; preview PNG data URLs never reach the network.
	function avatarSource(value) {
		if (typeof value !== 'string' || !value) return '';
		if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) return value.length <= 1024 * 1024 ? value : '';
		if (value.length > 4096) return '';
		try {
			const url = new URL(value, location.href);
			return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
		} catch (_) { return ''; }
	}

	// Paint a cached square tile, with a polished local initials fallback on all failures.
	function paintTile(entry, image) {
		const { tile, member, style } = entry;
		const ctx = tile.getContext('2d');
		const side = tile.width;
		const scale = side / style.size;
		const border = style.borderWidth * scale;
		const radius = style.radius * scale;
		ctx.clearRect(0, 0, side, side);
		ctx.save();
		rounded(ctx, 0, 0, side, side, radius);
		ctx.clip();
		const hue = hash(member.id) % 360;
		const background = ctx.createLinearGradient(0, 0, side, side);
		background.addColorStop(0, `hsl(${hue}, 42%, 38%)`);
		background.addColorStop(1, `hsl(${(hue + 25) % 360}, 38%, 22%)`);
		ctx.fillStyle = background;
		ctx.fillRect(0, 0, side, side);
		if (image) {
			const crop = Math.min(image.naturalWidth, image.naturalHeight);
			ctx.drawImage(image, (image.naturalWidth - crop) / 2, (image.naturalHeight - crop) / 2, crop, crop, 0, 0, side, side);
		} else {
			const words = String(member.name || member.login || '?').trim().split(/\s+/u);
			const initials = (words.length > 1 ? Array.from(words[0])[0] + Array.from(words.at(-1))[0] : Array.from(words[0]).slice(0, 2).join('')).toLocaleUpperCase();
			ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
			ctx.fillRect(0, 0, side, side * 0.44);
			ctx.fillStyle = '#ffffff';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.font = `600 ${Math.round(side * 0.34)}px "Segoe UI", Arial, sans-serif`;
			ctx.fillText(initials || '?', side / 2, side * 0.52, side * 0.8);
		}
		if (border > 0) {
			rounded(ctx, border / 2, border / 2, side - border, side - border, Math.max(0, radius - border / 2));
			ctx.strokeStyle = style.borderColor;
			ctx.lineWidth = border;
			ctx.stroke();
		}
		ctx.restore();
		const small = entry.pixel;
		small.width = Math.max(1, Math.ceil(style.size / 8));
		small.height = small.width;
		small.getContext('2d').drawImage(tile, 0, 0, small.width, small.height);
	}

	// Release image callbacks, timeout and decoded image data together.
	function finishImage(entry) {
		if (!entry.image) return;
		clearTimeout(entry.timeout);
		entry.image.onload = null;
		entry.image.onerror = null;
		entry.image.src = '';
		entry.image = null;
		activeImages--;
	}

	// Hidden, stale and exiting tiles may retain a raster, but never request another avatar.
	function visibleEntries() {
		if (stopped || !fresh || !settings.enabled) return new Set();
		return new Set(layout.visible.map(item => nodes.get(item.id)?.entry).filter(entry => entry && cache.get(entry.key) === entry));
	}

	// One delayed timer handles all live failures without a render loop or per-tile timers.
	function scheduleImageRetry() {
		clearTimeout(imageRetryTimer);
		imageRetryTimer = 0;
		if (stopped || activeImages >= MAX_IMAGES) return;
		let next = Infinity;
		for (const entry of visibleEntries()) {
			if (entry.status === 'failed' && entry.retryAt > 0) next = Math.min(next, entry.retryAt);
		}
		if (Number.isFinite(next)) imageRetryTimer = setTimeout(() => {
			imageRetryTimer = 0;
			pumpImages();
		}, Math.max(1, Math.ceil(next - performance.now())));
	}

	// Keep only bounded cached rasters; live nodes retain their own tile until their exit ends.
	function trimCache() {
		const live = new Set(Array.from(nodes.values(), node => node.entry));
		const visible = visibleEntries();
		let pixels = Array.from(cache.values()).reduce((sum, entry) => sum + entry.tile.width ** 2, 0);
		for (const [key, entry] of cache) {
			if (!visible.has(entry) && entry.image) {
				finishImage(entry);
				entry.status = 'queued';
			}
			if (live.has(entry)) continue;
			if (entry.status === 'queued' || entry.status === 'loading' || cache.size > MAX_CACHE || pixels > MAX_CACHE_PIXELS) {
				finishImage(entry);
				pixels -= entry.tile.width ** 2;
				cache.delete(key);
			}
		}
	}

	// Start at most six avatar loads, guarding both cancelled and replaced tile callbacks.
	function pumpImages() {
		if (stopped) return;
		const now = performance.now();
		for (const entry of visibleEntries()) {
			if (activeImages >= MAX_IMAGES) break;
			if (entry.status === 'failed' && entry.retryAt > 0 && entry.retryAt <= now) entry.status = 'queued';
			if (entry.status !== 'queued') continue;
			entry.status = 'loading';
			const image = new Image();
			entry.image = image;
			activeImages++;
			image.crossOrigin = 'anonymous';
			image.decoding = 'async';
			// A callback may arrive after resize, eviction, preview reset or a new avatar URL.
			const complete = success => {
				if (entry.image !== image) return;
				if (success && cache.get(entry.key) === entry && image.naturalWidth > 0 && image.naturalHeight > 0 && image.naturalWidth <= 4096 && image.naturalHeight <= 4096) {
					try { paintTile(entry, image); entry.status = 'ready'; } catch (_) { entry.status = 'failed'; }
				} else entry.status = 'failed';
				if (entry.status === 'failed' && /^https?:/i.test(entry.source)) {
					entry.failures = Math.min(16, entry.failures + 1);
					entry.retryAt = performance.now() + Math.min(IMAGE_RETRY_MAX_MS, IMAGE_RETRY_BASE_MS * 2 ** (entry.failures - 1)) + hash(entry.key) % 251;
				} else {
					entry.failures = 0;
					entry.retryAt = 0;
				}
				finishImage(entry);
				if (entry.status === 'ready' && visibleEntries().has(entry)) invalidate();
				pumpImages();
			};
			image.onload = () => complete(true);
			image.onerror = () => complete(false);
			entry.timeout = setTimeout(() => complete(false), 6000);
			image.src = entry.source;
		}
		scheduleImageRetry();
	}

	// Share immutable raster tiles across polls, while limiting total live raster resolution.
	function tileFor(member) {
		const side = Math.max(1, Math.min(512, Math.round(layout.size * dpr), Math.floor(Math.sqrt(MAX_CACHE_PIXELS / Math.max(1, layout.visibleCount + MAX_EXITING)))));
		const style = { size: settings.size, radius: settings.radius, borderWidth: settings.borderWidth, borderColor: settings.borderColor };
		const source = avatarSource(member.avatarUrl);
		const key = JSON.stringify([member.id, member.name, member.login, source, style, side]);
		let entry = cache.get(key);
		if (entry) {
			cache.delete(key);
			cache.set(key, entry);
			return entry;
		}
		const tile = document.createElement('canvas');
		tile.width = tile.height = side;
		entry = { key, tile, pixel: document.createElement('canvas'), member, style, source, status: source ? 'queued' : 'failed', image: null, timeout: 0, failures: 0, retryAt: 0 };
		paintTile(entry, null);
		cache.set(key, entry);
		return entry;
	}

	// Sample current geometry so mid-animation retargets do not jump.
	function sample(node, now) {
		const fraction = ease(progress(now, node.moveAt, node.moveMs));
		const size = Math.min(layout.width, innerHeight, node.fromSize + (node.toSize - node.fromSize) * fraction);
		const x = node.fromX + (node.toX - node.fromX) * fraction;
		const p = progress(now, node.modeAt, node.modeMs);
		let alpha = 1;
		if (node.mode === 'hide') alpha = node.startAlpha * (1 - ease(p));
		if (node.mode === 'restore') alpha = node.startAlpha + (1 - node.startAlpha) * ease(p);
		return { x: Math.max(0, Math.min(x, layout.width - size)), size, p, alpha };
	}

	// Reconcile visibility only: capacity and stale-state hiding never delete server members.
	function reconcile(previousIds) {
		const now = performance.now();
		layout = layoutApi.computeLayout(members, { ...settings, enabled: settings.enabled && fresh }, innerWidth, innerHeight);
		dpr = Math.min(2, Math.max(1, devicePixelRatio || 1));
		const width = Math.ceil(layout.width * dpr);
		const height = Math.ceil(Math.min(innerHeight, layout.size + 8) * dpr);
		let changed = canvas.width !== width || canvas.height !== height;
		if (changed) {
			canvas.width = width;
			canvas.height = height;
			canvas.style.width = `${layout.width}px`;
			canvas.style.height = `${height / dpr}px`;
		}
		const currentIds = new Set(members.map(member => member.id));
		const targets = new Set(layout.visible.map(item => item.id));
		for (const node of nodes.values()) {
			if (targets.has(node.id)) continue;
			const nextMode = currentIds.has(node.id) ? 'hide' : 'exit';
			if (node.mode === nextMode) continue;
			const current = sample(node, now);
			node.fromX = node.toX = current.x;
			node.fromSize = node.toSize = current.size;
			node.moveMs = 0;
			node.mode = nextMode;
			node.modeAt = now;
			node.modeMs = motion.matches ? 0 : settings.exitMs;
			node.startAlpha = current.alpha;
			changed = true;
		}
		for (const item of layout.visible) {
			let node = nodes.get(item.id);
			const entry = tileFor(item.member);
			if (!node) {
				const restore = previousIds.has(item.id);
				node = { id: item.id, seed: hash(item.id), entry, z: item.z, fromX: item.x, toX: item.x, fromSize: item.size, toSize: item.size, moveAt: now, moveMs: 0, mode: restore ? 'restore' : 'enter', modeAt: now, modeMs: motion.matches ? 0 : settings.enterMs, startAlpha: 0 };
				nodes.set(item.id, node);
				changed = true;
			} else {
				const current = sample(node, now);
				if (node.toX !== item.x || node.toSize !== item.size) {
					node.fromX = current.x;
					node.fromSize = current.size;
					node.toX = item.x;
					node.toSize = item.size;
					node.moveAt = now;
					node.moveMs = motion.matches ? 0 : settings.slideMs;
					changed = true;
				}
				if (node.mode === 'hide' || node.mode === 'exit') {
					node.mode = 'restore';
					node.startAlpha = current.alpha;
					node.modeAt = now;
					node.modeMs = motion.matches ? 0 : settings.enterMs;
					changed = true;
				}
				if (node.entry !== entry || node.z !== item.z) changed = true;
				node.entry = entry;
				node.z = item.z;
			}
		}
		const exiting = Array.from(nodes.values()).filter(node => node.mode === 'hide' || node.mode === 'exit');
		for (const node of exiting.slice(0, Math.max(0, exiting.length - MAX_EXITING))) nodes.delete(node.id);
		canvas.dataset.revision = String(revision ?? '');
		canvas.dataset.visible = String(layout.visibleCount);
		canvas.dataset.hidden = String(layout.hiddenCount);
		canvas.dataset.preview = String(preview);
		canvas.dataset.override = String(override);
		canvas.dataset.fresh = String(fresh);
		trimCache();
		pumpImages();
		if (changed) invalidate();
	}

	// Render entry as coarse digital blocks, then resolve the full avatar and border.
	function drawEntry(node, current, shardBudget) {
		const { x, size, p } = current;
		const grid = Math.max(1, Math.min(Math.ceil(size / 8), Math.floor(Math.sqrt(shardBudget))));
		const step = size / grid;
		context.save();
		rounded(context, x, 0, size, size, settings.radius * size / settings.size);
		context.clip();
		context.imageSmoothingEnabled = false;
		for (let row = 0; row < grid; row++) {
			for (let column = 0; column < grid; column++) {
				const seed = (Math.imul(row * grid + column + 1, 2654435761) ^ node.seed) >>> 0;
				const local = Math.max(0, Math.min(1, (p - (seed % 1000) / 1000 * 0.55) / 0.35));
				if (!local) continue;
				context.globalAlpha = ease(local);
				const pixel = node.entry.pixel;
				context.drawImage(pixel, Math.min(pixel.width - 1, Math.floor(column * pixel.width / grid)), Math.min(pixel.height - 1, Math.floor(row * pixel.height / grid)), 1, 1, x + column * step, row * step, step + 0.2, step + 0.2);
			}
		}
		context.imageSmoothingEnabled = true;
		context.globalAlpha = ease(Math.max(0, (p - 0.6) / 0.4));
		context.drawImage(node.entry.tile, x, 0, size, size);
		context.restore();
	}

	// Dissolve into small, short-travel particles with a bounded per-frame draw budget.
	function drawExit(node, current, shardBudget) {
		const { x, size, p } = current;
		const grid = Math.max(1, Math.min(Math.ceil(size / 3), Math.floor(Math.sqrt(shardBudget))));
		const step = size / grid;
		const sourceStep = node.entry.tile.width / grid;
		context.save();
		for (let row = 0; row < grid; row++) {
			for (let column = 0; column < grid; column++) {
				const seed = (Math.imul(row * grid + column + 1, 2246822519) ^ node.seed) >>> 0;
				const local = Math.min(1, Math.max(0, (p - (seed % 100) / 100 * 0.15) / 0.85));
				context.globalAlpha = (1 - ease(local)) * node.startAlpha;
				if (!context.globalAlpha) continue;
				const travelX = ((seed % 9) - 4) * local;
				const travelY = (((seed >>> 4) % 9) - 4) * local;
				const shrink = step * local * 0.55;
				context.drawImage(node.entry.tile, column * sourceStep, row * sourceStep, sourceStep, sourceStep, x + column * step + travelX + shrink / 2, row * step + travelY + shrink / 2, step - shrink, step - shrink);
			}
		}
		context.restore();
	}

	// Draw only on invalidation or while an actual transition is unfinished.
	function render(now) {
		frame = 0;
		if (stopped) return;
		renderCount++;
		context.setTransform(dpr, 0, 0, dpr, 0, 0);
		context.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
		context.save();
		context.beginPath();
		context.rect(0, 0, layout.width, canvas.height / dpr);
		context.clip();
		let animating = false;
		const ordered = Array.from(nodes.values()).sort((a, b) => Number(a.mode !== 'exit' && a.mode !== 'hide') - Number(b.mode !== 'exit' && b.mode !== 'hide') || a.z - b.z);
		const effects = ordered.filter(node => node.mode === 'enter' || node.mode === 'exit').length;
		const shardBudget = Math.max(1, Math.floor(MAX_SHARDS / Math.max(1, effects)));
		for (const node of ordered) {
			if (motion.matches) node.modeMs = node.moveMs = 0;
			const current = sample(node, now);
			if ((node.mode === 'exit' || node.mode === 'hide') && current.p >= 1) {
				nodes.delete(node.id);
				continue;
			}
			if (node.mode !== 'steady' && current.p >= 1) node.mode = 'steady';
			if (node.mode === 'enter') drawEntry(node, current, shardBudget);
			else if (node.mode === 'exit') drawExit(node, current, shardBudget);
			else {
				context.globalAlpha = current.alpha;
				context.drawImage(node.entry.tile, current.x, 0, current.size, current.size);
				context.globalAlpha = 1;
			}
			if (node.mode !== 'steady' || progress(now, node.moveAt, node.moveMs) < 1) animating = true;
		}
		context.restore();
		canvas.dataset.animating = String(animating);
		if (animating) frame = requestAnimationFrame(render);
		else trimCache();
	}

	// Coalesce multiple image/state/resize invalidations into one frame.
	function invalidate() {
		if (!frame && !stopped) frame = requestAnimationFrame(render);
	}

	// Apply server or parent snapshots without changing their chronological order.
	function applySnapshot(snapshot) {
		if (!snapshot || !Array.isArray(snapshot.members) || !snapshot.settings || typeof snapshot.settings !== 'object') throw new Error('Invalid lurker snapshot');
		const previousIds = new Set(members.map(member => member.id));
		const seen = new Set();
		members = snapshot.members.filter(member => {
			if (!member || member.id === undefined || member.id === null) return false;
			const id = String(member.id);
			if (!id || seen.has(id)) return false;
			seen.add(id);
			return true;
		}).map(member => ({ ...member, id: String(member.id) }));
		settings = layoutApi.normalizeSettings(snapshot.settings);
		revision = snapshot.revision ?? null;
		fresh = true;
		reconcile(previousIds);
	}

	// Reload the client only; roster lifetime remains entirely server-side.
	function reloadClient() {
		if (reloading || stopped) return;
		reloading = true;
		dispose();
		location.reload();
	}

	// Bound all API requests, including a connected socket whose body never finishes.
	async function request(url, options, controller) {
		requests.add(controller);
		const timeout = setTimeout(() => controller.abort(), 3000);
		try {
			const response = await fetch(url, { ...options, cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
			if (controller.signal.aborted) throw new Error('Cancelled lurker request');
			if (response.status === 409) {
				reloadClient();
				throw new Error('Obsolete lurker client');
			}
			if (!response.ok) throw new Error(`Lurker HTTP ${response.status}`);
			const payload = response.status === 204 ? null : await response.json();
			if (controller.signal.aborted) throw new Error('Cancelled lurker request');
			if (payload && payload.version !== undefined && String(payload.version) !== version) {
				reloadClient();
				throw new Error('Lurker version changed');
			}
			return payload;
		} finally {
			clearTimeout(timeout);
			requests.delete(controller);
		}
	}

	// Poll sequentially; temporary failures keep the last good roster for fifteen seconds.
	async function poll() {
		if (stopped || override) return;
		const controller = new AbortController();
		pollController = controller;
		let delay = document.hidden ? 1000 : 500;
		try {
			const snapshot = await request(`./state?clientVersion=${encodeURIComponent(version)}`, {}, controller);
			if (stopped || override || pollController !== controller) return;
			if (!snapshot || snapshot.version === undefined) throw new Error('Missing lurker version');
			if (!fresh || snapshot.revision === undefined || snapshot.revision !== revision) applySnapshot(snapshot);
			clearTimeout(staleTimer);
			staleTimer = setTimeout(() => {
				fresh = false;
				reconcile(new Set(members.map(member => member.id)));
			}, 15000);
		} catch (_) { delay = 1000; }
		finally {
			if (pollController === controller) {
				pollController = null;
				if (!stopped && !override) pollTimer = setTimeout(poll, delay);
			}
		}
	}

	// Activity is unknown until OBS sends its explicit event; visibility is not activity.
	function onObsActive(event) {
		if (typeof event.detail?.active === 'boolean') obsActive = event.detail.active;
	}

	// OBS supplies source visibility independently of scene activity.
	function onObsVisible(event) {
		if (typeof event.detail?.visible === 'boolean') obsVisible = event.detail.visible;
	}

	// OBS initializes document visibility from source_showing before its first custom event.
	function onDocumentVisibility() {
		obsVisible = !document.hidden;
	}

	// Only top-level sources report directly; an iframe's loader owns its heartbeat identity.
	async function heartbeat() {
		if (!directSource || stopped) return;
		try {
			await request('./heartbeat', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ version, obs: fresh && !!window.obsstudio, clientId, active: obsActive, visible: obsVisible })
			}, new AbortController());
		} catch (_) { /* The state poll owns freshness and reconnect behavior. */ }
		if (!stopped) beatTimer = setTimeout(heartbeat, 3000);
	}

	// Accept isolated live or sample previews only from the embedding parent window.
	function onPreview(event) {
		if (!preview || event.source !== parent || !event.data || event.data.type !== 'command-desk-lurk-preview') return;
		const data = event.data;
		if (data.reset === true) {
			override = false;
			canvas.dataset.override = 'false';
			clearTimeout(pollTimer);
			clearTimeout(staleTimer);
			if (pollController) pollController.abort();
			pollController = null;
			staleTimer = setTimeout(() => {
				fresh = false;
				reconcile(new Set(members.map(member => member.id)));
			}, 15000);
			fresh = false;
			poll();
			return;
		}
		if (!Array.isArray(data.members) || !data.settings || typeof data.settings !== 'object') return;
		override = true;
		clearTimeout(pollTimer);
		clearTimeout(staleTimer);
		clearTimeout(imageRetryTimer);
		imageRetryTimer = 0;
		if (pollController) pollController.abort();
		pollController = null;
		applySnapshot(data);
	}

	// Resize retained nodes smoothly and keep every tile within the new viewport immediately.
	function onResize() {
		reconcile(new Set(members.map(member => member.id)));
	}

	// Stop every repeating resource when the browser source is destroyed or reloaded.
	function dispose() {
		stopped = true;
		clearTimeout(pollTimer);
		clearTimeout(beatTimer);
		clearTimeout(staleTimer);
		clearTimeout(imageRetryTimer);
		imageRetryTimer = 0;
		cancelAnimationFrame(frame);
		frame = 0;
		for (const controller of requests) controller.abort();
		for (const entry of cache.values()) finishImage(entry);
		cache.clear();
		nodes.clear();
		removeEventListener('resize', onResize);
		removeEventListener('message', onPreview);
		removeEventListener('obsSourceActiveChanged', onObsActive);
		removeEventListener('obsSourceVisibleChanged', onObsVisible);
		document.removeEventListener('visibilitychange', onDocumentVisibility);
		motion.removeEventListener('change', onResize);
	}

	// Expose read-only rendering diagnostics for iframe and OBS regression tests.
	window.LurkerRenderer = Object.freeze({
		getState() {
			const now = performance.now();
			return {
				version, preview, override, fresh, revision, reloading, renderCount, obsActive, obsVisible,
				memberCount: members.length, visibleCount: layout.visibleCount, hiddenCount: layout.hiddenCount,
				width: layout.width, size: layout.size, dpr, rafPending: !!frame, imageRetryPending: !!imageRetryTimer,
				activeImages, cachedTiles: cache.size, cachedPixels: Array.from(cache.values()).reduce((sum, entry) => sum + entry.tile.width ** 2, 0),
				visible: layout.visible.map(item => ({ id: item.id, x: item.x, size: item.size, z: item.z })),
				nodes: Array.from(nodes.values(), node => ({ id: node.id, z: node.z, mode: node.mode, ...sample(node, now), imageStatus: node.entry.status, imageFailures: node.entry.failures, retryInMs: Math.max(0, node.entry.retryAt - now) }))
			};
		}
	});
	addEventListener('resize', onResize);
	if (preview) addEventListener('message', onPreview);
	motion.addEventListener('change', onResize);
	addEventListener('pagehide', dispose, { once: true });
	if (directSource) {
		clientId = getClientId();
		addEventListener('obsSourceActiveChanged', onObsActive);
		addEventListener('obsSourceVisibleChanged', onObsVisible);
		document.addEventListener('visibilitychange', onDocumentVisibility);
	}
	if (version) {
		poll();
		heartbeat();
	} else pollTimer = setTimeout(reloadClient, 1000);
}());

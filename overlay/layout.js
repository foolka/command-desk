(function (root, factory) {
	'use strict';
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.LurkerLayout = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';
	const MAX_VISIBLE = 256;
	const DEFAULTS = Object.freeze({
		enabled: true,
		size: 80,
		width: 600,
		radius: 16,
		borderWidth: 3,
		borderColor: '#78d6bd',
		overlapStep: 3,
		maxOverlap: 32,
		direction: 'right',
		absenceMinutes: 5,
		enterMs: 700,
		exitMs: 320,
		slideMs: 420
	});

	// Keep untrusted numeric settings finite and within rendering budgets.
	function number(value, fallback, min, max) {
		const parsed = typeof value === 'number' ? value : Number(value);
		return Math.min(max, Math.max(min, Number.isFinite(parsed) && value !== null ? parsed : fallback));
	}

	// Normalize presentation only; expiry and membership always belong to the server.
	function normalizeSettings(input) {
		const source = input && typeof input === 'object' ? input : {};
		const size = number(source.size, DEFAULTS.size, 1, 512);
		return {
			enabled: source.enabled !== false,
			size,
			width: number(source.width, DEFAULTS.width, 0, 16384),
			radius: number(source.radius, DEFAULTS.radius, 0, size / 2),
			borderWidth: number(source.borderWidth, DEFAULTS.borderWidth, 0, size / 2),
			borderColor: /^#[\da-f]{6}$/i.test(source.borderColor || '') ? source.borderColor : DEFAULTS.borderColor,
			overlapStep: number(source.overlapStep, DEFAULTS.overlapStep, 0, 512),
			maxOverlap: number(source.maxOverlap, DEFAULTS.maxOverlap, 0, 100),
			direction: source.direction === 'left' ? 'left' : 'right',
			absenceMinutes: number(source.absenceMinutes, DEFAULTS.absenceMinutes, 0, 10080),
			enterMs: number(source.enterMs, DEFAULTS.enterMs, 0, 10000),
			exitMs: number(source.exitMs, DEFAULTS.exitMs, 0, 10000),
			slideMs: number(source.slideMs, DEFAULTS.slideMs, 0, 10000)
		};
	}

	// Return only the visible tail, retaining original indices for immutable stacking order.
	function computeLayout(membersOrCount, input, viewportWidth, viewportHeight) {
		const settings = normalizeSettings(input);
		const members = Array.isArray(membersOrCount) ? membersOrCount : null;
		const count = members ? members.length : Math.floor(number(membersOrCount, 0, 0, Number.MAX_SAFE_INTEGER));
		const width = Math.min(settings.width, number(viewportWidth, settings.width, 0, 16384));
		const size = Math.min(settings.size, width, number(viewportHeight, settings.size, 0, 16384));
		// A one-pixel minimum stride and a hard tile budget also bound 100% overlap.
		const overlap = Math.min(settings.overlapStep * Math.max(0, count - 1), size * settings.maxOverlap / 100, Math.max(0, size - 1));
		const stride = size - overlap;
		const capacity = settings.enabled && size > 0 ? Math.min(MAX_VISIBLE, Math.max(0, Math.floor((width - size + 1e-7) / stride) + 1)) : 0;
		const visibleCount = Math.min(count, capacity);
		const hiddenCount = count - visibleCount;
		const occupiedWidth = visibleCount ? Math.min(width, size + (visibleCount - 1) * stride) : 0;
		const visible = [];
		for (let slot = 0; slot < visibleCount; slot++) {
			const index = hiddenCount + slot;
			visible.push({
				id: members ? String(members[index].id) : String(index),
				member: members ? members[index] : undefined,
				index,
				z: index,
				x: (settings.direction === 'left' ? visibleCount - slot - 1 : slot) * stride,
				y: 0,
				size
			});
		}
		return { count, visibleCount, hiddenCount, capacity, width, size, overlap, stride, occupiedWidth, visible };
	}

	return Object.freeze({ DEFAULTS, MAX_VISIBLE, normalizeSettings, computeLayout });
}));

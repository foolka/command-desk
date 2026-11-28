const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { computeLayout, normalizeSettings, MAX_VISIBLE } = require('../overlay/layout.js');

// Verify geometry independently from direction, count and viewport size.
function assertBounds(layout) {
	assert.ok(Number.isFinite(layout.occupiedWidth));
	assert.ok(layout.occupiedWidth <= layout.width + 1e-6);
	assert.ok(layout.visible.length <= MAX_VISIBLE);
	for (const tile of layout.visible) {
		assert.ok(tile.x >= 0);
		assert.ok(tile.x + tile.size <= layout.width + 1e-6);
	}
}

test('UMD exports the same browser API without dependencies', () => {
	const browser = {};
	vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../overlay/layout.js'), 'utf8'), browser);
	assert.equal(typeof browser.LurkerLayout.computeLayout, 'function');
	assert.equal(browser.LurkerLayout.computeLayout(2, {}, 600).overlap, 3);
});

test('overlap is count-dependent pixels with a percentage cap', () => {
	assert.equal(computeLayout(1, {}, 600).overlap, 0);
	assert.equal(computeLayout(5, {}, 600).overlap, 12);
	const capped = computeLayout(10, {}, 600);
	assert.equal(capped.overlap, 25.6);
	assert.ok(Math.abs(capped.occupiedWidth - 569.6) < 1e-6);
	assert.equal(computeLayout(10000, {}, 600).capacity, 10);
	assert.equal(computeLayout(10000, { size: 100 }, 600).overlap, 32);
	assert.equal(computeLayout(10000, { overlapStep: 0 }, 600).overlap, 0);
});

test('exact capacity boundaries do not overflow by one tile', () => {
	assert.equal(computeLayout(100, { width: 1000, maxOverlap: 0 }, 240).capacity, 3);
	assert.equal(computeLayout(100, { width: 1000, maxOverlap: 0 }, 239.99).capacity, 2);
	assert.equal(computeLayout(100, { width: 600 }, 569.6).capacity, 10);
	assert.equal(computeLayout(100, { width: 600 }, 569.59).capacity, 9);
	assert.equal(computeLayout(100, { enabled: false }, 600).visibleCount, 0);
	assert.equal(computeLayout(0, {}, 600).occupiedWidth, 0);
});

test('10,000 members, resizes and extreme settings remain bounded', () => {
	for (const direction of ['left', 'right']) {
		for (const count of [0, 1, 2, 8, 10, 11, 30, 10000]) {
			for (const width of [0, 0.25, 16, 79, 80, 81, 320, 374, 375, 600, 1920, 16384]) {
				for (const maxOverlap of [0, 32, 100]) {
					const layout = computeLayout(count, { direction, maxOverlap, width: 16384 }, width, 1080);
					assertBounds(layout);
					assert.equal(layout.count, count);
					assert.equal(layout.hiddenCount + layout.visibleCount, count);
				}
			}
		}
	}
	assert.equal(computeLayout(3, {}, 400, 40).size, 40);
	assert.equal(computeLayout(3, {}, 400, 0).visibleCount, 0);
});

test('oldest hidden members restore below newer members without mutating the roster', () => {
	const members = Object.freeze(Array.from({ length: 30 }, (_, index) => Object.freeze({ id: `viewer-${index}`, joinedAt: index })));
	const crowded = computeLayout(members, {}, 600);
	assert.deepEqual(crowded.visible.map(tile => tile.id), members.slice(20).map(member => member.id));
	const remaining = members.filter(member => Number(member.joinedAt) < 22);
	const restored = computeLayout(remaining, {}, 600);
	assert.deepEqual(restored.visible.map(tile => tile.id), remaining.slice(12).map(member => member.id));
	assert.equal(restored.visible.at(-1).id, 'viewer-21');
	assert.equal(restored.visible[0].z, 12);
	assert.equal(members.length, 30);
	assert.equal(members[0].joinedAt, 0);
	const expanded = computeLayout(members, { width: 1920 }, 1920);
	assert.equal(expanded.visible[0].id, 'viewer-0');
	assert.equal(expanded.hiddenCount, 0);
});

test('direction reverses positions only; newest remains highest', () => {
	const right = computeLayout(100, {}, 600);
	const left = computeLayout(100, { direction: 'left' }, 600);
	assert.deepEqual(left.visible.map(tile => tile.z), right.visible.map(tile => tile.z));
	assert.deepEqual(left.visible.map(tile => tile.id), right.visible.map(tile => tile.id));
	assert.deepEqual(left.visible.map(tile => tile.x), right.visible.map(tile => tile.x).reverse());
	assert.equal(left.visible.at(-1).x, 0);
});

test('malformed settings produce finite geometry and safe colors', () => {
	const settings = normalizeSettings({ size: Infinity, width: NaN, radius: -2, borderWidth: 999, borderColor: 'url(bad)', enterMs: null });
	assert.equal(settings.size, 80);
	assert.equal(settings.radius, 0);
	assert.equal(settings.borderWidth, 40);
	assert.equal(settings.borderColor, '#78d6bd');
	assert.equal(settings.enterMs, 700);
	assertBounds(computeLayout(10000, settings, NaN));
});

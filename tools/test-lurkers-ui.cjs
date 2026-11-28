const {_electron: electron} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {Store} = require('../core/store.cjs');
const {sample} = require('../core/model.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'command-desk-lurkers-ui-'));
const output = path.join(root, 'test-output'); fs.mkdirSync(output, {recursive: true});
const db = new Store(profile);
const command = db.save(sample('target'));
db.saveDraft({...command, name: 'Unsaved original command'});
const identity = db.meta('id'); db.close();
let app, page;
const errors = [];

// Launch only a synthetic, signed-out profile, including packaged acceptance runs.
async function launch() {
	const packaged = process.env.COMMAND_DESK_PACKAGE;
	app = await electron.launch({...(packaged ? {executablePath: path.join(packaged, 'CommandDesk.exe')} : {}), args: [...(packaged ? [] : [root]), '--test-mode'], env: {...process.env, COMMAND_DESK_TEST_DATA: profile}});
	page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
	await page.locator('#command-list').waitFor();
	await page.setViewportSize({width: 1400, height: 1000});
	await page.locator('[data-view=lurkers]').click();
	await page.locator('#lurker-form').waitFor();
}

// Poll state through the same narrow bridge used by the actual UI.
async function state() {return (await page.evaluate(() => window.desk.state())).value;}

// Real clicks preserve input editing, iframe origin restrictions, and hover behavior.
async function action(name) {await page.locator(`[data-lurker-action=${name}]`).click();}

(async () => {
	try {
		await launch();
		let initial = await state();
		assert.equal(initial.lurkers.settings.enabled, false);
		assert.equal(initial.overlay.error, '');
		assert.equal(initial.overlay.obsClients, 0);
		assert.equal(initial.auth.user, null);
		assert.equal(initial.commands.length, 1);
		assert.deepEqual(initial.commands[0], command);
		const url = initial.overlay.url;
		const frame = page.frameLocator('.b-lurkers__frame');
		await frame.locator('canvas').waitFor();
		assert.equal(await frame.locator('canvas').evaluate(() => window.LurkerRenderer.getState().version), initial.overlay.version);
		await action('test');
		await frame.locator('canvas').evaluate(async canvas => {
			const end = Date.now() + 8000;
			while (Date.now() < end) {
				const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
				if (image.some((value, i) => i % 4 === 3 && value > 0)) return;
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			throw Error('Preview canvas is blank');
		});
		assert.equal((await state()).lurkers.members.length, 0);
		await page.locator('[data-lurker-field=command]').fill('!тихо');
		await page.locator('[data-lurker-field=width]').fill('320');
		await page.locator('[data-lurker-field=maxOverlap]').fill('25');
		await page.locator('[data-lurker-field=borderWidth]').fill('5');
		await page.locator('[data-lurker-field=radius]').fill('12');
		await page.locator('[data-lurker-field=borderColor]').fill('#ed72ae');
		await page.waitForTimeout(3200);
		assert.equal(await page.locator('[data-lurker-field=command]').inputValue(), '!тихо');
		assert.equal((await state()).lurkers.settings.command, '!lurk');
		await page.locator('#lurker-form button[type=submit]').click();
		await page.waitForFunction(async () => (await window.desk.state()).value.lurkers.settings.command === '!тихо');
		await action('toggle');
		assert.equal((await state()).lurkers.settings.enabled, true);
		assert.equal(await page.locator('[data-lurker-action=toggle]').getAttribute('aria-checked'), 'true');
		// A normal command cannot steal the enabled visual command's trigger.
		const conflict = await page.evaluate(command => window.desk.save({...command, trigger: '!тихо'}), command);
		assert.equal(conflict.ok, false); assert.equal(conflict.error, 'lurkerCommandConflict');
		for (let i = 0; i < 8; i++) await action('addTest');
		await page.waitForTimeout(1000);
		assert.match(await page.locator('[data-lurker-counts]').textContent(), /16/);
		assert.ok(await page.locator('[data-lurker-counts]').textContent().then(text => /Скрыто: (1[0-9]|[1-9])/.test(text)));
		await action('removeTest');
		assert.match(await page.locator('[data-lurker-counts]').textContent(), /15/);
		for (const theme of ['dark', 'light']) {
			if (await page.evaluate(() => state.settings.theme) !== theme) await page.locator('#theme').click();
			for (const width of [1400, 1060, 960]) {
				await page.setViewportSize({width, height: 1000});
				await page.screenshot({path: path.join(output, `lurkers-${theme}-${width}.png`)});
				assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
				assert.equal(await page.locator('.b-lurkers').evaluate(el => el.scrollWidth > el.clientWidth), false);
			}
		}
		for (const language of ['uk', 'en', 'ru']) {
			await page.locator('#language').selectOption(language);
			await page.waitForFunction(language => document.documentElement.lang === language, language);
			assert.equal(await page.locator('[data-lurker-field=command]').inputValue(), '!тихо');
			assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
		}
		await page.setViewportSize({width: 1400, height: 1000});
		await action('live');
		assert.equal((await state()).overlay.obsClients, 0);
		await page.screenshot({path: path.join(output, 'lurkers-live-empty.png')});
		await app.close(); app = null;
		const seeded = new Store(profile);
		seeded.setMeta('lurkerRoster', {channelId: '100', members: Array.from({length: 8}, (_, index) => ({id: String(200 + index), login: 'viewer_' + index, name: 'Test Viewer ' + index, avatarUrl: '', joinedAt: index}))});
		seeded.close();
		await launch();
		const restored = await state();
		assert.equal(restored.lurkers.settings.enabled, true);
		assert.equal(restored.lurkers.settings.command, '!тихо');
		assert.equal(restored.lurkers.settings.width, 320);
		assert.equal(restored.lurkers.members.length, 8);
		assert.equal(new URL(restored.overlay.url).pathname, new URL(url).pathname);
		assert.equal(restored.commands.length, 1); assert.deepEqual(restored.commands[0], command);
		assert.equal(restored.drafts[command.id].name, 'Unsaved original command');
		assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'profile-identity.json'), 'utf8')).id, identity);
		assert.equal(restored.connection, 'offline'); assert.equal(restored.auth.user, null);
		assert.equal(await page.locator('.b-lurkers__member').count(), 8);
		assert.equal(await page.locator('.b-lurkers__member-status').allTextContents().then(texts => texts.filter(text => text === 'Скрыто').length), 3);
		await page.locator('[data-lurker-action=remove][data-lurker-id="207"]').click();
		await page.waitForFunction(async () => (await window.desk.state()).value.lurkers.members.length === 7);
		await action('clear');
		await page.locator('.b-confirm-dialog button[value=cancel]').click();
		assert.equal((await state()).lurkers.members.length, 7);
		await action('clear');
		await page.locator('.b-confirm-dialog button[value=confirm]').click();
		await page.waitForFunction(async () => (await window.desk.state()).value.lurkers.members.length === 0);
		assert.equal((await state()).lurkers.settings.enabled, true);
		assert.deepEqual(errors, []);
		console.log('Lurkers UI verified: editable controls, isolated pixel preview, overflow, command conflicts, 3 languages, 2 themes, 3 widths, restart and preserved commands/drafts/identity. No Twitch sends or OBS changes.');
	} finally {
		if (app) await app.close();
		assert.ok(path.resolve(profile).startsWith(path.resolve(fs.realpathSync.native(os.tmpdir())) + path.sep + 'command-desk-lurkers-ui-'));
		fs.rmSync(profile, {recursive: true, force: true});
	}
})().catch(error => {console.error(error); process.exitCode = 1;});

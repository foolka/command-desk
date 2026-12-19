const {_electron:electron} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {Store} = require('../core/store.cjs');
const {sample} = require('../core/model.cjs');
const root = path.resolve(__dirname,'..');
const temp = fs.realpathSync.native(os.tmpdir());
const profile = fs.mkdtempSync(path.join(temp,'command-emotes-'));
const seed = new Store(profile);
const initial = seed.save(sample());
seed.close();
const out = path.join(root,'test-output');
fs.mkdirSync(out,{recursive:true});
let app, page;
const errors = [];

// Only open a synthetic profile without a Twitch account.
async function launch(){
	const packaged = process.env.COMMAND_DESK_PACKAGE;
	app = await electron.launch({
		...(packaged?{executablePath:path.join(packaged,'CommandDesk.exe')}:{}),
		args:[...(packaged?[]:[root]),'--test-mode'],
		env:{...process.env,COMMAND_DESK_TEST_DATA:profile}
	});
	page = await app.firstWindow();
	page.setDefaultTimeout(6000);
	page.on('pageerror', error=>errors.push(error.message));
	await page.route('https://static-cdn.jtvnw.net/**', route=>route.request().url().includes('/broken/')
		? route.abort() : route.fulfill({path:path.join(root,'assets/demo-avatar.png')}));
	await page.locator('[data-field=responses]').waitFor();
	await app.evaluate(({BrowserWindow})=>{
		const win = BrowserWindow.getAllWindows()[0];
		win.show();
		win.focus();
	});
}

// Mock the catalog and account in this renderer only; persisted state remains signed out.
async function mockCatalog(){
	await page.evaluate(()=>{
		const original = call;
		window.loads = 0;
		call = async (action,data)=>{
			if (action === 'globalEmotes') {
				window.loads++;
				if (window.loads === 1) return [];
				return [{name:'Kappa',id:'25'},{name:'bleedPurple',id:'emotesv2_a1'},{name:'NoImage',id:'broken'}];
			}
			const result = await original(action,data);
			if (action === 'state') result.auth.user = {login:'test_host'};
			return result;
		};
		state.auth.user = {login:'test_host'};
	});
}

// Click the visible trigger for the chosen field, not the last focused editor.
async function open(field){
	await field.locator('xpath=ancestor::div[@class="b-emote-field"]').locator('.js-emotes-open').click();
	await page.locator('.b-emotes[open]').waitFor();
}

(async()=>{
	try{
		await launch();
		const response = page.locator('[data-field=responses]');
		await response.fill('Привет');
		await response.press('End');
		await open(response);
		await page.locator('.b-emotes').screenshot({path:path.join(out,'emotes-emoji.png')});
		await page.locator('[data-emote="🔥"]').click();
		assert.equal(await response.inputValue(),'Привет🔥');
		await page.keyboard.type('!');
		assert.equal(await response.inputValue(),'Привет🔥!');
		await open(response);
		await page.locator('[data-emotes-mode=twitch]').click();
		assert.equal(await page.locator('.js-emotes-status').innerText(),await page.evaluate(()=>t('emoteOffline')));
		await page.keyboard.press('Escape');
		await page.locator('.b-emotes').waitFor({state:'detached'});
		assert.ok(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.isFocused()));
		await mockCatalog();
		await response.fill('Привет{user}\nДругой ответ');
		await response.evaluate(el=>el.setSelectionRange(6,6));
		await open(response);
		await page.locator('.js-emotes-status button').click();
		await page.locator('.b-emotes__tile--text').waitFor();
		assert.equal(await page.locator('.b-emotes__tile--text').innerText(),'NoImage');
		await page.locator('.js-emotes-search').fill('PURP');
		await page.locator('.js-emotes-search').press('Enter');
		assert.equal(await response.inputValue(),'Привет bleedPurple {user}\nДругой ответ');
		await page.keyboard.type('nice ');
		const expected = 'Привет bleedPurple nice {user}\nДругой ответ';
		assert.equal(await response.inputValue(),expected);
		await page.waitForFunction(async ({id,expected})=>(await window.desk.state()).value.drafts[id]?.responses===expected,{id:initial.id,expected});
		await page.locator('#command-form [type=submit]').click();
		await page.waitForFunction(()=>!dirty);
		await response.scrollIntoViewIfNeeded();
		await page.screenshot({path:path.join(out,'emotes-fields.png')});
		await page.locator('[data-view=autoAnnouncements]').click();
		await page.locator('[data-action=newTimer]').click();
		await page.locator('[data-action=newTimer]').click();
		const messages = page.locator('[data-timer] [data-field=text]');
		await messages.first().fill('Первый');
		await messages.last().fill('Второй текст!');
		await messages.last().evaluate(el=>el.setSelectionRange(7,12));
		await open(messages.last());
		await page.locator('[data-emote=Kappa] img').click();
		assert.equal(await messages.last().inputValue(),'Второй Kappa !');
		assert.equal(await messages.first().inputValue(),'Первый');
		await messages.first().fill('a'.repeat(499));
		await open(messages.first());
		await page.locator('[data-emote=Kappa]').click();
		assert.equal(await messages.first().inputValue(),'a'.repeat(499));
		assert.equal(await page.locator('#toast').innerText(),await page.evaluate(()=>t('emoteLimit')));
		await page.waitForFunction(async ()=>(await window.desk.state()).value.timerDraft.timers[1].text==='Второй Kappa !');
		await page.locator('[data-view=notes]').click();
		const note = page.locator('[data-snippet-field=content]');
		await note.fill('Note');
		await open(note);
		await page.locator('[data-emote=Kappa]').click();
		assert.equal(await note.inputValue(),'Note Kappa');
		assert.equal(await page.evaluate(()=>window.loads),2);
		await app.close();
		await launch();
		assert.equal(await page.locator('[data-field=responses]').inputValue(),expected);
		const saved = await page.evaluate(async ()=>(await window.desk.state()).value);
		assert.equal(saved.auth.user,null);
		assert.equal(saved.timerDraft.timers[1].text,'Второй Kappa !');
		assert.equal(saved.snippets.drafts.notes.content,'Note Kappa');
		assert.equal(saved.queue,0);
		assert.deepEqual(saved.history,[]);
		assert.deepEqual(errors,[]);
		console.log('Emotes: offline emoji, focus, retry, image fallback, case, search, selection, whitespace, drafts, timer isolation, length, cache and restart passed. No chat sends.');
	}finally{
		if(app)await app.close();
		assert.equal(path.dirname(fs.realpathSync.native(profile)),temp);
		assert.match(path.basename(profile),/^command-emotes-[a-zA-Z0-9]{6}$/);
		fs.rmSync(profile,{recursive:true,force:true});
	}
})().catch(error=>{console.error(error);process.exitCode=1;});

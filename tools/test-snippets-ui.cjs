const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Store}=require('../core/store.cjs'),{Engine}=require('../core/engine.cjs'),{sample}=require('../core/model.cjs');
const root=path.resolve(__dirname,'..'),profile=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'command-snippets-ui-')));
const out=path.join(root,'test-output');fs.mkdirSync(out,{recursive:true});
let app,page;const errors=[];
const seed=new Store(profile),command=seed.save(sample());seed.saveDraft({...command,name:'Existing draft'});const identity=seed.meta('id');seed.close();

// Test only a signed-out, isolated profile, also supported by the packaged executable.
async function launch(){
	const packaged=process.env.COMMAND_DESK_PACKAGE;
	app=await electron.launch({...(packaged?{executablePath:path.join(packaged,'CommandDesk.exe')}:{}),args:[...(packaged?[]:[root]),'--test-mode'],env:{...process.env,COMMAND_DESK_TEST_DATA:profile}});
	page=await app.firstWindow();page.on('pageerror',error=>errors.push(error.message));
	await page.locator('#command-list').waitFor();await page.setViewportSize({width:1400,height:900});
}
async function tab(kind){await page.locator(`[data-view=${kind}]`).click();await page.locator('#snippet-form').waitFor();}
async function state(){return (await page.evaluate(()=>window.desk.state())).value;}
async function save(){await page.locator('#snippet-form [type=submit]').click();await page.waitForFunction(()=>!snippetEditor(view).dirty);}
async function fill(title,content){await page.locator('[data-snippet-field=title]').fill(title);await page.locator('[data-snippet-field=content]').fill(content);}
async function confirm(){await page.locator('.b-confirm-dialog [value=confirm]').click();}

(async()=>{
	try{
		await launch();assert.equal(await page.locator('[data-field=name]').inputValue(),'Existing draft');
		await tab('notes');assert.match(await page.locator('[data-snippet-guide]').innerText(),/!заметка-добавить/);
		await fill('Расписание','Эфир завтра в 19:00');await save();
		const first=(await state()).snippets.items[0];
		await page.locator('[data-snippet-field=content]').fill('Несохранённый текст');
		await page.waitForFunction(async()=>(await window.desk.state()).value.snippets.drafts.notes?.content==='Несохранённый текст');
		await tab('pastes');await fill('Расписание','Отдельная паста');await save();
		await tab('notes');assert.equal(await page.locator('[data-snippet-field=content]').inputValue(),'Несохранённый текст');
		// A mocked incoming chat writes through the real engine, without any Twitch connection.
		const writer=new Store(profile);try{
			writer.saveSettings({...writer.settings(),antiSpam:false});const engine=new Engine({store:writer});
			engine.receive({id:'body',userId:'10',channelId:'10',login:'owner',text:'Текст из чата'});
			engine.receive({id:'add',userId:'10',channelId:'10',login:'owner',text:'!заметка-добавить [Из чата]'});
			writer.snippets.save({...first,content:'Изменено извне'});
		}finally{writer.close();}
		await page.waitForFunction(()=>document.querySelector('[data-snippet-list]')?.textContent.includes('Из чата'));
		assert.equal(await page.locator('[data-snippet-field=content]').inputValue(),'Несохранённый текст');
		assert.equal(await page.locator('[data-snippet-remote]').isVisible(),true);
		await page.locator('#snippet-form [type=submit]').click();await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('изменена'));
		await app.close();app=null;await launch();await tab('notes');
		assert.equal(await page.locator('[data-snippet-field=content]').inputValue(),'Несохранённый текст');
		await page.locator('[data-snippet-action=discard]').click();await confirm();
		await page.waitForFunction(()=>document.querySelector('[data-snippet-field=content]').value==='Изменено извне');
		await page.locator('[data-snippet-action=new]').click();await fill('Расписание','Не перезаписывать');
		await page.locator('#snippet-form [type=submit]').click();await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('занято'));
		await fill('Проверка <script>','<img src=x onerror=alert(1)> {user}');await save();assert.equal(await page.locator('.b-snippets img').count(),0);
		await page.locator('[data-snippet-search]').fill('Из чата');assert.equal(await page.locator('[data-snippet-select]').count(),1);
		await page.locator('[data-snippet-search]').fill('');
		await page.locator('.b-snippets__settings summary').click();
		await page.locator('[data-snippet-command=show]').fill('!n');
		await page.locator('[data-snippet-command=add]').fill('!n-add');
		await page.locator('[data-snippet-command=remove]').fill('!n-del');
		await page.locator('[data-snippet-trusted]').fill('@Friend, second_user');
		await page.locator('#snippet-settings-form [type=submit]').click();
		await page.waitForFunction(async()=>(await window.desk.state()).value.snippets.settings.notes.show==='!n');
		assert.match(await page.locator('[data-snippet-guide]').innerText(),/!n-add/);
		assert.deepEqual((await state()).snippets.settings.trusted,['friend','second_user']);
		await page.locator('[data-snippet-command=show]').fill(command.trigger);
		await page.locator('#snippet-settings-form [type=submit]').click();await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('занята'));
		await page.locator('[data-snippet-command=show]').fill('!n');
		for(const language of ['ru','uk','en']){
			await page.locator('#language').selectOption(language);await page.waitForFunction(l=>document.documentElement.lang===l,language);
			for(const width of [960,1100,1400]){
				await page.setViewportSize({width,height:900});
				assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
				assert.equal(await page.locator('[data-snippet-field=content]').inputValue(),'<img src=x onerror=alert(1)> {user}');
				await page.locator('.b-snippets__main').evaluate(el=>el.scrollTop=0);
				await page.screenshot({path:path.join(out,`snippets-${language}-${width}.png`)});
			}
		}
		await page.locator('#language').selectOption('ru');
		for(const theme of ['light','dark']){
			if(await page.evaluate(()=>document.documentElement.dataset.theme)!==theme)await page.locator('#theme').click();
			await page.screenshot({path:path.join(out,`snippets-${theme}.png`)});
		}
		await page.locator('[data-snippet-action=delete]').click();await page.locator('.b-confirm-dialog [value=cancel]').click();
		assert.equal((await state()).snippets.items.length,4);
		await page.locator('[data-snippet-action=delete]').click();await confirm();
		await page.waitForFunction(async()=>(await window.desk.state()).value.snippets.items.length===3);
		await tab('pastes');assert.equal(await page.locator('[data-snippet-field=content]').inputValue(),'Отдельная паста');
		await page.locator('[data-snippet-field=content]').fill('Ещё черновик');
		await page.waitForFunction(async()=>(await window.desk.state()).value.snippets.drafts.pastes?.content==='Ещё черновик');
		await app.close();app=null;await launch();await tab('pastes');
		assert.equal(await page.locator('[data-snippet-field=content]').inputValue(),'Ещё черновик');
		const final=await state();assert.equal(final.auth.user,null);assert.equal(final.connection,'offline');
		assert.equal(final.drafts[command.id].name,'Existing draft');assert.equal(final.snippets.settings.notes.show,'!n');
		assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'profile-identity.json'),'utf8')).id,identity);
		assert.deepEqual(errors,[]);
		console.log('Notes/pastes UI verified: CRUD, access settings, live mocked chat, independent drafts, stale edits, restart, guide, escaping, 3 languages and compact layout.');
	}finally{
		if(app)await app.close();assert.ok(path.basename(profile).startsWith('command-snippets-ui-'));fs.rmSync(profile,{recursive:true,force:true});
	}
})().catch(error=>{console.error(error);process.exitCode=1;});

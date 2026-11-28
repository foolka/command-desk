const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {Store}=require('../core/store.cjs'),{Engine}=require('../core/engine.cjs'),{Twitch}=require('../core/twitch.cjs');
const {sample}=require('../core/model.cjs'),{settings,title,content}=require('../core/snippets.cjs');

// Every fixture is signed out, isolated and cleaned up without touching production data.
function fixture(t){
	const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'command-snippets-')));
	const store=new Store(root);store.saveSettings({...store.settings(),antiSpam:false});
	const engine=new Engine({store});let id=0;
	const event=(text,extra={})=>({id:String(++id),text,userId:'10',login:'owner',name:'Owner',channel:'owner',channelId:'10',...extra});
	const run=(text,extra={})=>engine.receive(event(text,extra));
	const cleanup=[];
	t.after(()=>{for(const fn of cleanup)fn();store.close();assert.ok(path.basename(root).startsWith('command-snippets-'));fs.rmSync(root,{recursive:true,force:true});});
	return {root,store,engine,event,run,cleanup};
}

for(const [kind,command] of [['notes','!заметка'],['pastes','!паста']]){
	test(`${kind}: owner creates from own previous message, reads and deletes`,t=>{
		const f=fixture(t);f.run('Текст владельца');f.run('Чужой текст',{userId:'20',login:'viewer'});
		assert.match(f.run(`${command}-добавить [Моя запись]`).messages[0],/Сохранено/);
		assert.equal(f.store.snippets.list()[0].author,'owner');
		assert.deepEqual(f.run(`${command} моя ЗАПИСЬ \u034f`).messages,['Текст владельца']);
		assert.match(f.run(`${command}-удалить [Моя запись]`).messages[0],/Удалено/);
		assert.equal(f.store.snippets.list().length,0);
		assert.match(f.run(`${command} [Моя запись]`).messages[0],/не найдена/);
	});
	test(`${kind}: viewers and unlisted moderators cannot use any of the three commands`,t=>{
		const f=fixture(t);f.store.snippets.save({kind,title:'Секрет',content:'Только доверенным'});
		for(const badges of [{},{moderator:'1'},{broadcaster:'1'}])for(const suffix of ['','-добавить','-удалить']){
			const result=f.run(command+suffix+' [Секрет]',{userId:'20',login:'viewer',badges});
			assert.equal(result.reason,'roleBlocked');assert.deepEqual(result.messages,[]);
		}
		assert.equal(f.store.snippets.list().length,1);
	});
}

test('Trusted names are explicit, case insensitive and immediately revocable',t=>{
	const f=fixture(t);f.store.snippets.saveSettings({...settings(),trusted:'@Friend, Friend; second_user'});
	assert.deepEqual(f.store.snippets.settings().trusted,['friend','second_user']);
	const user={login:'FRIEND',userId:'20'};f.run('Текст друга',user);f.run('!заметка-добавить Друг',user);
	assert.deepEqual(f.run('!заметка Друг',user).messages,['Текст друга']);
	f.store.snippets.saveSettings({...settings(),trusted:[]});assert.equal(f.run('!заметка Друг',user).reason,'roleBlocked');
});

test('No overwrite from chat; names normalize case, Unicode and repeated spaces',t=>{
	const f=fixture(t);f.run('Оригинал');f.run('!заметка-добавить [Ёжик в тумане]');f.run('Замена');
	assert.match(f.run('!заметка-добавить [е\u0308жик   В тумане]').messages[0],/занято/);
	assert.deepEqual(f.run('!заметка ЁЖИК в тумане').messages,['Оригинал']);
	f.run('Отдельная паста');f.run('!паста-добавить [Ёжик в тумане]');assert.equal(f.store.snippets.list().length,2);
});

test('Previous means immediately preceding message by this author, never another command',t=>{
	const f=fixture(t);assert.match(f.run('!заметка-добавить Empty').messages[0],/Сначала/);
	f.run('Первый');f.run('Последний');f.run('!заметка-добавить Last');assert.equal(f.store.snippets.find('notes','Last').content,'Последний');
	for(const other of ['!unknown','!заметка Last','!паста Missing']){
		f.run('Не брать старое');f.run(other);assert.match(f.run('!заметка-добавить Empty').messages[0],/Сначала/);
	}
});

test('Reconnect, channel changes and consumed lurk commands do not reuse stale text',t=>{
	const f=fixture(t);f.run('Before reset');f.engine.reset();assert.match(f.run('!заметка-добавить Reset').messages[0],/Сначала/);
	f.run('Old channel');assert.match(f.run('!заметка-добавить New',{channelId:'99',userId:'99'}).messages[0],/Сначала/);
	f.run('Before lurk');f.engine.receive(f.event('!lurk'),undefined,true);assert.match(f.run('!заметка-добавить Lurk').messages[0],/Сначала/);
});

test('Foreign, echoed, excluded and duplicate messages cannot become the previous text',t=>{
	const f=fixture(t);f.run('Real');
	for(const extra of [{foreign:true},{echo:true},{login:'nightbot'}])f.run('Ignore',extra);
	f.run('!заметка-добавить Real');assert.equal(f.store.snippets.find('notes','Real').content,'Real');
	const event=f.event('!заметка-удалить Real');assert.match(f.engine.receive(event).messages[0],/Удалено/);assert.equal(f.engine.receive(event),null);
	f.store.saveSettings({...f.store.settings(),excluded:['owner']});assert.equal(f.run('!паста Test'),null);
});

test('Reply-prefixed commands and trailing service padding are supported',t=>{
	const f=fixture(t);f.run('Previous');
	const reply={messageId:'parent',login:'someone',threadLogin:'thread'};
	assert.match(f.run('@someone !заметка-добавить [Reply] \u034f',{reply}).messages[0],/Сохранено/);
	assert.deepEqual(f.run('@thread !заметка Reply',{reply}).messages,['Previous']);
});

test('Paused, quiet and repeated-command protection also cover notes and pastes',t=>{
	const f=fixture(t);f.store.snippets.save({kind:'notes',title:'N',content:'Text'});
	f.store.saveSettings({...f.store.settings(),paused:true});assert.equal(f.run('!заметка N').reason,'commandsPaused');
	f.store.saveSettings({...f.store.settings(),paused:false,quietMode:true,quietPerMinute:1});
	assert.equal(f.run('!заметка N').reason,'ready');assert.equal(f.run('!заметка N').reason,'quietCooldown');
	f.store.saveSettings({...f.store.settings(),quietMode:false,antiSpam:true});
	assert.equal(f.run('!заметка N').reason,'ready');assert.equal(f.run('!заметка N').reason,'ready');assert.match(f.run('!заметка N').reason,/^spam/);
});

test('Names, content and settings reject malformed values without silent truncation',t=>{
	fixture(t);
	for(const bad of ['', ' ', 'a'.repeat(81),'[name]','x\u034f',null,42])assert.throws(()=>title(bad),/snippetTitleInvalid/);
	for(const bad of ['', '\u200b', 'a'.repeat(501),'x\x00',null,42])assert.throws(()=>content(bad),/snippetContentInvalid/);
	assert.equal(Array.from(content('🙂'.repeat(500))).length,500);
	for(const trusted of [42,{},[null],['bad/name']])assert.throws(()=>settings({...settings(),trusted}),/snippetTrustedInvalid/);
	assert.throws(()=>settings(null),/snippetInvalid/);
	assert.throws(()=>settings({...settings(),notes:{show:'hello'}}),/invalidTrigger/);
});

test('All six triggers are editable and cannot collide with aliases or enabled lurkers',t=>{
	const f=fixture(t),config=settings();config.notes={show:'!n',add:'!n-add',remove:'!n-del'};f.store.snippets.saveSettings(config);
	f.run('New');f.run('!n-add N');assert.deepEqual(f.run('!n N').messages,['New']);assert.equal(f.run('!заметка N'),null);
	assert.throws(()=>f.store.snippets.saveSettings({...config,pastes:{...config.pastes,show:'!n'}}),/snippetCommandConflict/);
	assert.throws(()=>f.store.save({...sample(),trigger:'!n'}),/snippetCommandConflict/);
	f.store.save({...sample(),trigger:'!custom',aliases:['!alias']});
	assert.throws(()=>f.store.snippets.saveSettings({...config,notes:{...config.notes,show:'!alias'}}),/snippetCommandConflict/);
	f.store.setMeta('lurkerSettings',{enabled:true,command:'!lurk'});
	assert.throws(()=>f.store.snippets.saveSettings({...config,notes:{...config.notes,show:'!lurk'}}),/snippetCommandConflict/);
});

test('Existing ordinary commands retain priority and can still be edited',t=>{
	const f=fixture(t),old={...sample(),trigger:'!заметка',enabled:true};
	f.store.db.prepare('INSERT INTO commands VALUES(?,?)').run(old.id,JSON.stringify(old));
	assert.doesNotThrow(()=>f.store.save({...old,name:'Existing command'}));
	assert.notEqual(f.run('!заметка Missing').reason,'roleBlocked');
});

test('App editing uses revisions; deleted records cannot be resurrected by stale drafts',t=>{
	const f=fixture(t),first=f.store.snippets.save({kind:'notes',title:'A',content:'One'});
	const changed=f.store.snippets.save({...first,title:'B',content:'Two'});assert.equal(changed.revision,2);
	assert.throws(()=>f.store.snippets.save({...first,content:'Stale'}),/snippetChanged/);
	assert.throws(()=>f.store.snippets.remove(first),/snippetChanged/);
	f.store.snippets.remove(changed);assert.throws(()=>f.store.snippets.save(changed),/snippetChanged/);
});

test('Restart preserves old data, notes, independent drafts, identity and complete backups',t=>{
	const f=fixture(t),command=f.store.save(sample());f.store.saveDraft({...command,name:'Old draft'});
	f.store.setMeta('lurkerRoster',[{login:'friend'}]);f.store.setMeta('authTest','unchanged');
	f.store.snippets.save({kind:'notes',title:'N',content:'Content'});f.store.snippets.save({kind:'pastes',title:'P',content:'Other'});
	f.store.snippets.draft({kind:'notes',value:{title:'Incomplete',content:''}});
	f.store.snippets.draft({kind:'pastes',value:{title:'Other draft',content:'x'}});
	const before=f.store.snippets.snapshot(),id=f.store.meta('id');f.store.backup();
	const backup=path.join(f.root,'backups',fs.readdirSync(path.join(f.root,'backups')).sort().at(-1));
	assert.deepEqual(JSON.parse(fs.readFileSync(backup,'utf8')).snippets,before);
	const second=new Store(f.root);try{
		assert.deepEqual(second.snippets.snapshot(),before);assert.equal(second.meta('id'),id);
		assert.equal(second.drafts()[command.id].name,'Old draft');assert.equal(second.meta('authTest'),'unchanged');
		assert.deepEqual(second.meta('lurkerRoster'),[{login:'friend'}]);
		second.snippets.draft({kind:'notes',value:null});assert.ok(second.snippets.snapshot().drafts.pastes);
	}finally{second.close();}
});

test('Chat outputs literal text, flattening lines without interpreting templates',t=>{
	const f=fixture(t);f.store.snippets.save({kind:'notes',title:'Text',content:'{user}\n<script>\tText'});
	assert.deepEqual(f.run('!заметка Text').messages,['{user} <script> Text']);
});

test('Queue rejection cannot create or delete records, and ten trusted authors stay isolated',t=>{
	const f=fixture(t),auth=new EventEmitter();auth.saved={user:{id:'10',login:'owner'}};
	const twitch=new Twitch({auth,store:f.store,test:true});f.cleanup.push(()=>twitch.dispose());
	twitch.receive(f.event('Offline'));twitch.receive(f.event('!заметка-добавить Offline'));assert.equal(f.store.snippets.list().length,0);
	twitch.status='ready';twitch.queue=Array.from({length:120},()=>({message:'full'}));
	twitch.receive(f.event('Full'));twitch.receive(f.event('!заметка-добавить Full'));assert.equal(f.store.snippets.list().length,0);
	twitch.queue=[];f.store.snippets.saveSettings({...settings(),trusted:Array.from({length:10},(_,i)=>'friend'+i)});
	for(let i=0;i<10;i++)twitch.receive(f.event('Text '+i,{login:'friend'+i,userId:'user'+i}));
	for(let i=0;i<10;i++)twitch.receive(f.event('!заметка-добавить Name'+i,{login:'friend'+i,userId:'user'+i}));
	assert.equal(twitch.queue.length,10);assert.equal(f.store.snippets.list().length,10);
	for(let i=0;i<10;i++)assert.equal(f.store.snippets.find('notes','Name'+i).content,'Text '+i);
	twitch.queue=Array.from({length:120},()=>({message:'full'}));twitch.receive(f.event('!заметка-удалить Name0'));assert.ok(f.store.snippets.find('notes','Name0'));
});

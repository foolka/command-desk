const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Lurkers,DEFAULTS,normalizeSettings,avatarUrl}=require('../core/lurkers.cjs');
const {Store}=require('../core/store.cjs');
const {sample}=require('../core/model.cjs');

// In-memory fixtures have no credentials, transport, or application profile.
function fixture(t,options={}){
	let time=100000,serial=0;const meta=new Map(),seen=new Set(),writes=[],changes=[];
	const global={paused:false,excluded:[]},commands=[];
	const store={meta:(key,fallback)=>meta.has(key)?structuredClone(meta.get(key)):fallback,
		setMeta:(key,value)=>{meta.set(key,structuredClone(value));writes.push(key);},settings:()=>global,commands:()=>commands,
		claim:id=>{if(seen.has(id))return false;seen.add(id);return true;}};
	const lurkers=new Lurkers({store,now:()=>time,onChange:state=>changes.push(state),...options});
	t.after(()=>lurkers.dispose());lurkers.setChannel('10');
	return {lurkers,store,meta,seen,writes,changes,global,commands,advance:ms=>{time+=ms;},
		event:(userId='1',text='!lurk',extra={})=>({id:'message-'+(++serial),userId,login:'user'+userId,name:'User'+userId,text,channelId:'10',...extra}),
		enable:()=>lurkers.saveSettings({enabled:true})};
}

// Flush promise callbacks without advancing fake presence time.
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const url=id=>'https://static-cdn.jtvnw.net/jtv_user_pictures/'+id+'-profile_image-300x300.png';
const ids=lurkers=>lurkers.snapshot().members.map(member=>member.id);

test('Defaults are disabled; settings clamp every range and preserve percentage overlap',t=>{
	const f=fixture(t);assert.deepEqual(f.lurkers.settings(),DEFAULTS);
	assert.equal(f.lurkers.receive(f.event()),false);assert.deepEqual(ids(f.lurkers),[]);
	const actual=f.lurkers.saveSettings({enabled:true,command:'  !LuRk  ',size:300,width:2,radius:200,borderWidth:20,
		borderColor:'#ABCDEF',overlapStep:99,maxOverlap:99,direction:'left',absenceMinutes:100,enterMs:9999,exitMs:9999,slideMs:9999});
	assert.deepEqual(actual,{enabled:true,command:'!lurk',size:192,width:192,radius:96,borderWidth:12,borderColor:'#abcdef',
		overlapStep:24,maxOverlap:75,direction:'left',absenceMinutes:60,enterMs:1600,exitMs:800,slideMs:1200});
	const min=f.lurkers.saveSettings({size:-1,width:-1,radius:-1,borderWidth:-1,overlapStep:-1,maxOverlap:-1,absenceMinutes:0,enterMs:0,exitMs:0,slideMs:0});
	for(const [key,value]of Object.entries({size:32,width:96,radius:0,borderWidth:0,overlapStep:0,maxOverlap:0,absenceMinutes:1,enterMs:200,exitMs:120,slideMs:100}))assert.equal(min[key],value,key);
	assert.equal(f.lurkers.saveSettings({maxOverlap:'32',size:80}).maxOverlap,32);
});

test('Malformed settings and stored data cannot leak invalid values into snapshots',t=>{
	for(const value of [null,[],false,'bad'])assert.deepEqual(normalizeSettings(value),DEFAULTS);
	const numeric=['size','width','radius','borderWidth','overlapStep','maxOverlap','absenceMinutes','enterMs','exitMs','slideMs'];
	for(const value of [Infinity,-Infinity,NaN,null,{},[],true,'','NaN','Infinity']){
		const normalized=normalizeSettings(Object.fromEntries(numeric.map(key=>[key,value])));
		for(const key of numeric)assert.equal(normalized[key],DEFAULTS[key],key);
	}
	assert.equal(normalizeSettings({enabled:'true'}).enabled,false);
	assert.equal(normalizeSettings({command:'!lurk args',borderColor:'red',direction:'up'}).command,'!lurk');
	const f=fixture(t);f.store.setMeta('lurkerSettings',{enabled:true,size:null});
	f.store.setMeta('lurkerRoster',{channelId:'10',members:[null,{id:'1',login:'user1',name:'User1',avatarUrl:'http://bad',joinedAt:0},
		{id:'1',login:'user1',joinedAt:5},{id:'2',login:'bad login',joinedAt:2},{id:'3',login:'user3',joinedAt:'NaN'}]});
	const restored=new Lurkers({store:f.store});t.after(()=>restored.dispose());
	assert.deepEqual(ids(restored),['1']);assert.equal(restored.snapshot().members[0].avatarUrl,'');
	const snapshot=restored.snapshot();snapshot.members[0].name='mutated';snapshot.settings.size=999;
	assert.equal(restored.snapshot().members[0].name,'User1');assert.equal(restored.settings().size,80);
});

test('Only the exact normalized first token opts in; args are accepted',t=>{
	const f=fixture(t);f.enable();
	for(const text of ['!lurker','!lurk!','prefix !lurk','!lurk-extra','hello'])assert.equal(f.lurkers.receive(f.event('1',text)),false);
	assert.equal(f.lurkers.receive(f.event('1',' \t!LuRk optional arguments \n')),true);
	assert.deepEqual(ids(f.lurkers),['1']);
	f.lurkers.saveSettings({command:' !AFK '});
	assert.equal(f.lurkers.receive(f.event('1','!lurk')),false);assert.deepEqual(ids(f.lurkers),[]);
	assert.equal(f.lurkers.receive(f.event('1','!afk')),true);
});

test('Repeated opt-in does not reorder, renew, write, notify or refetch',async t=>{
	let calls=0;const f=fixture(t,{fetchAvatar:async id=>{calls++;return url(id);}});f.enable();
	f.lurkers.receive(f.event('1'));f.advance(5);f.lurkers.receive(f.event('2'));await flush();
	const before=f.lurkers.snapshot(),writes=f.writes.length,changes=f.changes.length;
	f.lurkers.presence([]);f.advance(30000);
	assert.equal(f.lurkers.receive(f.event('1','!LURK later')),true);
	assert.deepEqual(f.lurkers.snapshot(),before);assert.equal(f.writes.length,writes);assert.equal(f.changes.length,changes);assert.equal(calls,2);
	for(let i=1;i<=10;i++){if(i>1)f.advance(30000);f.lurkers.presence([]);}
	assert.deepEqual(ids(f.lurkers),[]);
});

test('Duplicate EventSub IDs are independent of engine claims and durable across recreation',t=>{
	const f=fixture(t);f.enable();const join=f.event();
	assert.equal(f.store.claim(join.id),true);assert.equal(f.lurkers.receive(join),true);
	const leave=f.event('1','hello');f.lurkers.receive(leave);f.lurkers.receive(join);assert.deepEqual(ids(f.lurkers),[]);
	f.lurkers.receive(f.event());f.lurkers.receive(leave);assert.deepEqual(ids(f.lurkers),['1']);
	const restored=new Lurkers({store:f.store});t.after(()=>restored.dispose());
	restored.receive(leave);assert.deepEqual(ids(restored),['1']);
	const ordinary=f.event('1','!other');restored.receive(ordinary);assert.equal(f.store.claim(ordinary.id),true);
});

test('Pause blocks new joins but other messages remove even excluded or blocked users',t=>{
	const f=fixture(t);f.enable();f.lurkers.receive(f.event());f.global.paused=true;
	assert.equal(f.lurkers.receive(f.event('2')),true);assert.deepEqual(ids(f.lurkers),['1']);
	f.global.excluded=['user1'];assert.equal(f.lurkers.receive(f.event('1','!other',{blocked:true})),false);assert.deepEqual(ids(f.lurkers),[]);
	f.global.paused=false;f.lurkers.receive(f.event());assert.deepEqual(ids(f.lurkers),[]);
});

test('Foreign, shared, bot, malformed and echoed messages do not join or remove',t=>{
	const f=fixture(t);f.enable();f.lurkers.receive(f.event());
	for(const extra of [{foreign:true},{sourceBroadcasterId:'20'},{channelId:'20'},{echo:true},{bot:true},{isBot:true},{login:'nightbot'},{userId:''},{id:''},{text:null}]){
		assert.equal(f.lurkers.receive(f.event('1','hello',extra)),false);
		assert.equal(f.lurkers.receive(f.event('2','!lurk',extra)),false);
	}
	assert.deepEqual(ids(f.lurkers),['1']);
	assert.equal(f.lurkers.receive(f.event('10','!lurk',{login:'host'})),true);
	f.lurkers.receive(f.event('10','manual chat',{login:'host'}));assert.deepEqual(ids(f.lurkers),['1']);
});

test('Disable clears persisted roster and does not replay commands seen while disabled',t=>{
	const f=fixture(t);f.enable();f.lurkers.receive(f.event());f.lurkers.saveSettings({enabled:false});
	assert.deepEqual(ids(f.lurkers),[]);assert.deepEqual(f.store.meta('lurkerRoster').members,[]);
	const disabled=f.event('2');assert.equal(f.lurkers.receive(disabled),false);
	f.enable();f.lurkers.receive(disabled);assert.deepEqual(ids(f.lurkers),[]);
});

test('Enabled trigger and alias collisions reject atomically; disabled commands are retained',t=>{
	const f=fixture(t);f.commands.push({id:'old',trigger:'!LURK',aliases:[],enabled:true});
	assert.throws(()=>f.enable(),/lurkerCommandConflict/);assert.equal(f.lurkers.settings().enabled,false);
	f.commands[0].enabled=false;f.enable();f.lurkers.receive(f.event());
	f.commands.push({id:'other',trigger:'!other',aliases:['!AFK'],enabled:true});const before=f.lurkers.snapshot();
	assert.throws(()=>f.lurkers.saveSettings({command:' !afk '}),/lurkerCommandConflict/);
	assert.deepEqual(f.lurkers.snapshot(),before);assert.equal(f.commands[0].trigger,'!LURK');
	f.lurkers.saveSettings({enabled:false,command:'!afk'});assert.equal(f.lurkers.settings().command,'!afk');
});

test('Explicit invalid commands reject without backup or mutation; storage recovery still defaults',t=>{
	const f=fixture(t);f.enable();f.lurkers.receive(f.event());let backups=0;f.store.backup=()=>{backups++;};
	const before=f.lurkers.snapshot(),writes=f.writes.length;
	for(const command of [null,undefined,12,{},[],true,'','!','lurk','!lurk args','!a'.repeat(50)]){
		assert.throws(()=>f.lurkers.saveSettings({command}),/invalidTrigger/);
		assert.deepEqual(f.lurkers.snapshot(),before);assert.equal(f.writes.length,writes);
	}
	assert.equal(backups,0);assert.equal(normalizeSettings({command:'broken'}).command,'!lurk');
	f.lurkers.saveSettings({width:700});assert.equal(backups,1);assert.equal(f.lurkers.settings().command,'!lurk');
});

test('Only explicit saves and nonempty clears back up; chat, presence and avatars do not',async t=>{
	const f=fixture(t,{fetchAvatar:async id=>url(id)});let backups=0;f.store.backup=()=>{backups++;};
	f.enable();assert.equal(backups,1);f.lurkers.receive(f.event());await flush();f.lurkers.presence([]);
	f.lurkers.receive(f.event('1','hello'));assert.equal(backups,1);
	f.lurkers.clear();assert.equal(backups,1);f.lurkers.receive(f.event());f.lurkers.clear();assert.equal(backups,2);
	f.lurkers.saveSettings({enabled:false});assert.equal(backups,3);
});

test('Restore and new joins are capped at ten thousand members without disturbing order',t=>{
	const f=fixture(t);f.store.setMeta('lurkerSettings',{enabled:true});
	f.store.setMeta('lurkerRoster',{channelId:'10',members:Array.from({length:10001},(_,i)=>({id:String(i),login:'user'+i,name:'User'+i,avatarUrl:'',joinedAt:i}))});
	const restored=new Lurkers({store:f.store});t.after(()=>restored.dispose());
	assert.equal(ids(restored).length,10000);assert.equal(ids(restored).at(-1),'9999');
	assert.equal(restored.receive(f.event('10002')),true);assert.equal(ids(restored).length,10000);
	restored.remove('5');restored.receive(f.event('10002'));assert.equal(ids(restored).at(-1),'10002');
});

test('Out-of-order avatar completion cannot change synchronous join order',async t=>{
	const requests=new Map();let active=0,peak=0;
	const f=fixture(t,{fetchAvatar:id=>{active++;peak=Math.max(peak,active);return new Promise(resolve=>requests.set(id,value=>{active--;resolve(value);}));}});f.enable();
	for(let id=1;id<=10;id++)f.lurkers.receive(f.event(String(id)));
	const order=Array.from({length:10},(_,i)=>String(i+1));assert.deepEqual(ids(f.lurkers),order);await flush();assert.equal(requests.size,4);
	for(const id of ['4','3','2','1','8','7','6','5','10','9']){assert.ok(requests.has(id),id);requests.get(id)(url(id));await flush();}
	assert.equal(peak,4);assert.deepEqual(ids(f.lurkers),order);
	for(const member of f.lurkers.snapshot().members)assert.equal(member.avatarUrl,url(member.id));
});

test('Removal, disable, channel change and disposal cannot resurrect an in-flight avatar',async t=>{
	for(const action of ['remove','clear','disable','channel','dispose']){
		let resolve;const f=fixture(t,{fetchAvatar:()=>new Promise(done=>{resolve=done;})});f.enable();f.lurkers.receive(f.event());await flush();
		if(action==='remove')f.lurkers.remove('1');
		if(action==='clear')f.lurkers.clear();
		if(action==='disable')f.lurkers.saveSettings({enabled:false});
		if(action==='channel')f.lurkers.setChannel('20');
		if(action==='dispose'){f.lurkers.remove('1');f.lurkers.dispose();}
		const writes=f.writes.length;resolve(url('1'));await flush();
		assert.deepEqual(ids(f.lurkers),[],action);assert.equal(f.writes.length,writes,action);
	}
});

test('Rapid remove and rejoin shares a pending avatar without restoring the old membership',async t=>{
	let resolve,calls=0;const f=fixture(t,{fetchAvatar:()=>{calls++;return new Promise(done=>{resolve=done;});}});f.enable();
	f.lurkers.receive(f.event());await flush();f.lurkers.remove('1');f.advance(10);f.lurkers.receive(f.event());
	const joinedAt=f.lurkers.snapshot().members[0].joinedAt;resolve(url('1'));await flush();
	assert.equal(calls,1);assert.equal(f.lurkers.snapshot().members[0].joinedAt,joinedAt);
	f.lurkers.remove('1');f.lurkers.receive(f.event());await flush();assert.equal(calls,1);
});

test('Avatar URLs reject external, credentialed and non-HTTPS sources',async t=>{
	for(const value of ['http://static-cdn.jtvnw.net/a','https://jtvnw.net.evil.test/a','https://evil.test/jtvnw.net',
		'https://user:pass@static-cdn.jtvnw.net/a','https://static-cdn.jtvnw.net:8080/a','data:image/png;base64,x','//static-cdn.jtvnw.net/a',null,{}])assert.equal(avatarUrl(value),'');
	assert.equal(avatarUrl(url('1')),url('1'));
	let calls=0;const f=fixture(t,{fetchAvatar:async()=>{calls++;throw Error('offline');}});f.enable();f.lurkers.receive(f.event());await flush();
	assert.equal(f.lurkers.snapshot().members[0].avatarUrl,'');
	f.lurkers.remove('1');f.lurkers.receive(f.event());await flush();assert.equal(calls,1);
	f.advance(60000);f.lurkers.presence([{id:'1'}]);await flush();assert.equal(calls,2);
});

test('Avatar lookups rate-limit even fast failures and cancel queued work on disable',async t=>{
	t.mock.timers.enable({apis:['setTimeout']});let calls=0;
	const f=fixture(t,{fetchAvatar:async()=>{calls++;return '';}});f.enable();
	for(let i=1;i<=75;i++)f.lurkers.receive(f.event(String(i)));
	await flush();assert.equal(calls,60);assert.equal(ids(f.lurkers).length,75);
	f.advance(60000);t.mock.timers.tick(60000);await flush();assert.equal(calls,75);
	for(let i=76;i<=150;i++)f.lurkers.receive(f.event(String(i)));
	await flush();assert.equal(calls,120);f.lurkers.saveSettings({enabled:false});
	f.advance(60000);t.mock.timers.tick(60000);await flush();assert.equal(calls,120);
});

test('Hung avatars time out in twelve seconds, release slots, and ignore late completions',async t=>{
	t.mock.timers.enable({apis:['setTimeout']});const pending=new Map();
	const f=fixture(t,{fetchAvatar:id=>new Promise(resolve=>pending.set(id,resolve))});f.enable();
	for(let i=1;i<=5;i++)f.lurkers.receive(f.event(String(i)));await flush();assert.equal(pending.size,4);
	f.advance(12000);t.mock.timers.tick(12000);await flush();assert.equal(pending.size,5);
	pending.get('5')(url('5'));await flush();assert.equal(f.lurkers.snapshot().members[4].avatarUrl,url('5'));
	const writes=f.writes.length;for(let i=1;i<=4;i++)pending.get(String(i))(url(String(i)));await flush();
	assert.equal(f.writes.length,writes);assert.equal(f.lurkers.snapshot().members[0].avatarUrl,'');assert.deepEqual(ids(f.lurkers),['1','2','3','4','5']);
});

test('Five minutes of continuously confirmed absence removes only absent members',t=>{
	const f=fixture(t);f.enable();f.lurkers.receive(f.event('1'));f.lurkers.receive(f.event('2'));
	f.lurkers.presence([{id:'2'}]);
	for(let i=1;i<10;i++){f.advance(30000);f.lurkers.presence([{id:'2'}]);assert.deepEqual(ids(f.lurkers),['1','2']);}
	f.advance(30000);f.lurkers.presence([{id:'2'}]);assert.deepEqual(ids(f.lurkers),['2']);
});

test('Network errors, disconnects, stale gaps and malformed snapshots reset absence evidence',t=>{
	for(const action of ['error','disconnect','gap','malformed','clock']){
		const f=fixture(t);f.enable();f.lurkers.receive(f.event());f.lurkers.presence([]);
		for(let i=0;i<9;i++){f.advance(30000);f.lurkers.presence([]);}
		if(action==='error')f.lurkers.presenceUnavailable();
		if(action==='disconnect')f.lurkers.disconnected();
		if(action==='gap')f.advance(90000);
		if(action==='malformed')f.lurkers.presence([{}]);
		if(action==='clock')f.advance(-60000);
		f.lurkers.presence([]);f.advance(30000);f.lurkers.presence([]);assert.deepEqual(ids(f.lurkers),['1'],action);
	}
});

test('Presence reappearance resets absence and same-channel reconnect preserves order',t=>{
	const f=fixture(t);f.enable();f.lurkers.receive(f.event());f.lurkers.presence([]);
	for(let i=0;i<9;i++){f.advance(30000);f.lurkers.presence([]);}
	f.lurkers.presence([{id:'1'}]);f.advance(30000);f.lurkers.presence([]);assert.deepEqual(ids(f.lurkers),['1']);
	const before=f.lurkers.snapshot();f.lurkers.disconnected();assert.equal(f.lurkers.setChannel('10'),false);assert.equal(f.lurkers.setChannel(null),false);
	assert.deepEqual(f.lurkers.snapshot(),before);assert.equal(f.lurkers.setChannel('20'),true);assert.deepEqual(ids(f.lurkers),[]);
	assert.equal(f.store.meta('lurkerRoster').channelId,'20');assert.equal(f.lurkers.receive(f.event()),false);
});

test('SQLite restart preserves roster and legacy command/draft identity without offline aging',t=>{
	const temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,'command-lurkers-'));
	let now=100000,store=new Store(root,()=>now),lurkers;
	t.after(()=>{lurkers?.dispose();store.close();assert.equal(path.dirname(root),temp);assert.ok(path.basename(root).startsWith('command-lurkers-'));fs.rmSync(root,{recursive:true,force:true});});
	const command=store.save({...sample('choice','en'),trigger:'!lurk',enabled:false});store.saveDraft({...command,trigger:'!',responses:[]});
	const identity=store.meta('id'),drafts=store.drafts(),commands=store.commands();
	lurkers=new Lurkers({store,now:()=>now});lurkers.setChannel('10');lurkers.saveSettings({enabled:true});
	const join={id:'join',userId:'1',login:'viewer',name:'Viewer',text:'!lurk',channelId:'10'};
	lurkers.receive(join);lurkers.presence([]);
	for(let i=0;i<9;i++){now+=30000;lurkers.presence([]);}
	const before=lurkers.snapshot();lurkers.dispose();store.close();now+=7*86400000;
	store=new Store(root,()=>now);lurkers=new Lurkers({store,now:()=>now});lurkers.setChannel('10');
	assert.deepEqual(lurkers.snapshot(),before);lurkers.presence([]);now+=30000;lurkers.presence([]);assert.deepEqual(ids(lurkers),['1']);
	assert.equal(store.meta('id'),identity);assert.deepEqual(store.commands(),commands);assert.deepEqual(store.drafts(),drafts);
	lurkers.receive({...join,id:'leave',text:'hello'});assert.deepEqual(ids(lurkers),[]);
});

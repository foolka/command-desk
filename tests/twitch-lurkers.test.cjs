const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Twitch}=require('../core/twitch.cjs');
const {Lurkers}=require('../core/lurkers.cjs');
const {sample}=require('../core/model.cjs');
const {CHATTERS_SCOPE}=require('../core/twitch-auth.cjs');

// Mock every transport; use the same closure injection as the desktop entry point.
function fixture(t){
	let time=100000,serial=0,twitch;
	const auth=new EventEmitter();auth.saved={user:{id:'10',login:'host'},token:{scope:[CHATTERS_SCOPE]}};
	auth.validate=async()=>{};auth.getProvider=async()=>({});
	const meta=new Map(),seen=new Set(),logs=[],sent=[],lookups=[];
	const global={paused:false,excluded:[],antiSpam:false,quietMode:false};
	const command={...sample('choice','en'),trigger:'!hello',globalCooldown:0,userCooldown:0,responses:['Hello {user}']};
	const commands=[command];
	const store={meta:(key,fallback)=>meta.has(key)?structuredClone(meta.get(key)):fallback,setMeta:(key,value)=>meta.set(key,structuredClone(value)),
		settings:()=>global,commands:()=>commands,claim:id=>{if(seen.has(id))return false;seen.add(id);return true;},log:(code,data)=>logs.push({code,...data})};
	const lurkers=new Lurkers({store,now:()=>time,fetchAvatar:id=>twitch.fetchAvatar(id)});
	twitch=new Twitch({auth,store,lurkers,test:true,now:()=>time});
	twitch.api={asUser:(id,run)=>{assert.equal(id,auth.saved.user.id);return run(twitch.api);},users:{getUserById:async id=>{lookups.push(id);return {profilePictureUrl:url(id)};}},
		chat:{getChatters:async()=>({data:[]}),sendChatMessage:async(channel,message)=>{sent.push({channel,message});return {id:'sent-'+sent.length};}}};
	twitch.status='ready';t.after(()=>{twitch.dispose();lurkers.dispose();});
	return {auth,store,lurkers,twitch,command,commands,global,meta,seen,logs,sent,lookups,
		advance:ms=>{time+=ms;},event:(userId='1',text='!lurk',more={})=>({id:'event-'+(++serial),userId,login:'viewer'+userId,name:'Viewer'+userId,text,channelId:'10',channel:'host',badges:{},...more})};
}

const url=id=>'https://static-cdn.jtvnw.net/jtv_user_pictures/'+id+'.png';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const ids=lurkers=>lurkers.snapshot().members.map(member=>member.id);
const chatter=id=>({userId:id,userName:'viewer'+id,userDisplayName:'Viewer'+id});

test('Injected prehook consumes lurk silently without command engine or announcement side effects',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});
	f.commands.push({...f.command,id:'disabled-legacy',trigger:'!lurk',enabled:false});
	for(let i=0;i<12;i++)f.twitch.receive(f.event());await flush();
	assert.deepEqual(ids(f.lurkers),['1']);assert.equal(f.lookups.length,1);assert.deepEqual(f.sent,[]);
	assert.deepEqual(f.logs,[]);assert.equal(f.twitch.announcements.messages,0);assert.equal(f.twitch.engine.cooldowns.size,0);
});

test('Other commands remove first and still execute with their original raw deduplication claim',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event());
	const other=f.event('1','!hello');f.twitch.receive(other);await flush();
	assert.deepEqual(ids(f.lurkers),[]);assert.equal(f.sent.length,1);assert.ok(f.seen.has(other.id));
	f.twitch.receive(f.event());f.twitch.receive(other);await flush();assert.deepEqual(ids(f.lurkers),['1']);assert.equal(f.sent.length,1);
});

test('Feature disabled preserves an old enabled !lurk command and alias behavior',async t=>{
	const f=fixture(t);f.command.aliases=['!lurk'];const before=structuredClone(f.command);
	f.twitch.receive(f.event());await flush();assert.equal(f.sent.length,1);assert.deepEqual(f.command,before);
	assert.deepEqual(ids(f.lurkers),[]);assert.throws(()=>f.lurkers.saveSettings({enabled:true}),/lurkerCommandConflict/);
});

test('Role, disabled command, cooldown, spam, quiet and master pause cannot suppress removals',async t=>{
	for(const reason of ['role','disabled','cooldown','spam','quiet','paused']){
		const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event());
		if(reason==='role')f.command.role='mods';
		if(reason==='disabled')f.command.enabled=false;
		if(reason==='cooldown')f.twitch.engine.cooldowns.set(f.command.id+':1',200000);
		if(reason==='spam')f.twitch.engine.spam.check=()=>({reason:'spamBlocked',seconds:60});
		if(reason==='quiet'){f.global.quietMode=true;f.global.quietPerMinute=1;f.twitch.engine.quiet.record();}
		if(reason==='paused')f.global.paused=true;
		f.twitch.receive(f.event('1','!hello'));await flush();assert.deepEqual(ids(f.lurkers),[],reason);
	}
});

test('Pause prevents opt-in but does not let the reserved command fall through',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.global.paused=true;
	f.twitch.receive(f.event());await flush();assert.deepEqual(ids(f.lurkers),[]);assert.deepEqual(f.logs,[]);assert.deepEqual(f.sent,[]);
	f.global.paused=false;f.twitch.receive(f.event());assert.deepEqual(ids(f.lurkers),['1']);
});

test('Pending echoes never join; acknowledged IDs do not block identical manual broadcaster commands',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.command.responses=['!lurk'];let release;
	f.twitch.api.chat.sendChatMessage=()=>new Promise(resolve=>{release=resolve;});
	f.twitch.receive(f.event('1','!hello'));
	f.twitch.receive(f.event('10','!lurk',{id:'echo-id',login:'host'}));assert.deepEqual(ids(f.lurkers),[]);
	release({id:'echo-id'});await flush();
	f.twitch.receive(f.event('10','!lurk',{login:'host'}));assert.deepEqual(ids(f.lurkers),['10']);
	f.twitch.receive(f.event('10','!lurk',{id:'echo-id',login:'host'}));assert.deepEqual(ids(f.lurkers),['10']);
	f.twitch.receive(f.event('10','ordinary manual message',{login:'host'}));assert.deepEqual(ids(f.lurkers),[]);
});

test('Acknowledged outgoing chat cannot remove a broadcaster even after restart of the prehook',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event('10','!lurk',{login:'host'}));
	f.twitch.receive(f.event('1','!hello'));await flush();
	f.twitch.receive(f.event('10','Hello @Viewer1',{id:'sent-1',login:'host'}));assert.deepEqual(ids(f.lurkers),['10']);
	const restored=new Lurkers({store:f.store});t.after(()=>restored.dispose());f.twitch.lurkers=restored;
	f.twitch.outgoingIds.clear();f.twitch.outgoing.clear();
	f.twitch.receive(f.event('10','Hello @Viewer1',{id:'sent-1',login:'host'}));assert.deepEqual(ids(restored),['10']);
});

test('An observed echo without acknowledgement remains deduplicated after text protection expires',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.command.responses=['!lurk'];let reject;
	f.twitch.api.chat.sendChatMessage=()=>new Promise((_,fail)=>{reject=fail;});
	f.twitch.receive(f.event('1','!hello'));
	const echo=f.event('10','!lurk',{id:'ambiguous-echo',login:'host'});f.twitch.receive({...echo});
	reject(Error('ambiguous timeout'));await flush();f.advance(61000);
	f.twitch.receive({...echo});assert.deepEqual(ids(f.lurkers),[]);
	f.twitch.receive(f.event('10','!lurk',{login:'host'}));assert.deepEqual(ids(f.lurkers),['10']);
});

test('Old broadcaster echo text cannot suppress manual commands after an account change',t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.outgoing.set('!lurk',160000);
	f.auth.saved.user={id:'20',login:'other'};f.auth.emit('authorized');
	f.twitch.receive(f.event('20','!lurk',{channelId:'20',channel:'other',login:'other'}));assert.deepEqual(ids(f.lurkers),['20']);
});

test('Real public OAuth uses the broadcaster token for other viewers and never needs an app token',async t=>{
	const f=fixture(t),{ApiClient}=await import('@twurple/api'),{RefreshingAuthProvider}=await import('@twurple/auth');
	const provider=new RefreshingAuthProvider({clientId:'offline-test'}),requests=[];
	provider.addUser('10',{accessToken:'offline-owner-token',refreshToken:'offline-refresh',scope:[],expiresIn:3600,obtainmentTimestamp:Date.now()},['default']);
	provider.getAppAccessToken=async()=>{throw Error('No client secret in a public desktop app');};
	const api=new ApiClient({authProvider:provider});
	api._rateLimiter.request=async request=>{
		requests.push(request);const id=request.options.query.id;
		return new Response(JSON.stringify({data:[{id,login:'viewer'+id,display_name:'Viewer'+id,profile_image_url:url(id)}]}),{headers:{'Content-Type':'application/json'}});
	};
	// Demonstrate the original failure without bypassing SDK authorization.
	await assert.rejects(api.users.getUserById('1'),/No client secret/);
	f.twitch.api=api;f.lurkers.saveSettings({enabled:true});
	for(const id of ['1','2','10'])f.twitch.receive(f.event(id));
	for(let i=0;i<10&&f.lurkers.snapshot().members.some(member=>!member.avatarUrl);i++)await flush();
	assert.equal(requests.length,3);
	assert.deepEqual(requests.map(request=>request.options.query.id).sort(),['1','10','2']);
	for(const request of requests){assert.equal(request.options.url,'users');assert.equal(request.accessToken,'offline-owner-token');}
	assert.deepEqual(f.lurkers.snapshot().members.map(member=>member.avatarUrl),['1','2','10'].map(url));
});

test('Avatar lookup ignores late replies after disconnect or account switch and handles missing users',async t=>{
	for(const action of ['disconnect','account']){
		const f=fixture(t);let release;
		f.twitch.api.users.getUserById=()=>new Promise(resolve=>{release=resolve;});
		const pending=f.twitch.fetchAvatar('1');
		if(action==='disconnect')f.twitch.stop();else f.auth.saved.user={id:'20',login:'other'};
		release({profilePictureUrl:url('1')});assert.equal(await pending,'');
	}
	const f=fixture(t);f.twitch.api.users.getUserById=async()=>null;
	assert.equal(await f.twitch.fetchAvatar('1'),'');assert.equal(await f.twitch.fetchAvatar('bad'),'');
	f.twitch.stop();assert.equal(await f.twitch.fetchAvatar('1'),'');
});

test('Only the complete last page advances presence, never partial pages or failed pagination',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event());let release,published=0;
	const presence=f.lurkers.presence.bind(f.lurkers);f.lurkers.presence=users=>{published++;presence(users);};
	f.twitch.api.chat.getChatters=async(_,params)=>params.after?new Promise(resolve=>{release=resolve;}):{data:[],cursor:'second'};
	const pending=f.twitch.refreshAudience();await flush();assert.equal(published,0);
	release({data:[chatter('1')]});await pending;assert.equal(published,1);assert.deepEqual(ids(f.lurkers),['1']);
	f.advance(30000);f.twitch.api.chat.getChatters=async(_,params)=>{if(params.after)throw Error('offline');return {data:[],cursor:'second'};};
	await f.twitch.refreshAudience();assert.equal(published,1);assert.equal(f.lurkers.lastPresence,null);assert.deepEqual(ids(f.lurkers),['1']);
});

test('Healthy GetChatters absence expires; partial failures and missing permission reset the clock',async t=>{
	for(const failure of ['partial','permission','timeout']){
		if(failure==='timeout')t.mock.timers.enable({apis:['setTimeout']});
		const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event());
		await f.twitch.refreshAudience();
		for(let i=0;i<9;i++){f.advance(30000);await f.twitch.refreshAudience();}
		f.advance(30000);
		if(failure==='partial')f.twitch.api.chat.getChatters=async(_,params)=>{if(params.after)throw Error('offline');return {data:[],cursor:'next'};};
		if(failure==='permission')f.auth.saved.token.scope=[];
		if(failure==='timeout')f.twitch.api.chat.getChatters=()=>new Promise(()=>{});
		const failed=f.twitch.refreshAudience();if(failure==='timeout')t.mock.timers.tick(20000);await failed;
		assert.deepEqual(ids(f.lurkers),['1'],failure);assert.equal(f.lurkers.lastPresence,null,failure);
		f.auth.saved.token.scope=[CHATTERS_SCOPE];f.twitch.api.chat.getChatters=async()=>({data:[]});f.advance(30000);await f.twitch.refreshAudience();
		for(let i=0;i<9;i++){f.advance(30000);await f.twitch.refreshAudience();assert.deepEqual(ids(f.lurkers),['1'],failure);}
		f.advance(30000);await f.twitch.refreshAudience();assert.deepEqual(ids(f.lurkers),[],failure);
	}
});

test('Stop and authorization keep reconnect membership but clear on a real broadcaster switch',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event());await flush();const before=f.lurkers.snapshot();
	await f.twitch.refreshAudience();f.auth.emit('expired');assert.deepEqual(f.lurkers.snapshot(),before);assert.equal(f.lurkers.lastPresence,null);
	f.auth.emit('authorized');assert.deepEqual(f.lurkers.snapshot(),before);
	f.auth.saved.user={id:'20',login:'other'};f.auth.emit('authorized');assert.deepEqual(ids(f.lurkers),[]);assert.equal(f.store.meta('lurkerRoster').channelId,'20');
	f.twitch.receive(f.event());assert.deepEqual(ids(f.lurkers),[]);
});

test('Late polling after stop or permission loss cannot update presence',async t=>{
	for(const action of ['stop','permission']){
		const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.receive(f.event());let release;
		f.twitch.api.chat.getChatters=()=>new Promise(resolve=>{release=resolve;});const pending=f.twitch.refreshAudience();
		if(action==='stop')f.twitch.stop();
		else{f.auth.saved.token.scope=[];await f.twitch.refreshAudience();}
		release({data:[]});await pending;assert.equal(f.lurkers.lastPresence,null);assert.deepEqual(ids(f.lurkers),['1']);
	}
});

test('SDK socket callbacks suspend presence and adapter filters shared chat before lurk handling',async t=>{
	const f=fixture(t);f.lurkers.saveSettings({enabled:true});f.twitch.stop();let listener;
	class Listener{
		constructor(){listener=this;}
		onSubscriptionCreateSuccess(fn){this.ready=fn;}
		onSubscriptionCreateFailure(fn){this.failure=fn;}
		onRevoke(){}
		onUserSocketDisconnect(fn){this.disconnect=fn;}
		onChannelChatMessage(channel,user,fn){assert.equal(channel,'10');assert.equal(user,'10');this.message=fn;}
		start(){this.ready();}
		stop(){}
	}
	f.twitch.sdk=async()=>({ApiClient:class{constructor(){this.chat={getChatters:async()=>({data:[]})};}},EventSubWsListener:Listener});
	f.twitch.test=false;await f.twitch.tick();await flush();
	const {EventSubChannelChatMessageEvent}=await import('@twurple/eventsub-base');
	const raw={message_id:'sdk-lurk',message:{text:' !LURK args '},chatter_user_id:'1',chatter_user_login:'viewer1',chatter_user_name:'Viewer1',badges:[]};
	listener.message(new EventSubChannelChatMessageEvent({...raw,source_broadcaster_user_id:'20'}));assert.deepEqual(ids(f.lurkers),[]);
	listener.message(new EventSubChannelChatMessageEvent(raw));await flush();assert.deepEqual(ids(f.lurkers),['1']);
	f.lurkers.presence([]);listener.disconnect();assert.equal(f.lurkers.lastPresence,null);assert.deepEqual(ids(f.lurkers),['1']);
	f.advance(86400000);listener.ready();await flush();assert.deepEqual(ids(f.lurkers),['1']);
	listener.failure();assert.equal(f.lurkers.lastPresence,null);assert.deepEqual(ids(f.lurkers),['1']);
});

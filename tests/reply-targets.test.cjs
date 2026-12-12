const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Engine}=require('../core/engine.cjs');
const {normalize}=require('../core/model.cjs');
const {Twitch}=require('../core/twitch.cjs');

const first=(low,high)=>high===undefined?0:low;
const reply={messageId:'parent',userId:'2',login:'recipient',name:'Recipient',threadLogin:'threadstarter'};

// Isolated commands with stable message IDs and no credentials or live transport.
function fixture(changes={},config={}){
  const command=normalize({trigger:'!кусь',aliases:['!обнять'],enabled:true,userCooldown:0,globalCooldown:0,
    steps:[{type:'target',variable:'target',mode:'argument_or_random'}],responses:['{user} > {target}'],
    invalidTargetText:'invalid',noTargetText:'empty',...changes});
  const seen=new Set();let id=0;
  const store={commands:()=>[command],settings:()=>({antiSpam:false,excluded:[],...config}),
    claim:key=>{if(seen.has(key))return false;seen.add(key);return true;},log:()=>{}};
  const engine=new Engine({store,rng:first});
  const event=(text='!кусь',more={})=>({id:String(++id),text,userId:'1',login:'author',name:'Author',channel:'host',channelId:'10',...more});
  const run=(text,more={})=>engine.receive(event(text,{reply,...more}));
  return {command,store,engine,event,run};
}

test('Bare directed replies use the parent without an online audience, including aliases and padding',()=>{
  const f=fixture();
  for(const text of ['!кусь','!обнять','  !КУСЬ \t\u034f','!кусь \u200b']){
    assert.deepEqual(f.run(text).messages,['@Author > @Recipient']);
  }
});

test('Explicit nicknames take priority over replies, including invalid explicit arguments',()=>{
  const f=fixture();
  for(const text of ['!кусь @Other','!кусь Other','@ThreadStarter !кусь @Other']){
    assert.deepEqual(f.run(text).messages,['@Author > @Other']);
  }
  assert.equal(f.run('!кусь bad/nick').reason,'invalidTarget');
  assert.equal(f.run('!кусь @bad\u034fnick').reason,'invalidTarget');
});

test('Twitch parent/thread prefixes do not change the direct parent target or original message',()=>{
  const f=fixture();
  for(const text of ['@Recipient !кусь','@ThreadStarter !обнять',' @threadstarter\t!кусь \u034f']){
    const event=f.event(text,{reply});
    assert.deepEqual(f.engine.receive(event).messages,['@Author > @Recipient']);
    assert.equal(event.text,text);
  }
});

test('Ordinary mentions, mismatched prefixes and quoted commands cannot create a reply',()=>{
  const f=fixture();
  assert.equal(f.run('@recipient !кусь',{reply:null}),null);
  assert.equal(f.run('@unrelated !кусь'),null);
  assert.equal(f.run('@recipient hello !кусь'),null);
  assert.equal(f.run('@recipient @threadstarter !кусь'),null);
  assert.equal(f.run('@recipient !кусь',{reply:{...reply,messageId:null}}),null);
});

test('Argument-only mode accepts a reply but preserves its missing/invalid target handling',()=>{
  const f=fixture({steps:[{type:'target',variable:'target',mode:'argument'}]});
  assert.deepEqual(f.run().messages,['@Author > @Recipient']);
  assert.equal(f.run('!кусь',{reply:null}).reason,'invalidTarget');
  for(const login of ['',null,'bad/nick','@recipient','bad\u034fnick']){
    assert.equal(f.run('!кусь',{reply:{...reply,login}}).reason,'invalidTarget');
  }
  assert.deepEqual(f.run('!кусь @Good',{reply:{...reply,login:null}}).messages,['@Author > @Good']);
});

test('Malformed reply targets never silently select another random viewer',()=>{
  const f=fixture();f.engine.audience.replace([{id:'3',login:'someone',name:'Someone'}]);
  assert.equal(f.run('!кусь',{reply:{...reply,login:null}}).reason,'invalidTarget');
  assert.deepEqual(f.run('!кусь',{reply:null}).messages,['@Author > @Someone']);
});

test('Reply mentions support localized display names and existing @ templates',()=>{
  const f=fixture({responses:['@{user} > @{target}']});
  assert.deepEqual(f.run('!кусь',{reply:{...reply,name:'Зритель'}}).messages,['@Author > @recipient']);
  assert.deepEqual(f.run('!кусь',{reply:{...reply,login:'author',userId:'1',name:'Author'}}).messages,['@Author > @Author']);
});

test('Random-only and self-only steps ignore the reply target',()=>{
  const f=fixture({steps:[{type:'target',variable:'target',mode:'random'},{type:'target',variable:'me',mode:'self'}],responses:['{target} {me}']});
  assert.equal(f.run().reason,'onlineLoading');
  f.engine.audience.replace([{id:'3',login:'randomuser',name:'RandomUser'}]);
  assert.deepEqual(f.run().messages,['@RandomUser @Author']);
});

test('Commands without target steps keep author, numeric result and raw arguments',()=>{
  const f=fixture({trigger:'!хорни',aliases:[],steps:[{type:'number',variable:'amount',min:42,max:42}],responses:['{user}: {amount}% |{args}|{arg1}']});
  for(const text of ['!хорни','@threadstarter !хорни'])assert.deepEqual(f.run(text).messages,['@Author: 42% ||']);
  assert.deepEqual(f.run('!хорни text').messages,['@Author: 42% |text|text']);
});

test('Reply fallback does not inject a username into args or consume shared random history',()=>{
  const f=fixture({responses:['{target}|{args}|{arg1}']});
  f.engine.audience.replace([{id:'2',login:'recipient',name:'Recipient'},{id:'3',login:'other',name:'Other'}]);
  assert.deepEqual(f.run('!кусь',{reply:null}).messages,['@Recipient||']);
  assert.deepEqual(f.run('!кусь',{reply:{...reply,login:'other',name:'Other'}}).messages,['@Other||']);
  assert.deepEqual(f.run('!кусь',{reply:null}).messages,['@Other||']);
});

test('Mixed participant steps use reply only for argument-enabled steps',()=>{
  const f=fixture({steps:[{type:'target',variable:'target'},{type:'target',variable:'other',mode:'random'},
    {type:'target',variable:'self',mode:'self'},{type:'text',variable:'line',text:'@{target} + {other} + {self}'}],responses:['{line}']});
  f.engine.audience.replace([{id:'3',login:'someone',name:'Someone'}]);
  assert.deepEqual(f.run().messages,['@Recipient + @Someone + @Author']);
});

test('Reply commands preserve duplicate, foreign, echo, excluded, role and activation gates',()=>{
  const f=fixture(),event=f.event('!кусь',{reply});
  assert.equal(f.engine.receive(event).reason,'ready');assert.equal(f.engine.receive(event),null);
  assert.equal(f.run('!кусь',{foreign:true}),null);assert.equal(f.run('!кусь',{echo:true}),null);
  assert.equal(f.run('!кусь',{login:'nightbot'}),null);
  f.command.role='mods';assert.equal(f.run().reason,'roleBlocked');
  assert.equal(f.run('!кусь',{badges:{moderator:'1'}}).reason,'ready');
  f.command.enabled=false;assert.equal(f.run().reason,'commandDisabled');
  assert.equal(fixture({}, {paused:true}).run().reason,'commandsPaused');
});

test('Replies preserve cooldown, spam and shared quiet limits',()=>{
  const cooldown=fixture({userCooldown:60});
  assert.equal(cooldown.run().reason,'ready');assert.equal(cooldown.run().reason,'cooldownActive');
  const spam=fixture({}, {antiSpam:true});
  assert.equal(spam.run().reason,'ready');assert.equal(spam.run().reason,'ready');
  assert.notEqual(spam.run().reason,'ready');
  const quiet=fixture({}, {quietMode:true,quietPerMinute:1});
  assert.equal(quiet.run().reason,'ready');assert.equal(quiet.run('!кусь',{userId:'3',login:'other'}).reason,'quietCooldown');
});

test('Ten viewers replying concurrently keep their own recipient in the send queue',t=>{
  const f=fixture(),auth=new EventEmitter();auth.saved={user:{id:'10',login:'host'}};
  const twitch=new Twitch({auth,store:f.store,test:true});t.after(()=>twitch.dispose());twitch.status='ready';
  for(let i=0;i<10;i++)twitch.receive(f.event('!кусь',{userId:'viewer'+i,login:'viewer'+i,name:'Viewer'+i,
    reply:{...reply,messageId:'parent'+i,userId:'target'+i,login:'target'+i,name:'Target'+i}}));
  assert.deepEqual(twitch.queue.map(item=>item.message),Array.from({length:10},(_,i)=>`@Viewer${i} > @Target${i}`));
});

test('Real SDK nested replies flow through the adapter and queue without retaining parent text',async t=>{
  const f=fixture(),auth=new EventEmitter();auth.saved={user:{id:'10',login:'host'}};
  auth.validate=async()=>{};auth.getProvider=async()=>({});
  let callback;const sent=[];
  class Listener{
    onSubscriptionCreateSuccess(fn){this.ready=fn;}onSubscriptionCreateFailure(){}onRevoke(){}onUserSocketDisconnect(){}
    onChannelChatMessage(channel,user,cb){callback=cb;}
    start(){this.ready();}stop(){}
  }
  class ApiClient{chat={sendChatMessage:async(channel,message)=>{sent.push({channel,message});return{id:'out'+sent.length};}};}
  const twitch=new Twitch({auth,store:f.store,test:true,speech:async()=>null,sdk:async()=>({ApiClient,EventSubWsListener:Listener})});
  t.after(()=>twitch.dispose());twitch.test=false;await twitch.tick();
  const {EventSubChannelChatMessageEvent}=await import('@twurple/eventsub-base');
  const received=[],receive=twitch.receive.bind(twitch);twitch.receive=e=>{received.push(e);receive(e);};
  const raw={message_id:'real-reply',message:{text:'@ThreadStarter !обнять'},chatter_user_id:'1',chatter_user_login:'author',chatter_user_name:'Author',badges:[],
    reply:{parent_message_id:'parent',parent_message_body:'private parent text',parent_user_id:'2',parent_user_login:'recipient',parent_user_name:'Recipient',
      thread_message_id:'root',thread_user_id:'9',thread_user_login:'threadstarter',thread_user_name:'ThreadStarter'}};
  callback(new EventSubChannelChatMessageEvent(raw));await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(received[0].reply,reply);assert.ok(!JSON.stringify(received[0]).includes('private parent text'));
  assert.deepEqual(sent,[{channel:'10',message:'@Author > @Recipient'}]);
  callback(new EventSubChannelChatMessageEvent(raw));assert.equal(sent.length,1);
  callback(new EventSubChannelChatMessageEvent({...raw,message_id:'foreign',source_broadcaster_user_id:'99'}));assert.equal(twitch.queue.length,0);
  twitch.lastSent=0;
  callback(new EventSubChannelChatMessageEvent({...raw,message_id:'ordinary',message:{text:'!кусь @Typed'},reply:null}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(received.at(-1).reply,null);assert.deepEqual(sent.at(-1),{channel:'10',message:'@Author > @Typed'});
});

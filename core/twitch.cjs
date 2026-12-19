const {loadSdk,CHATTERS_SCOPE}=require('./twitch-auth.cjs');
const {Engine,chatText}=require('./engine.cjs');
const {Announcements}=require('./announcements.cjs');
const {lurkerMessageKey}=require('./lurkers.cjs');
const {speechNotice}=require('./speech-notice.cjs');
class Twitch{
  constructor({auth,store,sdk=loadSdk,test=false,now=Date.now,lurkers=null,speech=speechNotice}){
    Object.assign(this,{auth,store,sdk,test,now,lurkers,speech});
    this.engine=new Engine({store,now});this.generation=0;this.queue=[];this.status='offline';this.sentAt=[];this.outgoing=new Map();
    this.audienceNextAt=0;this.audienceJob=null;this.outgoingIds=new Map();
    this.syncChannel();
    this.announcements=new Announcements(store,now);this.live=false;this.liveCheckedAt=0;
    auth.on('authorized',()=>{this.stop();this.syncChannel();if(!test)void this.tick();});
    auth.on('expired',()=>this.stop());auth.on('retry',()=>this.stop());
    if(!test){this.timer=setInterval(()=>void this.tick(),15000);this.timer.unref();}
  }
  // Reconnects keep echo protection; a different broadcaster starts a new scope.
  syncChannel(){
    const id=this.auth.saved?.user?.id;if(!id)return;
    if(this.outgoingChannel&&this.outgoingChannel!==id){this.outgoing.clear();this.outgoingIds.clear();this.engine.snippets.reset();}
    this.outgoingChannel=id;this.lurkers?.setChannel(id);
  }
  set(status){if(this.status!==status){this.status=status;this.store.log('connection',{status});}}
  stop(){
    this.generation++;this.listener?.stop();this.listener=null;this.api=null;
    this.queue=[];clearTimeout(this.sendTimer);this.engine.reset();this.set('offline');
    this.audienceJob=null;this.audienceNextAt=0;this.engine.audience.clear('onlineOffline');
    this.lurkers?.disconnected();
    this.live=false;this.liveCheckedAt=0;
    this.announcements.messages=0;
  }
  async tick(){
    if(this.test||this.busy||!this.auth.saved||this.auth.invalid)return;
    this.busy=true;const gen=this.generation;
    try{
      await this.auth.validate();if(gen!==this.generation)return;
      if(!this.api){
        const sdk=await this.sdk(),provider=await this.auth.getProvider();if(gen!==this.generation)return;
        const user=this.auth.saved.user;
        this.syncChannel();
        this.api=new sdk.ApiClient({authProvider:provider,logger:{minLevel:'error'}});
        const listener=new sdk.EventSubWsListener({apiClient:this.api,logger:{minLevel:'error'}});
        this.listener=listener;this.socketSince=Date.now();this.set('connecting');
        const current=()=>gen===this.generation;
        listener.onSubscriptionCreateSuccess(()=>{if(current()){this.set('ready');void this.refreshAudience();void this.refreshLive();void this.drain();}});
        listener.onSubscriptionCreateFailure(()=>{if(current()){this.lurkers?.presenceUnavailable();this.set('error');}});
        listener.onRevoke(()=>{if(current()){this.stop();this.auth.invalidate('Нужно заново войти через Twitch и разрешить доступ.');}});
        listener.onUserSocketDisconnect(()=>{if(current()){this.socketSince=Date.now();this.audienceJob=null;this.audienceNextAt=0;this.engine.audience.clear('onlineOffline');this.lurkers?.disconnected();this.set('reconnecting');}});
        listener.onChannelChatMessage(user.id,user.id,event=>{
          if(!current())return;
          this.receive({id:event.messageId,text:event.messageText,userId:event.chatterId,login:event.chatterName,name:event.chatterDisplayName,
            reply:event.parentMessageId?{messageId:event.parentMessageId,userId:event.parentMessageUserId,login:event.parentMessageUserName,
              name:event.parentMessageUserDisplayName,threadLogin:event.threadMessageUserName}:null,
            channelId:user.id,channel:user.login,badges:event.badges,foreign:!!event.sourceBroadcasterId&&event.sourceBroadcasterId!==user.id});
        });
        listener.start();
      }
      if(this.status!=='ready'&&Date.now()-this.socketSince>120000)this.stop();
      if(this.status==='ready'){
        void this.refreshAudience();
        await this.refreshLive();
        if(gen===this.generation)this.scheduleAnnouncement();
      }
    }catch{if(gen===this.generation){this.stop();this.set('error');}}
    finally{this.busy=false;}
  }
  // Use the connected broadcaster's token; global emotes require no additional scopes.
  async globalEmotes(){
    const api=this.api,owner=this.auth.saved?.user?.id;
    if(!api||!owner)return [];
    try{
      const items=await api.asUser(owner,client=>client.chat.getGlobalEmotes());
      if(api!==this.api||owner!==this.auth.saved?.user?.id)return [];
      return items.filter(({name,id})=>typeof name==='string'&&/^[^\s{}\p{C}]{1,100}$/u.test(name)&&
        typeof id==='string'&&/^[\w-]{1,128}$/.test(id)).map(({name,id})=>({name,id}));
    }catch{return [];}
  }
  async fetchAvatar(userId){
    const api=this.api,owner=this.auth.saved?.user?.id,gen=this.generation;
    if(!api||!owner||!/^\d+$/.test(String(userId)))return '';
    // The lookup subject is not the token owner; public OAuth has no app token.
    const user=await api.asUser(owner,client=>client.users.getUserById(userId));
    if(api!==this.api||gen!==this.generation||owner!==this.auth.saved?.user?.id)return '';
    return user?.profilePictureUrl||'';
  }
  async refreshLive(){
    if(!this.api?.streams||this.liveJob||this.now()-this.liveCheckedAt<60000)return;
    const gen=this.generation;
    this.liveJob=true;
    try{
      const stream=await this.api.streams.getStreamByUserId(this.auth.saved.user.id);
      if(gen===this.generation){
        this.live=!!stream;this.liveCheckedAt=this.now();
        this.engine.spam.session(this.auth.saved.user.id,stream?.id||null);
      }
    }catch{if(gen===this.generation){this.live=false;this.liveCheckedAt=this.now();}}
    finally{this.liveJob=false;}
  }
  canAnnounce(){return !!this.auth.saved?.token?.scope?.includes('moderator:manage:announcements');}
  scheduleAnnouncement(){
    if(this.test||this.queue.length||this.sending||this.status!=='ready'||!this.canAnnounce())return;
    const timer=this.announcements.next(this.live&&this.now()-this.liveCheckedAt<90000);if(!timer)return;
    this.queue.push({message:timer.text,color:timer.color,delivery:'announcement',timerId:timer.id,command:timer.name,at:this.now()});
    void this.drain();
  }
  async refreshAudience(){
    this.syncChannel();
    if(!this.api||this.status!=='ready'){this.audienceJob=null;this.lurkers?.presenceUnavailable();return;}
    const audience=this.engine.audience;
    if(!this.auth.saved?.token?.scope?.includes(CHATTERS_SCOPE)){
      if(audience.status()!=='onlinePermission')this.store.log('onlinePermission');
      audience.clear('onlinePermission');this.audienceJob=null;this.lurkers?.presenceUnavailable();return;
    }
    if(this.audienceJob||this.now()<this.audienceNextAt)return;
    const api=this.api,user=this.auth.saved.user.id,gen=this.generation,job={};
    this.audienceJob=job;this.audienceNextAt=this.now()+30000;
    const current=()=>this.audienceJob===job&&this.generation===gen&&this.status==='ready'&&this.auth.saved?.user?.id===user;
    let timeout;
    try{
      // Commit only a complete snapshot: a failed later page must not bias the draw.
      const fetchAll=async()=>{
        const users=[],cursors=new Set();let after;
        for(let page=0;page<100;page++){
          if(!current())return [];
          const result=await api.chat.getChatters(user,{limit:1000,after});
          if(!current())return [];
          for(const item of result.data){
            if(!item.userId||!item.userName)throw Error('invalidChatter');
            users.push({id:item.userId,login:item.userName,name:item.userDisplayName||item.userName});
          }
          after=result.cursor;
          if(!after)return users;
          if(cursors.has(after))throw Error('repeatedCursor');
          cursors.add(after);
        }
        throw Error('incompleteChatters');
      };
      const users=await Promise.race([fetchAll(),new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(Error('chattersTimeout')),20000);timeout.unref?.();
      })]);
      if(!current())return;
      const previous=audience.status();audience.replace(users);
      this.lurkers?.presence(users);
      if(previous!=='onlineReady')this.store.log('onlineReady',{count:audience.users.length});
    }catch(error){
      if(!current())return;
      const reason=error?.statusCode===403||error?.name==='MissingScopeError'?'onlinePermission':'onlineUnavailable';
      if(audience.status()!==reason)this.store.log(reason,{status:Number(error?.statusCode)||0});
      audience.clear(reason);this.lurkers?.presenceUnavailable();
    }finally{clearTimeout(timeout);if(this.audienceJob===job)this.audienceJob=null;}
  }
  receive(event){
    try{
      this.syncChannel();
      const now=this.now();
      for(const [text,until]of this.outgoing)if(until<now)this.outgoing.delete(text);
      for(const [id,until]of this.outgoingIds)if(until<now)this.outgoingIds.delete(id);
      event.echo=!!event.echo||(event.userId===event.channelId&&(this.outgoingIds.has(event.id)||this.outgoing.has(chatText(event.text))));
      const consumed=!!this.lurkers?.receive(event);
      if(!consumed&&!this.store.settings().paused)this.announcements.activity(event);
      let remember;
      const result=this.engine.receive(event,commit=>{remember=commit;},consumed);if(!result)return;
      const quietNotice=result.reason==='quietCooldown';
      if(quietNotice&&(!result.messages.length||this.sendingQuiet||this.queue.some(item=>item.quietNotice)))return;
      if(!result.messages.length){this.store.log(result.reason,{command:result.command,user:result.user});return;}
      if(result.reason.startsWith('spam'))this.store.log(result.reason,{command:result.command,user:result.user,seconds:result.seconds});
      if(!['ready','reconnecting'].includes(this.status)||this.queue.length+result.messages.length>120){this.store.log('queueFull',{command:result.command,user:result.user});return;}
      if(result.delivery==='announcement'&&!this.canAnnounce()){this.store.log('announcementPermission',{command:result.command});return;}
      // Interactive replies take precedence over an automatic announcement still waiting to send.
      const timerIndex=this.queue.findIndex(item=>item.timerId);
      const items=result.messages.map(message=>({message,command:result.command,user:result.user,delivery:result.delivery,color:result.color,at:now,...(quietNotice?{quietNotice:true}:{})}));
      remember?.();
      this.queue.splice(timerIndex<0?this.queue.length:timerIndex,0,...items);
      void this.drain();
    }catch(e){this.store.log('commandError',{code:['messageTooLong','invalidNumberSource'].includes(e.message)?e.message:'invalidCommand'});}
  }
  async drain(){
    if(this.sending||!this.queue.length)return;
    if(this.store.settings().paused){this.queue=[];return;}
    if(!this.api||this.status!=='ready')return;
    const now=this.now();this.sentAt=this.sentAt.filter(t=>now-t<30000);
    const wait=Math.max(0,(this.lastSent||0)+1200-now,this.queue[0].delivery==='announcement'?(this.lastAnnouncement||0)+2100-now:0,this.sentAt.length>=20?this.sentAt[0]+30000-now:0);
    if(wait){clearTimeout(this.sendTimer);this.sendTimer=setTimeout(()=>void this.drain(),wait+5);return;}
    const item=this.queue.shift();
    if(now-item.at>300000){this.store.log('expired',{command:item.command,user:item.user});return this.drain();}
    if(item.quietNotice&&(!this.engine.quiet.full(this.store.settings())||!this.engine.quiet.canNotify()))return this.drain();
    if(item.timerId&&this.announcements.next(this.live&&this.now()-this.liveCheckedAt<90000)?.id!==item.timerId)return this.drain();
    if(item.timerId&&this.announcements.duplicate(item.message)){this.store.log('duplicateAnnouncement',{command:item.command});return this.drain();}
    this.sending=true;this.sendingQuiet=!!item.quietNotice;const gen=this.generation;
    this.lastSent=now;this.sentAt.push(now);
    this.outgoing.set(chatText(item.message),now+60000);
    if(item.quietNotice)this.engine.quiet.notified();
    const speech = this.test ? null : await this.speech(this.auth.saved.user.login || this.auth.saved.user.name, item.message);
    try{
      if(gen!==this.generation || !this.api || this.status!=='ready'){
        if(speech)await speech.cancel();
        return;
      }
      let sent={};
      if(item.delivery==='announcement'){
        if(!this.canAnnounce())throw Error('announcementPermission');
        this.lastAnnouncement=now;
        // Reserve before I/O: an ambiguous timeout must not repeat an announcement.
        this.announcements.reserve(item.message,item.timerId);
        await this.api.chat.sendAnnouncement(this.auth.saved.user.id,{message:item.message,color:item.color});
      }else sent=await this.api.chat.sendChatMessage(this.auth.saved.user.id,item.message);
      if(sent.id && speech)await speech.delivered(sent.id);
      if(gen===this.generation){
        if(item.quietNotice)this.engine.quiet.notified();
        if(sent.id){
          this.store.claim(sent.id);this.outgoingIds.set(sent.id,this.now()+86400000);
          if(this.lurkers)this.store.claim(lurkerMessageKey(this.auth.saved.user.id,sent.id));
          if(this.outgoingIds.size>10000)this.outgoingIds.delete(this.outgoingIds.keys().next().value);
          // Once Twitch supplies an ID, identical manual broadcaster text is not an echo.
          this.outgoing.delete(chatText(item.message));
        }
        this.store.log('sent',{command:item.command,user:item.user,message:item.message});
      }
    }catch(e){
      if(speech && e.statusCode && e.statusCode < 500)await speech.cancel();
      if(gen===this.generation)this.store.log('sendFailed',{command:item.command,status:Number(e.statusCode)||0});
      // A timeout may mean the message arrived. Never resend an ambiguous request.
    }finally{this.sending=false;this.sendingQuiet=false;if(gen===this.generation)void this.drain();}
  }
  dispose(){clearInterval(this.timer);this.stop();}
}
module.exports={Twitch};

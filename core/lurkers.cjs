const {createHash}=require('node:crypto');
const {BOTS}=require('./model.cjs');
const {chatText}=require('./engine.cjs');

const DEFAULTS=Object.freeze({enabled:false,command:'!lurk',size:80,width:600,radius:16,borderWidth:3,
	borderColor:'#78d6bd',overlapStep:3,maxOverlap:32,direction:'right',absenceMinutes:5,enterMs:700,exitMs:320,slideMs:420});
const PRESENCE_GAP_MS=90000,AVATAR_CACHE_MS=3600000,AVATAR_RETRY_MS=60000;
const MAX_MEMBERS=10000,AVATAR_TIMEOUT_MS=12000;

// Clamp finite form values; malformed values never become NaN or Infinity.
function normalizeSettings(input){
	const source=input&&typeof input==='object'&&!Array.isArray(input)?input:{};
	const number=(key,min,max)=>{
		const raw=source[key],value=typeof raw==='number'||(typeof raw==='string'&&raw.trim())?Number(raw):NaN;
		return Math.min(max,Math.max(min,Number.isFinite(value)?value:DEFAULTS[key]));
	};
	const command=typeof source.command==='string'?source.command.normalize('NFC').trim().toLowerCase():'';
	const size=number('size',32,192);
	return {enabled:source.enabled===true,command:/^![\p{L}\p{N}_-]{1,40}$/u.test(command)?command:DEFAULTS.command,
		size,width:number('width',Math.max(96,size),1920),radius:number('radius',0,size/2),borderWidth:number('borderWidth',0,12),
		borderColor:typeof source.borderColor==='string'&&/^#[a-f0-9]{6}$/i.test(source.borderColor)?source.borderColor.toLowerCase():DEFAULTS.borderColor,
		overlapStep:number('overlapStep',0,24),maxOverlap:number('maxOverlap',0,75),direction:source.direction==='left'?'left':'right',
		absenceMinutes:number('absenceMinutes',1,60),enterMs:number('enterMs',200,1600),exitMs:number('exitMs',120,800),slideMs:number('slideMs',100,1200)};
}

// Only Twitch's image CDN is permitted in the overlay, including restored data.
function avatarUrl(value){
	if(typeof value!=='string'||value.length>2048)return '';
	try{
		const url=new URL(value),host=url.hostname.toLowerCase();
		return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
			(host==='jtvnw.net'||host.endsWith('.jtvnw.net'))?url.href:'';
	}catch{return '';}
}

// IDs remain opaque strings; login syntax follows Twitch's account names.
function validId(value){return typeof value==='string'&&value.length>0&&value.length<=128&&!/[\s\x00-\x1f]/u.test(value);}

// Keep deduplication durable but independent from Engine's raw message IDs.
function lurkerMessageKey(channelId,id){return 'lurkers:'+createHash('sha256').update(JSON.stringify([channelId,id])).digest('hex');}

class Lurkers{
	// Restore membership only: offline time is never persisted as absence.
	constructor({store,now=Date.now,fetchAvatar,onChange=()=>{}}){
		Object.assign(this,{store,now,fetchAvatar,onChange});
		this.config=normalizeSettings(store.meta('lurkerSettings',{}));
		this.members=new Map();this.absent=new Map();this.lastPresence=null;this.disposed=false;
		this.avatarCache=new Map();this.avatarQueue=[];this.avatarActive=0;this.avatarCalls=[];this.avatarTasks=new Set();
		const saved=store.meta('lurkerRoster',{});
		this.channelId=validId(saved?.channelId)?saved.channelId:'';
		if(this.config.enabled&&this.channelId&&Array.isArray(saved?.members)){
			for(const item of saved.members.slice(0,MAX_MEMBERS)){
				if(!validId(item?.id)||typeof item.login!=='string'||!/^[a-z0-9_]{1,25}$/i.test(item.login)||
					!Number.isFinite(item.joinedAt)||item.joinedAt<0||this.members.has(item.id))continue;
				this.members.set(item.id,{id:item.id,login:item.login.toLowerCase(),name:typeof item.name==='string'?item.name.slice(0,100):item.login,
					avatarUrl:avatarUrl(item.avatarUrl),joinedAt:item.joinedAt});
			}
		}else if(Array.isArray(saved?.members)&&saved.members.length)this.persist();
	}

	// Return a copy so UI edits cannot mutate live state.
	settings(){return {...this.config};}

	// Validate before writing; existing command identity and drafts are untouched.
	saveSettings(input){
		if(this.disposed)return this.settings();
		const patch=input&&typeof input==='object'&&!Array.isArray(input)?input:{};
		if(Object.hasOwn(patch,'command')&&(typeof patch.command!=='string'||
			!/^![\p{L}\p{N}_-]{1,40}$/u.test(patch.command.normalize('NFC').trim().toLowerCase())))throw Error('invalidTrigger');
		const next=normalizeSettings({...this.config,...patch});
		if(next.enabled&&this.store.snippets?.triggers().includes(next.command))throw Error('snippetCommandConflict');
		if(next.enabled&&(this.store.commands?.()||[]).some(command=>command.enabled&&
			[command.trigger,...(Array.isArray(command.aliases)?command.aliases:[])].some(token=>
				typeof token==='string'&&token.normalize('NFC').trim().toLowerCase()===next.command)))throw Error('lurkerCommandConflict');
		this.store.backup?.();this.store.setMeta('lurkerSettings',next);
		const reset=next.enabled!==this.config.enabled||next.absenceMinutes!==this.config.absenceMinutes;
		this.config=next;
		if(reset)this.presenceUnavailable();
		if(!next.enabled){this.members.clear();this.cancelQueuedAvatars();}
		this.changed();return this.settings();
	}

	// Null/logout does not switch accounts; a different confirmed ID does.
	setChannel(id){
		if(this.disposed||!validId(id)||id===this.channelId)return false;
		this.channelId=id;this.members.clear();this.presenceUnavailable();this.cancelQueuedAvatars();this.changed();return true;
	}

	// Claim a separate namespace so the command engine still sees ordinary chat.
	receive(event){
		if(this.disposed||!validId(event?.id)||!validId(event.userId)||typeof event.login!=='string'||
			!/^[a-z0-9_]{1,25}$/i.test(event.login)||typeof event.text!=='string'||!this.channelId||event.channelId!==this.channelId||
			event.foreign||event.bot||event.isBot||
			(event.sourceBroadcasterId&&event.sourceBroadcasterId!==this.channelId))return false;
		// Observed echoes remain ignored even if send acknowledgement never arrives.
		if(event.echo){this.store.claim(lurkerMessageKey(this.channelId,event.id));return false;}
		const login=event.login.toLowerCase(),global=this.store.settings();
		if(BOTS.includes(login))return false;
		const command=chatText(event.text).split(/\s+/u)[0].normalize('NFC').toLowerCase()===this.config.command;
		const consumed=this.config.enabled&&command;
		if(!this.store.claim(lurkerMessageKey(this.channelId,event.id)))return consumed;
		if(!this.config.enabled)return false;
		if(!command){this.remove(event.userId);return false;}
		// Repeat opt-ins do not renew absence, fetch avatars, write, or change order.
		if(this.members.has(event.userId)||global.paused||(global.excluded||[]).includes(login)||this.members.size>=MAX_MEMBERS)return true;
		const member={id:event.userId,login,name:typeof event.name==='string'?event.name.slice(0,100):login,avatarUrl:'',joinedAt:this.now()};
		this.members.set(member.id,member);this.changed();this.loadAvatar(member);return true;
	}

	// Snapshot order is the synchronous acceptance order, never request completion order.
	snapshot(){return {settings:this.settings(),members:this.config.enabled?[...this.members.values()].map(member=>({...member})):[]};}

	// Explicit removal invalidates pending avatar callbacks by object identity.
	remove(id){
		if(this.disposed||!this.members.delete(id))return false;
		this.absent.delete(id);this.changed();return true;
	}

	// Clearing the overlay also resets all pending absence observations.
	clear(){
		if(this.disposed)return false;
		const changed=this.members.size>0;
		if(changed)this.store.backup?.();
		this.members.clear();this.presenceUnavailable();this.cancelQueuedAvatars();
		if(changed)this.changed();return changed;
	}

	// Only complete successful GetChatters snapshots may advance these clocks.
	presence(users){
		if(this.disposed)return;
		if(!this.config.enabled||!Array.isArray(users)||users.some(user=>!validId(user?.id))){this.presenceUnavailable();return;}
		const now=this.now();
		if(this.lastPresence===null||now<this.lastPresence||now-this.lastPresence>=PRESENCE_GAP_MS)this.absent.clear();
		this.lastPresence=now;
		const present=new Set(users.map(user=>user.id));let changed=false;
		for(const [id,member]of this.members){
			if(present.has(id)){this.absent.delete(id);if(!member.avatarUrl)this.loadAvatar(member);continue;}
			if(!this.absent.has(id))this.absent.set(id,now);
			if(now-this.absent.get(id)>=this.config.absenceMinutes*60000){this.members.delete(id);this.absent.delete(id);changed=true;}
		}
		if(changed)this.changed();
	}

	// Errors, permissions and disconnections invalidate continuous absence evidence.
	presenceUnavailable(){this.absent.clear();this.lastPresence=null;}

	// A reconnect preserves opt-ins but starts new presence evidence.
	disconnected(){this.presenceUnavailable();}

	// Store roster separately from commands, drafts, and general settings.
	persist(){this.store.setMeta('lurkerRoster',{channelId:this.channelId,members:[...this.members.values()].map(member=>({...member}))});}

	// Observer failures must not prevent subsequent joins or avatar cleanup.
	changed(){this.persist();try{this.onChange(this.snapshot());}catch{}}

	// Share requests across rapid remove/rejoin, with bounded positive/negative caching.
	loadAvatar(member){
		if(this.disposed||typeof this.fetchAvatar!=='function')return;
		const now=this.now();let entry=this.avatarCache.get(member.id);
		if(entry&&!entry.pending&&entry.until<=now){this.avatarCache.delete(member.id);entry=null;}
		if(!entry){
			entry={pending:true,until:0,url:'',members:new Set()};
			this.avatarCache.set(member.id,entry);this.avatarQueue.push({id:member.id,entry});
		}
		if(entry.pending){entry.members.add(member);this.drainAvatars();}
		else if(entry.url&&this.members.get(member.id)===member&&member.avatarUrl!==entry.url){member.avatarUrl=entry.url;this.changed();}
		this.trimAvatarCache();
	}

	// At most four concurrent lookups and sixty starts per minute, including failures.
	drainAvatars(){
		if(this.disposed)return;
		clearTimeout(this.avatarTimer);this.avatarTimer=null;
		const now=this.now();this.avatarCalls=this.avatarCalls.filter(at=>now>=at&&now-at<60000);
		while(this.avatarActive<4&&this.avatarQueue.length){
			if(this.avatarCalls.length>=60){
				this.avatarTimer=setTimeout(()=>this.drainAvatars(),Math.max(1,this.avatarCalls[0]+60000-now));
				this.avatarTimer.unref?.();return;
			}
			const {id,entry}=this.avatarQueue.shift();
			if(![...entry.members].some(member=>this.members.get(id)===member)){
				if(this.avatarCache.get(id)===entry)this.avatarCache.delete(id);continue;
			}
			this.avatarActive++;this.avatarCalls.push(now);
			this.fetchAvatarBounded(id).then(value=>this.finishAvatar(id,entry,avatarUrl(value)),()=>this.finishAvatar(id,entry,''));
		}
	}

	// A hung lookup releases its slot; Promise.race ignores any later transport result.
	async fetchAvatarBounded(id){
		let cancel;
		const deadline=new Promise(resolve=>{cancel=()=>resolve('');});
		const task={cancel,timer:setTimeout(cancel,AVATAR_TIMEOUT_MS)};task.timer.unref?.();this.avatarTasks.add(task);
		try{return await Promise.race([Promise.resolve().then(()=>this.disposed?'':this.fetchAvatar(id)),deadline]);}
		finally{clearTimeout(task.timer);this.avatarTasks.delete(task);}
	}

	// Late completions may update only the exact membership that requested them.
	finishAvatar(id,entry,url){
		this.avatarActive--;entry.pending=false;entry.url=url;entry.until=this.now()+(url?AVATAR_CACHE_MS:AVATAR_RETRY_MS);
		if(!this.disposed&&url){
			const member=this.members.get(id);
			if(member&&entry.members.has(member)&&member.avatarUrl!==url){member.avatarUrl=url;this.changed();}
		}
		entry.members.clear();this.trimAvatarCache();this.drainAvatars();
	}

	// Pending requests belong to capped memberships; settled cache entries are evictable.
	trimAvatarCache(){
		for(const [id,cached]of this.avatarCache){if(this.avatarCache.size<=1024)break;if(!cached.pending)this.avatarCache.delete(id);}
	}

	// Drop requests that have not started without affecting accepted in-flight callbacks.
	cancelQueuedAvatars(){
		clearTimeout(this.avatarTimer);this.avatarTimer=null;
		for(const {id,entry}of this.avatarQueue)if(this.avatarCache.get(id)===entry)this.avatarCache.delete(id);
		this.avatarQueue=[];
	}

	// Keep the persisted roster on shutdown and make pending promises inert.
	dispose(){
		this.disposed=true;this.disconnected();this.cancelQueuedAvatars();this.avatarCache.clear();
		for(const task of this.avatarTasks){clearTimeout(task.timer);task.cancel();}this.avatarTasks.clear();
	}
}

module.exports={Lurkers,DEFAULTS,normalizeSettings,avatarUrl,lurkerMessageKey};

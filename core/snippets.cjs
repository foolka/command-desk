const {randomUUID}=require('node:crypto');
const KINDS=['notes','pastes'],ACTIONS=['show','add','remove'];
const DEFAULTS={trusted:[],notes:{show:'!заметка',add:'!заметка-добавить',remove:'!заметка-удалить'},pastes:{show:'!паста',add:'!паста-добавить',remove:'!паста-удалить'}};

// Keep visible names while comparing canonical, case-insensitive lookup keys.
function title(value){
	if(typeof value!=='string'||/[\[\]\x00-\x1f\x7f\u034f\u200b\u2060\u2063]/u.test(value))throw Error('snippetTitleInvalid');
	const text=value.normalize('NFC').trim().replace(/\s+/gu,' ');
	if(!text||Array.from(text).length>80)throw Error('snippetTitleInvalid');
	return {title:text,key:text.toLowerCase()};
}

// Chat messages have a 500-code-point limit; never silently truncate stored text.
function content(value){
	if(typeof value!=='string'||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value))throw Error('snippetContentInvalid');
	const text=value.trim();
	if(!text||!text.replace(/[\s\u034f\u200b\u2060\u2063]/gu,'')||Array.from(text).length>500)throw Error('snippetContentInvalid');
	return text;
}

// Validate all six commands together so two handlers cannot claim the same trigger.
function settings(input=DEFAULTS){
	if(!input||typeof input!=='object'||Array.isArray(input))throw Error('snippetInvalid');
	if(input.trusted!==undefined&&!Array.isArray(input.trusted)&&typeof input.trusted!=='string')throw Error('snippetTrustedInvalid');
	const result={trusted:[]},seen=new Set();
	const users=Array.isArray(input.trusted)?input.trusted:typeof input.trusted==='string'?input.trusted.split(/[\s,;]+/u).filter(Boolean):[];
	if(users.length>100)throw Error('snippetTrustedInvalid');
	for(const raw of users){
		if(typeof raw!=='string')throw Error('snippetTrustedInvalid');
		const login=raw.trim().replace(/^@/,'').toLowerCase();
		if(!/^[a-z0-9_]{1,25}$/.test(login))throw Error('snippetTrustedInvalid');
		if(!result.trusted.includes(login))result.trusted.push(login);
	}
	for(const kind of KINDS){
		result[kind]={};
		for(const action of ACTIONS){
			const raw=input[kind]?.[action]??DEFAULTS[kind][action];
			if(typeof raw!=='string')throw Error('invalidTrigger');
			const command=raw.normalize('NFC').trim().toLowerCase();
			if(!/^![\p{L}\p{N}_-]{1,40}$/u.test(command))throw Error('invalidTrigger');
			if(seen.has(command))throw Error('snippetCommandConflict');
			seen.add(command);result[kind][action]=command;
		}
	}
	return result;
}

class SnippetStore{
	constructor(store){
		this.store=store;this.db=store.db;
		this.db.exec(`CREATE TABLE IF NOT EXISTS snippets(
			id TEXT PRIMARY KEY,kind TEXT NOT NULL,name_key TEXT NOT NULL,title TEXT NOT NULL,content TEXT NOT NULL,
			author TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,revision INTEGER NOT NULL,
			UNIQUE(kind,name_key));`);
	}
	settings(){return settings(this.store.meta('snippetSettings')||DEFAULTS);}
	triggers(){return KINDS.flatMap(kind=>Object.values(this.settings()[kind]));}
	list(){return this.db.prepare('SELECT id,kind,title,content,author,created_at AS createdAt,updated_at AS updatedAt,revision FROM snippets ORDER BY updated_at DESC,rowid DESC').all().map(row=>({...row}));}
	find(kind,name){const key=title(name).key;return this.list().find(row=>row.kind===kind&&title(row.title).key===key)||null;}
	snapshot(){return {settings:this.settings(),items:this.list(),drafts:this.store.meta('snippetDrafts',{})};}
	// Reject conflicts with both normal commands and the independent lurker handler.
	saveSettings(input){
		const next=settings(input),triggers=KINDS.flatMap(kind=>Object.values(next[kind]));
		if(this.store.commands().some(c=>[c.trigger,...c.aliases].some(t=>triggers.includes(t))))throw Error('snippetCommandConflict');
		const lurkers=this.store.meta('lurkerSettings');
		if(lurkers?.enabled&&triggers.includes(lurkers.command))throw Error('snippetCommandConflict');
		this.store.backup();this.store.setMeta('snippetSettings',next);return next;
	}
	// Revision checks protect edits from another writer and from chat-side deletion.
	validate(input){
		if(!input||!KINDS.includes(input.kind))throw Error('snippetInvalid');
		const named=title(input.title),text=content(input.content),all=this.list();
		const existing=input.id?all.find(row=>row.id===input.id):null;
		if(input.id&&(!existing||existing.kind!==input.kind||existing.revision!==input.revision))throw Error('snippetChanged');
		if(all.some(row=>row.kind===input.kind&&title(row.title).key===named.key&&row.id!==existing?.id))throw Error('snippetExists');
		if(!existing&&all.filter(row=>row.kind===input.kind).length>=1000)throw Error('snippetLimit');
		return {...named,content:text,existing};
	}
	save(input){
		this.validate(input);this.store.backup();this.db.exec('BEGIN IMMEDIATE');
		try{
			const value=this.validate(input),now=this.store.now(),id=value.existing?.id||randomUUID();
			if(value.existing)this.db.prepare('UPDATE snippets SET name_key=?,title=?,content=?,updated_at=?,revision=revision+1 WHERE id=?').run(value.key,value.title,value.content,now,id);
			else this.db.prepare('INSERT INTO snippets VALUES(?,?,?,?,?,?,?,?,1)').run(id,input.kind,value.key,value.title,value.content,String(input.author||'').slice(0,25),now,now);
			this.db.exec('COMMIT');return this.list().find(row=>row.id===id);
		}catch(error){this.db.exec('ROLLBACK');throw error;}
	}
	remove(input){
		const existing=this.list().find(row=>row.id===input?.id);
		if(!existing||existing.revision!==input.revision)throw Error('snippetChanged');
		this.store.backup();
		if(!this.db.prepare('DELETE FROM snippets WHERE id=? AND revision=?').run(input.id,input.revision).changes)throw Error('snippetChanged');
	}
	// Incomplete drafts are separate from the text available to chat.
	draft(input){
		if(!input||!KINDS.includes(input.kind))throw Error('snippetInvalid');
		const drafts=this.store.meta('snippetDrafts',{});
		if(input.value===null)delete drafts[input.kind];
		else{
			const v=input.value;
			if(!v||typeof v.title!=='string'||typeof v.content!=='string'||v.title.length>200||v.content.length>2000||
				(v.id!==undefined&&(typeof v.id!=='string'||v.id.length>80))||
				(v.revision!==undefined&&(!Number.isSafeInteger(v.revision)||v.revision<1)))throw Error('snippetInvalid');
			drafts[input.kind]={kind:input.kind,title:v.title,content:v.content,...(v.id?{id:v.id,revision:v.revision}:{})};
		}
		this.store.setMeta('snippetDrafts',drafts);
	}
}
module.exports={SnippetStore,KINDS,ACTIONS,DEFAULTS,settings,title,content};

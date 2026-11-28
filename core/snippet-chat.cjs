const {KINDS,ACTIONS,title,content}=require('./snippets.cjs');
const messages={
	ru:{snippetTitleInvalid:'Укажи название от 1 до 80 символов.',snippetContentInvalid:'Текст должен содержать от 1 до 500 символов.',snippetExists:'Это название уже занято. Перезапись из чата запрещена.',snippetNotFound:'Запись с таким названием не найдена.',snippetPrevious:'Сначала напиши текст отдельным сообщением, затем команду добавления.',snippetLimit:'Достигнут лимит: 1000 записей в разделе.',added:'Сохранено',removed:'Удалено'},
	uk:{snippetTitleInvalid:'Вкажи назву від 1 до 80 символів.',snippetContentInvalid:'Текст має містити від 1 до 500 символів.',snippetExists:'Ця назва вже зайнята. Перезапис із чату заборонений.',snippetNotFound:'Запис із такою назвою не знайдено.',snippetPrevious:'Спочатку напиши текст окремим повідомленням, потім команду додавання.',snippetLimit:'Досягнуто ліміту: 1000 записів у розділі.',added:'Збережено',removed:'Видалено'},
	en:{snippetTitleInvalid:'Enter a name between 1 and 80 characters.',snippetContentInvalid:'Text must contain 1 to 500 characters.',snippetExists:'That name is already taken. Chat cannot overwrite it.',snippetNotFound:'No entry with that name was found.',snippetPrevious:'Send the text as a separate message first, then use the add command.',snippetLimit:'This section has reached its 1000-entry limit.',added:'Saved',removed:'Deleted'}
};

class SnippetChat{
	constructor(store){this.store=store;this.previous=new Map();}
	reset(){this.previous.clear();}
	// Record only eligible incoming messages, scoped by broadcaster and author ID.
	observe(event,parts){
		const key=JSON.stringify([event.channelId||event.channel,event.userId]),previous=this.previous.get(key);
		this.previous.delete(key);this.previous.set(key,{text:event.text,command:parts[0]?.startsWith('!')});
		while(this.previous.size>10000)this.previous.delete(this.previous.keys().next().value);
		return previous;
	}
	match(trigger){
		if(!this.store.snippets)return null;
		const config=this.store.snippets.settings();
		for(const kind of KINDS)for(const action of ACTIONS)if(config[kind][action]===trigger)return {kind,action,trigger,id:'snippet:'+kind+':'+action,enabled:true,role:'everyone'};
		return null;
	}
	allowed(event){return !!event.channelId&&event.userId===event.channelId||this.store.snippets.settings().trusted.includes(event.login.toLowerCase());}
	// Prepare changes without writing: the shared output queue must accept the reply first.
	prepare(command,parts,event,previous,language){
		const copy=messages[language]||messages.ru,repository=this.store.snippets;
		try{
			let name=parts.slice(1).join(' ');
			if(name.startsWith('[')&&name.endsWith(']'))name=name.slice(1,-1);
			name=title(name).title;
			const found=repository.find(command.kind,name);
			if(command.action==='show'){
				if(!found)throw Error('snippetNotFound');
				return {messages:[found.content.replace(/[\r\n\t]/g,' ')]};
			}
			if(command.action==='remove'){
				if(!found)throw Error('snippetNotFound');
				return {messages:[`@${event.login}, ${copy.removed}: ${found.title}.`],commit:()=>repository.remove(found)};
			}
			if(found)throw Error('snippetExists');
			if(!previous||previous.command)throw Error('snippetPrevious');
			const input={kind:command.kind,title:name,content:content(previous.text),author:event.login};
			repository.validate(input);
			return {messages:[`@${event.login}, ${copy.added}: ${name}.`],commit:()=>repository.save(input)};
		}catch(error){if(!copy[error.message])throw error;return {messages:[`@${event.login}, ${copy[error.message]}`]};}
	}
}
module.exports={SnippetChat};

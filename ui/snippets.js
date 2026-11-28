const snippetTexts={
	ru:{notes:'Заметки',pastes:'Пасты',snippetNew:'Новая запись',snippetSearch:'Поиск по названию и тексту',snippetEmpty:'Пока нет записей',snippetTitle:'Название',snippetContent:'Текст',snippetAuthor:'Автор',snippetLocal:'В приложении',snippetAccess:'Команды и доступ',snippetTrusted:'Доверенные ники',snippetShow:'Показать',snippetAdd:'Добавить',snippetRemove:'Удалить',snippetSettingsSave:'Сохранить команды и доступ',snippetDiscard:'Отменить изменения',snippetConfirmLeave:'В этой записи есть несохранённые изменения. Перейти без сохранения?',snippetLeave:'Перейти',snippetConfirmDelete:'Удалить эту запись? Она перестанет вызываться из чата.',snippetChanged:'Запись изменена или удалена из чата. Черновик сохранён. Отмени изменения, чтобы загрузить актуальную запись.',snippetTitleInvalid:'Название должно содержать от 1 до 80 символов без квадратных скобок.',snippetContentInvalid:'Текст должен содержать от 1 до 500 символов.',snippetExists:'Название уже занято в этом разделе.',snippetInvalid:'Проверь поля записи.',snippetLimit:'В разделе уже 1000 записей.',snippetTrustedInvalid:'Укажи Twitch-ники через пробел, запятую или с новой строки. Не более 100.',snippetCommandConflict:'Команда уже занята заметками, пастами, обычной командой или люркерами.',snippetTrustedHelp:'Все шесть команд доступны только владельцу канала и этим никам. Права модератора сами по себе доступа не дают.',snippetAddHelp:'Команда добавления сохраняет предыдущее сообщение того же автора. Название можно написать в квадратных скобках. Для изменения уже сохранённого текста используй приложение.'},
	uk:{notes:'Нотатки',pastes:'Пасти',snippetNew:'Новий запис',snippetSearch:'Пошук за назвою й текстом',snippetEmpty:'Записів поки немає',snippetTitle:'Назва',snippetContent:'Текст',snippetAuthor:'Автор',snippetLocal:'У застосунку',snippetAccess:'Команди й доступ',snippetTrusted:'Довірені ніки',snippetShow:'Показати',snippetAdd:'Додати',snippetRemove:'Видалити',snippetSettingsSave:'Зберегти команди й доступ',snippetDiscard:'Скасувати зміни',snippetConfirmLeave:'Є незбережені зміни. Перейти без збереження?',snippetLeave:'Перейти',snippetConfirmDelete:'Видалити запис? Він більше не викликатиметься з чату.',snippetChanged:'Запис змінено або видалено з чату. Чернетку збережено. Скасуй зміни, щоб завантажити актуальний запис.',snippetTitleInvalid:'Назва має містити від 1 до 80 символів без квадратних дужок.',snippetContentInvalid:'Текст має містити від 1 до 500 символів.',snippetExists:'Ця назва вже зайнята в розділі.',snippetInvalid:'Перевір поля запису.',snippetLimit:'У розділі вже 1000 записів.',snippetTrustedInvalid:'Вкажи Twitch-ніки через пробіл, кому або з нового рядка. Не більше 100.',snippetCommandConflict:'Команда вже зайнята нотатками, пастами, звичайною командою або люркерами.',snippetTrustedHelp:'Усі шість команд доступні лише власнику каналу та цим нікам. Права модератора самі по собі не надають доступу.',snippetAddHelp:'Команда додавання зберігає попереднє повідомлення того самого автора. Назву можна написати у квадратних дужках. Збережений текст редагується у застосунку.'},
	en:{notes:'Notes',pastes:'Pastes',snippetNew:'New entry',snippetSearch:'Search names and text',snippetEmpty:'No entries yet',snippetTitle:'Name',snippetContent:'Text',snippetAuthor:'Author',snippetLocal:'In the app',snippetAccess:'Commands and access',snippetTrusted:'Trusted nicknames',snippetShow:'Show',snippetAdd:'Add',snippetRemove:'Delete',snippetSettingsSave:'Save commands and access',snippetDiscard:'Discard changes',snippetConfirmLeave:'This entry has unsaved changes. Leave without saving?',snippetLeave:'Leave',snippetConfirmDelete:'Delete this entry? It will no longer be available in chat.',snippetChanged:'This entry was changed or deleted in chat. Your draft is safe. Discard changes to load the current entry.',snippetTitleInvalid:'Use a name between 1 and 80 characters without square brackets.',snippetContentInvalid:'Text must contain 1 to 500 characters.',snippetExists:'That name is already used in this section.',snippetInvalid:'Check the entry fields.',snippetLimit:'This section already has 1000 entries.',snippetTrustedInvalid:'Enter up to 100 Twitch nicknames separated by spaces, commas or newlines.',snippetCommandConflict:'That command is already used by notes, pastes, ordinary commands or lurkers.',snippetTrustedHelp:'All six commands are limited to the channel owner and these nicknames. Moderator status alone does not grant access.',snippetAddHelp:'The add command saves the same author’s previous message. Names may be enclosed in square brackets. Edit saved text in the app.'}
};
for(const language of Object.keys(snippetTexts))Object.assign(dictionaries[language],snippetTexts[language]);
const snippetGuide={
	ru:{heading:'Как работают команды',access:'Все команды доступны только владельцу канала и доверенным никам из настроек ниже.',name:'[Название]',show:'Вывести сохранённый текст в чат.',add:'Сначала отправь текст обычным сообщением. Следующим своим сообщением отправь эту команду с названием. Сообщения других зрителей между ними не мешают.',remove:'Удалить запись с этим названием.',rules:'Заметки и пасты хранятся отдельно. Занятое название не перезаписывается. Изменить сохранённый текст можно в приложении. Название: до 80 символов, текст: до 500.',example:'Например: сначала отправь «Эфир завтра в 19:00», затем',exampleName:'[Расписание]',settings:'Команды можно переименовать, а доверенные ники указать в разделе «Команды и доступ».'},
	uk:{heading:'Як працюють команди',access:'Усі команди доступні лише власнику каналу та довіреним нікам із налаштувань нижче.',name:'[Назва]',show:'Вивести збережений текст у чат.',add:'Спочатку надішли текст звичайним повідомленням. Наступним своїм повідомленням надішли цю команду з назвою. Повідомлення інших глядачів між ними не заважають.',remove:'Видалити запис із цією назвою.',rules:'Нотатки й пасти зберігаються окремо. Зайнята назва не перезаписується. Змінити збережений текст можна в застосунку. Назва: до 80 символів, текст: до 500.',example:'Наприклад: спочатку надішли «Ефір завтра о 19:00», потім',exampleName:'[Розклад]',settings:'Змінити команди й указати довірені ніки можна в розділі «Команди й доступ».'},
	en:{heading:'Command guide',access:'All commands are limited to the channel owner and the trusted nicknames configured below.',name:'[Name]',show:'Post the saved text in chat.',add:'Send the text as a normal chat message first. In your next message, send this command with a name. Messages from other viewers in between do not interfere.',remove:'Delete the entry with this name.',rules:'Notes and pastes are stored separately. Existing names cannot be overwritten from chat. Edit saved text in the app. Names: up to 80 characters; text: up to 500.',example:'Example: send “Stream tomorrow at 19:00”, then',exampleName:'[Schedule]',settings:'Rename commands and set trusted nicknames under “Commands and access”.'}
};
const snippetEditors={};
let snippetConfig=null,snippetWrite=Promise.resolve(),snippetListSignature='';

// Persist incomplete text separately; saving a draft never publishes it to chat.
function persistSnippet(kind){
	const value=structuredClone(snippetEditors[kind].value);
	snippetWrite=snippetWrite.then(()=>call('snippetDraft',{kind,value}));
	const pending=snippetWrite;snippetWrite=snippetWrite.catch(()=>{});return pending;
}

// Keep one independent draft per section across navigation and restarts.
function snippetEditor(kind){
	if(!snippetEditors[kind]){
		const saved=state.snippets.drafts[kind],first=state.snippets.items.find(item=>item.kind===kind);
		snippetEditors[kind]={value:structuredClone(saved||first||{kind,title:'',content:''}),dirty:!!saved,query:''};
	}
	return snippetEditors[kind];
}

// Render the list and editor with the app's existing controls and confirmation dialog.
function renderSnippets(){
	const editor=snippetEditor(view),value=editor.value;
	snippetConfig??=structuredClone(state.snippets.settings);
	$('#main').innerHTML=`
		<div class="b-snippets">
			<aside class="b-snippets__sidebar">
				<div class="section-title"><h2>${t(view)}</h2><span data-snippet-count></span></div>
				<button type="button" class="primary" data-snippet-action="new">${icon('plus')}${t('snippetNew')}</button>
				<input class="b-snippets__input" data-snippet-search aria-label="${esc(t('snippetSearch'))}" placeholder="${esc(t('snippetSearch'))}" value="${esc(editor.query)}">
				<ul class="b-snippets__list" data-snippet-list></ul>
			</aside>
			<div class="b-snippets__main">
				<form class="b-snippets__form" id="snippet-form">
					<div class="b-snippets__heading"><h2>${t(value.id?'snippetTitle':'snippetNew')}</h2><div class="tools">
						<button type="button" class="icon" data-snippet-action="discard" title="${t('snippetDiscard')}" aria-label="${t('snippetDiscard')}">${icon('undo-2')}</button>
						<button type="button" class="icon" data-snippet-action="delete" ${value.id?'':'disabled'} title="${t('snippetRemove')}" aria-label="${t('snippetRemove')}">${icon('trash-2')}</button>
					</div></div>
					<div class="b-snippets__warning" data-snippet-remote hidden>${t('snippetChanged')}</div>
					<label class="b-snippets__field"><span>${t('snippetTitle')}</span><input class="b-snippets__input" data-snippet-field="title" value="${esc(value.title)}" required></label>
					<label class="b-snippets__field"><span>${t('snippetContent')}<span data-snippet-length></span></span><textarea class="b-snippets__text" data-snippet-field="content" rows="9" required>${esc(value.content)}</textarea></label>
					<div class="b-snippets__heading"><span class="b-snippets__meta" data-snippet-author></span><div class="tools"><span class="b-snippets__meta" data-snippet-status></span><button class="primary" type="submit">${icon('save')}${t('save')}</button></div></div>
				</form>
				<details class="b-snippets__guide" open>
					<summary class="b-snippets__summary">${icon('book-open')}${snippetGuide[state.settings.language].heading}</summary>
					<div class="b-snippets__guide-content" data-snippet-guide></div>
				</details>
				<details class="b-snippets__settings">
					<summary class="b-snippets__summary">${icon('settings-2')}${t('snippetAccess')}</summary>
					<form class="b-snippets__form" id="snippet-settings-form">
						<div class="b-snippets__commands">
							${['show','add','remove'].map((action,index)=>`
								<label class="b-snippets__field"><span>${t(['snippetShow','snippetAdd','snippetRemove'][index])}${action==='add'?help('snippetAddHelp'):''}</span><input class="b-snippets__input" data-snippet-command="${action}" value="${esc(snippetConfig[view][action])}" maxlength="41" required></label>
							`).join('\n')}
						</div>
						<label class="b-snippets__field"><span>${t('snippetTrusted')}${help('snippetTrustedHelp')}</span><textarea class="b-snippets__text" data-snippet-trusted rows="3">${esc(Array.isArray(snippetConfig.trusted)?snippetConfig.trusted.join('\n'):snippetConfig.trusted)}</textarea></label>
						<div class="b-snippets__actions"><button class="primary" type="submit">${icon('save')}${t('snippetSettingsSave')}</button></div>
					</form>
				</details>
			</div>
		</div>`;
	snippetListSignature='';refreshSnippets();
}

// Live chat changes update the list without replacing focused input or its caret.
function refreshSnippets(){
	if(!$('#snippet-form'))return;
	const editor=snippetEditor(view),value=editor.value,items=state.snippets.items.filter(item=>item.kind===view);
	const signature=JSON.stringify([items,editor.query,value.id,state.settings.language]);
	if(signature!==snippetListSignature){
		snippetListSignature=signature;
		const filtered=items.filter(item=>(item.title+' '+item.content).toLowerCase().includes(editor.query.toLowerCase()));
		$('[data-snippet-list]').innerHTML=filtered.map(item=>`
			<li class="b-snippets__item"><button type="button" class="b-snippets__row ${item.id===value.id?'b-snippets__row--active':''}" data-snippet-select="${esc(item.id)}"><strong class="b-snippets__name">${esc(item.title)}</strong><span class="b-snippets__excerpt">${esc(item.content)}</span></button></li>
		`).join('\n')||`<li class="b-snippets__empty">${t('snippetEmpty')}</li>`;
		$('[data-snippet-count]').textContent=items.length;
	}
	const saved=items.find(item=>item.id===value.id);
	$('[data-snippet-remote]').hidden=!value.id||!!saved&&saved.revision===value.revision;
	$('[data-snippet-length]').textContent=`${Array.from(value.content).length} / 500`;
	$('[data-snippet-status]').textContent=t(editor.dirty?'draft':'saved');
	$('[data-snippet-author]').textContent=saved?`${t('snippetAuthor')}: ${saved.author?'@'+saved.author:t('snippetLocal')}`:'';
	const guide=snippetGuide[state.settings.language],commands=state.snippets.settings[view];
	$('[data-snippet-guide]').innerHTML=`<div>${guide.access}</div>
		<ul class="b-snippets__help-list">${['show','add','remove'].map(action=>`
			<li class="b-snippets__help-item"><code class="b-snippets__example">${esc(commands[action])} ${esc(guide.name)}</code><div>${guide[action]}</div></li>
		`).join('\n')}</ul>
		<div>${guide.example} <code class="b-snippets__example">${esc(commands.add)} ${guide.exampleName}</code>.</div>
		<div>${guide.rules}</div><div>${guide.settings}</div>`;
}

// Confirm before leaving an edited record; switching tabs keeps each draft intact.
async function chooseSnippet(id){
	const kind=view,editor=snippetEditor(kind);
	if(id&&id===editor.value.id)return;
	if(editor.dirty&&!await confirmAction('snippetConfirmLeave','snippetLeave'))return;
	await snippetWrite;await call('snippetDraft',{kind,value:null});await refresh();
	snippetEditors[kind]={value:structuredClone(state.snippets.items.find(item=>item.id===id)||{kind,title:'',content:''}),dirty:false,query:editor.query};
	if(view===kind){renderSnippets();icons();}
}

document.addEventListener('input',event=>{
	if(!['notes','pastes'].includes(view))return;
	const field=event.target.dataset.snippetField,editor=snippetEditor(view);
	if(field){editor.value[field]=event.target.value;editor.dirty=true;refreshSnippets();void guard(()=>persistSnippet(view));}
	if(event.target.hasAttribute('data-snippet-search')){editor.query=event.target.value;refreshSnippets();}
	if(event.target.dataset.snippetCommand)snippetConfig[view][event.target.dataset.snippetCommand]=event.target.value;
	if(event.target.hasAttribute('data-snippet-trusted'))snippetConfig.trusted=event.target.value;
});

document.addEventListener('submit',event=>{
	if(!['snippet-form','snippet-settings-form'].includes(event.target.id))return;
	event.preventDefault();const kind=view;
	void guard(async()=>{
		if(event.target.id==='snippet-settings-form'){
			snippetConfig=await call('snippetSettings',snippetConfig);await refresh();toast(t('saved'));return;
		}
		const editor=snippetEditor(kind),submitted=structuredClone(editor.value);
		await snippetWrite;
		const result=await call('snippetSave',submitted);
		if(JSON.stringify(editor.value)!==JSON.stringify(submitted)){
			editor.value={...editor.value,id:result.id,revision:result.revision};await persistSnippet(kind);
		}else{editor.value=result;editor.dirty=false;}
		await refresh();if(view===kind){renderSnippets();icons();}toast(t('saved'));
	});
});

document.addEventListener('click',event=>{
	const select=event.target.closest('[data-snippet-select]'),button=event.target.closest('[data-snippet-action]');
	if(!select&&!button)return;
	void guard(async()=>{
		if(select)return chooseSnippet(select.dataset.snippetSelect);
		const action=button.dataset.snippetAction,kind=view,editor=snippetEditor(kind);
		if(action==='new')return chooseSnippet(null);
		if(action==='discard'){
			if(editor.dirty&&!await confirmAction('confirmDiscard','snippetDiscard'))return;
			editor.dirty=false;const id=editor.value.id;editor.value.id=null;return chooseSnippet(id);
		}
		if(action==='delete'&&await confirmAction('snippetConfirmDelete','snippetRemove')){
			await snippetWrite;await call('snippetRemove',editor.value);await call('snippetDraft',{kind,value:null});
			delete snippetEditors[kind];await refresh();if(view===kind){renderSnippets();icons();}
		}
	});
});

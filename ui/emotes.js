Object.assign(dictionaries.ru, {
	emoteTitle:'Смайлики', emoteInsert:'Вставить смайлик', emoteEmoji:'Эмодзи', emoteSearch:'Поиск по названию',
	emoteLoading:'Загружаю смайлики Twitch…', emoteEmpty:'Ничего не найдено', emoteOffline:'Для смайликов Twitch подключите канал.',
	emoteError:'Не удалось загрузить смайлики Twitch.', emoteRetry:'Повторить', emoteLimit:'Смайлик не поместится в сообщение из 500 символов.'
});
Object.assign(dictionaries.uk, {
	emoteTitle:'Смайлики', emoteInsert:'Вставити смайлик', emoteEmoji:'Емодзі', emoteSearch:'Пошук за назвою',
	emoteLoading:'Завантажую смайлики Twitch…', emoteEmpty:'Нічого не знайдено', emoteOffline:'Для смайликів Twitch підключіть канал.',
	emoteError:'Не вдалося завантажити смайлики Twitch.', emoteRetry:'Повторити', emoteLimit:'Смайлик не поміститься в повідомлення з 500 символів.'
});
Object.assign(dictionaries.en, {
	emoteTitle:'Emotes', emoteInsert:'Insert emote', emoteEmoji:'Emoji', emoteSearch:'Search by name',
	emoteLoading:'Loading Twitch emotes…', emoteEmpty:'No matches', emoteOffline:'Connect your channel to use Twitch emotes.',
	emoteError:'Could not load Twitch emotes.', emoteRetry:'Retry', emoteLimit:'This emote would exceed the 500-character message limit.'
});

const chatEmoji = [
	'😀','😃','😁','😆','😂','🤣','😊','🥰','😍','😘','😜','🤪','😎','🤓','🤔','🙃',
	'😏','😅','😬','😳','🥺','😭','😱','😡','🤯','🥳','😴','😈','🤡','💀','👀','🫡',
	'👋','👍','👎','👏','🙌','🤝','🙏','💪','✌️','🤘','🫶','❤️','🧡','💛','💚','💜',
	'🔥','✨','⭐','💥','💯','🎉','🎁','🎮','🎲','🏆','👑','📢','🔔','🎵','⚡','🚀'
];
let emoteCatalog = [], emoteExpires = 0, emoteRequest;

// Keep the picker button outside the label so it never submits the form.
function emoteField(key, content, tip = '', counter = '') {
	return `
		<div class="b-emote-field">
			<label>
				<span class="b-emote-field__title">${esc(t(key))}${tip ? help(tip) : ''}${counter}</span>
				${content}
			</label>
			<button
				class="b-emote-field__open js-emotes-open"
				type="button"
				aria-haspopup="dialog"
				title="${t('emoteInsert')}"
				aria-label="${t('emoteInsert')}: ${esc(t(key))}"
			>
				${icon('smile')}
			</button>
		</div>`;
}

// Global catalog only. Never poll Twitch from the background refresh loop.
async function loadEmotes() {
	if (Date.now() < emoteExpires) return emoteCatalog;
	if (!emoteRequest) {
		emoteRequest = call('globalEmotes').then(items => {
			emoteCatalog = items.sort((a, b) => a.name.localeCompare(b.name, 'en'));
			if (items.length) emoteExpires = Date.now() + 3600000;
			return emoteCatalog;
		}).catch(() => []).finally(() => { emoteRequest = null; });
	}
	return emoteRequest;
}

// Separate case-sensitive Twitch codes from words and variables, never from a new line.
function insertEmote(field, code, twitch) {
	const {value, selectionStart:start, selectionEnd:end} = field;
	const left = value.slice(0, start), right = value.slice(end);
	const prefix = twitch && /\S$/.test(left) ? ' ' : '';
	const suffix = twitch && /^\S/.test(right) ? ' ' : '';
	const text = prefix + code + suffix;
	const next = left + text + right;
	const lines = field.matches('[data-field="responses"], [data-prop="choices"]');
	const length = lines ? (left.split('\n').pop() + text + right.split('\n')[0]).trim().length
		: field.dataset.snippetField ? Array.from(next).length : next.length;
	if (length > 500) return false;
	field.focus({preventScroll:true});
	field.setRangeText(text, start, end, 'end');
	field.dispatchEvent(new Event('input', {bubbles:true}));
	return true;
}

// Show the code instead of a broken image if Twitch's image server is unavailable.
function emoteTile(name, id) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'b-emotes__tile';
	button.dataset.emote = name;
	button.title = name;
	button.setAttribute('aria-label', name);
	if (!id) {
		button.textContent = name;
		return button;
	}
	const image = new Image(28, 28);
	image.alt = '';
	image.loading = 'lazy';
	image.referrerPolicy = 'no-referrer';
	image.addEventListener('error', () => {
		button.classList.add('b-emotes__tile--text');
		button.textContent = name;
	}, {once:true});
	image.src = `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/${state.settings.theme}/1.0`;
	button.append(image);
	return button;
}

// A dialog belongs to one field, even if several timers or steps share the same name.
function openEmotes(field) {
	const dialog = document.createElement('dialog');
	dialog.className = 'b-emotes';
	dialog.setAttribute('aria-labelledby', 'emotes-title');
	dialog.innerHTML = `
		<div class="section-title">
			<h2 id="emotes-title">${t('emoteTitle')}</h2>
			${iconButton('closeEmotes', 'x', 'close')}
		</div>
		<div class="b-emotes__modes">
			<button type="button" class="b-emotes__mode" data-emotes-mode="twitch">Twitch</button>
			<button type="button" class="b-emotes__mode" data-emotes-mode="emoji">${t('emoteEmoji')}</button>
		</div>
		<input
			class="js-emotes-search"
			type="search"
			placeholder="${t('emoteSearch')}"
			aria-label="${t('emoteSearch')}"
		>
		<div class="b-emotes__grid js-emotes-grid"></div>
		<div class="b-emotes__status js-emotes-status" role="status"></div>`;
	const grid = dialog.querySelector('.js-emotes-grid');
	const search = dialog.querySelector('.js-emotes-search');
	const status = dialog.querySelector('.js-emotes-status');
	let twitch, items = [];
	// Filter locally without changing the exact code pasted into chat.
	function renderTiles() {
		const query = search.value.trim().toLowerCase();
		const matches = items.filter(item => item.name.toLowerCase().includes(query));
		grid.replaceChildren(...matches.map(item => emoteTile(item.name, item.id)));
		grid.scrollTop = 0;
		status.textContent = matches.length ? '' : t('emoteEmpty');
	}
	// A slow Twitch response must not replace the offline tab or a different editor.
	async function switchMode(mode) {
		twitch = mode === 'twitch';
		for (const button of dialog.querySelectorAll('[data-emotes-mode]')) {
			button.setAttribute('aria-pressed', String(button.dataset.emotesMode === mode));
		}
		search.hidden = !twitch;
		search.value = '';
		search.disabled = true;
		grid.replaceChildren();
		status.textContent = '';
		if (!twitch) {
			items = chatEmoji.map(name => ({name}));
			renderTiles();
			return;
		}
		if (!state.auth.user) {
			status.textContent = t('emoteOffline');
			return;
		}
		status.textContent = t('emoteLoading');
		const result = await loadEmotes();
		if (!dialog.open || !twitch) return;
		if (!result.length) {
			status.textContent = t('emoteError');
			const retry = document.createElement('button');
			retry.type = 'button';
			retry.dataset.emotesMode = 'twitch';
			retry.textContent = t('emoteRetry');
			status.append(retry);
			return;
		}
		items = result;
		search.disabled = false;
		renderTiles();
		search.focus();
	}
	search.addEventListener('input', renderTiles);
	search.addEventListener('keydown', event => {
		if (event.key === 'Enter' && !event.isComposing && grid.children.length === 1) {
			event.preventDefault();
			grid.firstElementChild.click();
		}
	});
	dialog.addEventListener('click', event => {
		const button = event.target.closest('button');
		if (!button) return;
		if (button.dataset.action === 'closeEmotes') dialog.close();
		if (button.dataset.emotesMode) void switchMode(button.dataset.emotesMode);
		if (button.dataset.emote && field.isConnected) {
			dialog.close();
			if (!insertEmote(field, button.dataset.emote, twitch)) toast(t('emoteLimit'));
		}
	});
	dialog.addEventListener('close', () => {
		dialog.remove();
		if (field.isConnected) field.focus({preventScroll:true});
	}, {once:true});
	document.body.append(dialog);
	icons();
	dialog.showModal();
	void switchMode(state.auth.user ? 'twitch' : 'emoji');
}

document.addEventListener('click', event => {
	const button = event.target.closest('.js-emotes-open');
	if (button) openEmotes(button.closest('.b-emote-field').querySelector('textarea, input'));
});

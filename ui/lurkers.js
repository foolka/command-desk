const lurkerTexts = {
	ru: {
		lurkers: 'Люркеры', lurkerOn: 'Люркеры включены', lurkerOff: 'Люркеры выключены', lurkerEnable: 'Включить люркеров', lurkerDisable: 'Выключить люркеров',
		lurkerCommand: 'Команда', lurkerAbsence: 'Убирать после отсутствия, мин.', lurkerAppearance: 'Оформление', lurkerSize: 'Аватарка, px', lurkerWidth: 'Ширина контейнера, px',
		lurkerRadius: 'Скругление, px', lurkerBorder: 'Толщина рамки, px', lurkerColor: 'Цвет рамки', lurkerStep: 'Шаг перекрытия, px', lurkerMax: 'Максимальное перекрытие, %',
		lurkerDirection: 'Заполнение', lurkerRight: 'Вправо', lurkerLeft: 'Влево', lurkerMotion: 'Анимация', lurkerEnter: 'Оцифровка, мс', lurkerExit: 'Расщепление, мс', lurkerSlide: 'Скольжение, мс',
		lurkerPreview: 'Предпросмотр', lurkerTest: 'Тестовая стопка', lurkerLive: 'Текущая стопка', lurkerAddTest: 'Добавить тестового участника', lurkerRemoveTest: 'Убрать последнего тестового участника',
		lurkerEmpty: 'Стопка пуста', lurkerRoster: 'Участники', lurkerHidden: 'Скрыто', lurkerVisible: 'На экране', lurkerTotal: 'Всего', lurkerSearch: 'Найти участника',
		lurkerRemove: 'Убрать из стопки', lurkerClear: 'Очистить стопку', lurkerConfirmClear: 'Убрать всех люркеров из стопки? Настройки останутся.',
		lurkerObs: 'Источник OBS', lurkerCopy: 'Скопировать ссылку OBS', lurkerFile: 'Показать файл источника', lurkerCopied: 'Ссылка скопирована', lurkerSetup: 'Настроить защиту OBS',
		lurkerAuto: 'Автовосстановление источника', lurkerConnected: 'Источник OBS подключён', lurkerWaiting: 'Ожидание источника OBS', lurkerUnavailable: 'Источник недоступен',
		lurkerSave: 'Сохранить оформление', lurkerUnsaved: 'Есть изменения', lurkerSaved: 'Сохранено', lurkerConnection: 'Подключение Twitch',
		lurkerCommandConflict: 'Эта команда уже используется. Измени её название или выключи обычную команду с тем же именем.',
		lurkerObsConfigure: 'Сначала настрой подключение к OBS.', lurkerTestOnly: 'В тестовом профиле настройки OBS не меняются.',
		lurkerPresenceHelp: 'Twitch показывает подключение к чату с задержкой, а не просмотр трансляции. При ошибке сети отсчёт отсутствия приостанавливается.',
		lurkerOverlapHelp: 'Старые участники скрываются только при заполнении контейнера и возвращаются, когда место освобождается.',
		lurkerDuplicateHelp: 'Повтор команды не меняет место в стопке. Любое другое сообщение убирает автора.',
		lurkerPreviewTest: 'Тест · только в приложении', lurkerPaused: 'Новые люркеры на паузе', lurkerMore: 'Показаны первые 100 совпадений',
		lurkerSettingsInvalid: 'Проверь значения настроек люркеров.'
	},
	uk: {
		lurkers: 'Люркери', lurkerOn: 'Люркери увімкнені', lurkerOff: 'Люркери вимкнені', lurkerEnable: 'Увімкнути люркерів', lurkerDisable: 'Вимкнути люркерів',
		lurkerCommand: 'Команда', lurkerAbsence: 'Прибирати після відсутності, хв', lurkerAppearance: 'Оформлення', lurkerSize: 'Аватарка, px', lurkerWidth: 'Ширина контейнера, px',
		lurkerRadius: 'Заокруглення, px', lurkerBorder: 'Товщина рамки, px', lurkerColor: 'Колір рамки', lurkerStep: 'Крок перекриття, px', lurkerMax: 'Максимальне перекриття, %',
		lurkerDirection: 'Заповнення', lurkerRight: 'Праворуч', lurkerLeft: 'Ліворуч', lurkerMotion: 'Анімація', lurkerEnter: 'Оцифрування, мс', lurkerExit: 'Розщеплення, мс', lurkerSlide: 'Ковзання, мс',
		lurkerPreview: 'Перегляд', lurkerTest: 'Тестовий стос', lurkerLive: 'Поточний стос', lurkerAddTest: 'Додати тестового учасника', lurkerRemoveTest: 'Прибрати останнього тестового учасника',
		lurkerEmpty: 'Стос порожній', lurkerRoster: 'Учасники', lurkerHidden: 'Приховано', lurkerVisible: 'На екрані', lurkerTotal: 'Усього', lurkerSearch: 'Знайти учасника',
		lurkerRemove: 'Прибрати зі стосу', lurkerClear: 'Очистити стос', lurkerConfirmClear: 'Прибрати всіх люркерів зі стосу? Налаштування залишаться.',
		lurkerObs: 'Джерело OBS', lurkerCopy: 'Скопіювати посилання OBS', lurkerFile: 'Показати файл джерела', lurkerCopied: 'Посилання скопійовано', lurkerSetup: 'Налаштувати захист OBS',
		lurkerAuto: 'Автовідновлення джерела', lurkerConnected: 'Джерело OBS підключено', lurkerWaiting: 'Очікування джерела OBS', lurkerUnavailable: 'Джерело недоступне',
		lurkerSave: 'Зберегти оформлення', lurkerUnsaved: 'Є зміни', lurkerSaved: 'Збережено', lurkerConnection: 'Підключення Twitch',
		lurkerCommandConflict: 'Ця команда вже використовується. Зміни назву або вимкни звичайну команду з такою назвою.',
		lurkerObsConfigure: 'Спочатку налаштуй підключення до OBS.', lurkerTestOnly: 'У тестовому профілі налаштування OBS не змінюються.',
		lurkerPresenceHelp: 'Twitch показує підключення до чату із затримкою, а не перегляд трансляції. При помилці мережі відлік відсутності призупиняється.',
		lurkerOverlapHelp: 'Старі учасники ховаються лише після заповнення контейнера та повертаються, коли звільняється місце.',
		lurkerDuplicateHelp: 'Повтор команди не змінює місце у стосі. Будь-яке інше повідомлення прибирає автора.',
		lurkerPreviewTest: 'Тест · лише в застосунку', lurkerPaused: 'Нові люркери на паузі', lurkerMore: 'Показано перші 100 збігів',
		lurkerSettingsInvalid: 'Перевір значення налаштувань люркерів.'
	},
	en: {
		lurkers: 'Lurkers', lurkerOn: 'Lurkers enabled', lurkerOff: 'Lurkers disabled', lurkerEnable: 'Enable lurkers', lurkerDisable: 'Disable lurkers',
		lurkerCommand: 'Command', lurkerAbsence: 'Remove after absence, min', lurkerAppearance: 'Appearance', lurkerSize: 'Avatar, px', lurkerWidth: 'Container width, px',
		lurkerRadius: 'Corner radius, px', lurkerBorder: 'Border width, px', lurkerColor: 'Border color', lurkerStep: 'Overlap step, px', lurkerMax: 'Maximum overlap, %',
		lurkerDirection: 'Fill direction', lurkerRight: 'Right', lurkerLeft: 'Left', lurkerMotion: 'Animation', lurkerEnter: 'Digitize, ms', lurkerExit: 'Dissolve, ms', lurkerSlide: 'Slide, ms',
		lurkerPreview: 'Preview', lurkerTest: 'Test stack', lurkerLive: 'Live stack', lurkerAddTest: 'Add a test participant', lurkerRemoveTest: 'Remove the newest test participant',
		lurkerEmpty: 'The stack is empty', lurkerRoster: 'Participants', lurkerHidden: 'Hidden', lurkerVisible: 'Visible', lurkerTotal: 'Total', lurkerSearch: 'Find a participant',
		lurkerRemove: 'Remove from stack', lurkerClear: 'Clear stack', lurkerConfirmClear: 'Remove all lurkers from the stack? Settings will stay unchanged.',
		lurkerObs: 'OBS source', lurkerCopy: 'Copy OBS URL', lurkerFile: 'Show source file', lurkerCopied: 'URL copied', lurkerSetup: 'Set up OBS protection',
		lurkerAuto: 'Automatic source recovery', lurkerConnected: 'OBS source connected', lurkerWaiting: 'Waiting for OBS source', lurkerUnavailable: 'Source unavailable',
		lurkerSave: 'Save appearance', lurkerUnsaved: 'Unsaved changes', lurkerSaved: 'Saved', lurkerConnection: 'Twitch connection',
		lurkerCommandConflict: 'This command is already in use. Change its name or disable the ordinary command with that name.',
		lurkerObsConfigure: 'Set up the OBS connection first.', lurkerTestOnly: 'OBS settings are not changed in a test profile.',
		lurkerPresenceHelp: 'Twitch reports chat connections with a delay, not stream viewing. Network errors suspend the absence timer.',
		lurkerOverlapHelp: 'Older participants hide only when the container is full and return when space becomes available.',
		lurkerDuplicateHelp: 'Repeating the command does not change stack order. Any other message removes its author.',
		lurkerPreviewTest: 'Test · in-app only', lurkerPaused: 'New lurkers paused', lurkerMore: 'Showing the first 100 matches',
		lurkerSettingsInvalid: 'Check the lurker settings.'
	}
};
for (const language of Object.keys(lurkerTexts)) Object.assign(dictionaries[language], lurkerTexts[language]);
let lurkerDraft = null, lurkerDirty = false, lurkerSample = null, lurkerSampleIndex = 0, lurkerQuery = '', lurkerListSignature = '', lurkerPreviewSignature = '';

// Keep settings edits separate from the live overlay until explicitly saved.
function lurkerField(key, text, min, max, step = 1) {
	return `<label class="b-lurkers__field"><span>${esc(t(text))}</span><input class="b-lurkers__input" type="number" data-lurker-field="${key}" value="${esc(lurkerDraft[key])}" min="${min}" max="${max}" step="${step}" required></label>`;
}

// Render the isolated editor without replacing it during status polling.
function renderLurkers() {
	lurkerDraft ??= structuredClone(state.lurkers.settings);
	lurkerListSignature = ''; lurkerPreviewSignature = '';
	$('#main').innerHTML = `
		<div class="b-lurkers page-scroll">
			<div class="b-lurkers__heading"><h2>${t('lurkers')}</h2><span class="b-lurkers__status" data-lurker-status></span></div>
			<button type="button" class="b-command-switch b-lurkers__switch" data-lurker-action="toggle" role="switch" aria-checked="${state.lurkers.settings.enabled}">
				${icon('power')}<span data-lurker-power></span><span class="b-command-switch__state" data-lurker-toggle-label></span>
			</button>
			<div class="b-lurkers__layout">
				<form class="b-lurkers__form" id="lurker-form">
					<section class="b-lurkers__section">
						<div class="b-lurkers__grid">
							<label class="b-lurkers__field"><span>${t('lurkerCommand')}${help('lurkerDuplicateHelp')}</span><input class="b-lurkers__input" data-lurker-field="command" value="${esc(lurkerDraft.command)}" maxlength="41" required></label>
							${lurkerField('absenceMinutes', 'lurkerAbsence', 1, 60)}
						</div>
						<div class="b-lurkers__presence"><span data-lurker-presence></span>${help('lurkerPresenceHelp')}</div>
					</section>
					<section class="b-lurkers__section">
						<h3>${t('lurkerAppearance')}</h3>
						<div class="b-lurkers__grid">
							${lurkerField('size', 'lurkerSize', 32, 192)}
							${lurkerField('width', 'lurkerWidth', 96, 1920)}
							${lurkerField('radius', 'lurkerRadius', 0, 96)}
							${lurkerField('borderWidth', 'lurkerBorder', 0, 12)}
							<label class="b-lurkers__field"><span>${t('lurkerColor')}</span><input class="b-lurkers__color" type="color" data-lurker-field="borderColor" value="${esc(lurkerDraft.borderColor)}"></label>
							<label class="b-lurkers__field"><span>${t('lurkerDirection')}</span><select data-lurker-field="direction"><option value="right" ${lurkerDraft.direction === 'right' ? 'selected' : ''}>${t('lurkerRight')}</option><option value="left" ${lurkerDraft.direction === 'left' ? 'selected' : ''}>${t('lurkerLeft')}</option></select></label>
							${lurkerField('overlapStep', 'lurkerStep', 0, 24)}
							${lurkerField('maxOverlap', 'lurkerMax', 0, 75)}
						</div>
					</section>
					<section class="b-lurkers__section">
						<h3>${t('lurkerMotion')}</h3>
						<div class="b-lurkers__grid">
							${lurkerField('enterMs', 'lurkerEnter', 200, 1600, 10)}
							${lurkerField('exitMs', 'lurkerExit', 120, 800, 10)}
							${lurkerField('slideMs', 'lurkerSlide', 100, 1200, 10)}
						</div>
					</section>
					<div class="b-lurkers__save"><span data-lurker-save-state>${t(lurkerDirty ? 'lurkerUnsaved' : 'lurkerSaved')}</span><button class="primary" type="submit">${icon('save')}${t('lurkerSave')}</button></div>
				</form>
				<div class="b-lurkers__right">
					<section class="b-lurkers__section b-lurkers__preview-section">
						<div class="b-lurkers__heading"><h3>${t('lurkerPreview')}</h3><span class="b-lurkers__preview-tag" data-lurker-preview-tag></span></div>
						<div class="b-lurkers__preview" data-lurker-preview>
							<iframe class="b-lurkers__frame" title="${esc(t('lurkerPreview'))}" sandbox="allow-scripts allow-same-origin" src="${esc(state.overlay.url)}?preview=1"></iframe>
						</div>
						<div class="b-lurkers__tools">
							<button type="button" data-lurker-action="test" aria-pressed="${!!lurkerSample}">${icon('flask-conical')}${t('lurkerTest')}</button>
							<button type="button" data-lurker-action="live" aria-pressed="${!lurkerSample}">${icon('radio')}${t('lurkerLive')}</button>
							<button type="button" class="icon" data-lurker-action="addTest" title="${t('lurkerAddTest')}" aria-label="${t('lurkerAddTest')}">${icon('user-plus')}</button>
							<button type="button" class="icon" data-lurker-action="removeTest" title="${t('lurkerRemoveTest')}" aria-label="${t('lurkerRemoveTest')}">${icon('user-minus')}</button>
						</div>
						<div class="b-lurkers__counts" data-lurker-counts></div>
					</section>
					<section class="b-lurkers__section">
						<div class="b-lurkers__heading"><h3>${t('lurkerObs')}</h3><span data-lurker-obs></span></div>
						<div class="b-lurkers__url-row"><input class="b-lurkers__url" value="${esc(state.overlay.url)}" aria-label="${t('lurkerObs')}" readonly><button type="button" class="icon" data-lurker-action="copy" title="${t('lurkerCopy')}" aria-label="${t('lurkerCopy')}">${icon('copy')}</button><button type="button" class="icon" data-lurker-action="file" title="${t('lurkerFile')}" aria-label="${t('lurkerFile')}">${icon('folder-open')}</button></div>
						<div class="b-lurkers__tools"><button type="button" data-lurker-action="obsSetup">${icon('shield-check')}${t('lurkerSetup')}</button><label class="check"><input type="checkbox" data-lurker-obs-auto>${t('lurkerAuto')}</label></div>
						<div class="b-lurkers__obs-error" data-lurker-obs-error role="status"></div>
					</section>
					<section class="b-lurkers__section">
						<div class="b-lurkers__heading"><h3>${t('lurkerRoster')}</h3><button type="button" class="icon" data-lurker-action="clear" title="${t('lurkerClear')}" aria-label="${t('lurkerClear')}">${icon('trash-2')}</button></div>
						<input class="b-lurkers__search" data-lurker-search placeholder="${t('lurkerSearch')}" aria-label="${t('lurkerSearch')}" value="${esc(lurkerQuery)}">
						<ul class="b-lurkers__members" data-lurker-members></ul>
					</section>
				</div>
			</div>
		</div>`;
	$('.b-lurkers__frame').addEventListener('load', () => sendLurkerPreview(true));
	refreshLurkers();
}

// Demo avatars are generated locally and never enter the real roster or OBS state.
function sampleLurker() {
	const n = ++lurkerSampleIndex, colors = ['#566dd5', '#cd5775', '#288f78', '#bb8238', '#8456b7', '#29799e'];
	const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 96;
	const ctx = canvas.getContext('2d'); ctx.fillStyle = colors[(n - 1) % colors.length]; ctx.fillRect(0, 0, 96, 96);
	ctx.fillStyle = '#ffffff'; ctx.font = 'bold 32px Segoe UI'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), 48, 48);
	return {id: 'test-' + n, login: 'viewer_' + n, name: 'Viewer ' + n, avatarUrl: canvas.toDataURL('image/png'), joinedAt: n};
}

// Push draft appearance only into the preview frame, never the live endpoint.
function sendLurkerPreview(force = false) {
	const frame = $('.b-lurkers__frame'); if (!frame || !lurkerDraft) return;
	const members = lurkerSample || state.lurkers.members;
	const settings = {...lurkerDraft, enabled: true};
	const signature = JSON.stringify({settings, members, viewport: frame.clientWidth});
	if (!force && signature === lurkerPreviewSignature) return;
	lurkerPreviewSignature = signature;
	frame.contentWindow.postMessage({type: 'command-desk-lurk-preview', settings, members, revision: signature.length + ':' + Date.now()}, new URL(state.overlay.url).origin);
	$('[data-lurker-preview-tag]').textContent = t(lurkerSample ? 'lurkerPreviewTest' : 'lurkerLive');
	for (const action of ['test', 'live']) $(`[data-lurker-action=${action}]`).setAttribute('aria-pressed', String(action === 'test' ? !!lurkerSample : !lurkerSample));
	$('[data-lurker-action=removeTest]').disabled = !lurkerSample?.length;
	$('[data-lurker-action=addTest]').disabled = (lurkerSample?.length || 0) >= 100;
	const layout = lurkerLayout(members, settings, frame.clientWidth);
	$('[data-lurker-counts]').textContent = `${t('lurkerTotal')}: ${members.length} · ${t('lurkerVisible')}: ${layout.visible.length} · ${t('lurkerHidden')}: ${members.length - layout.visible.length}`;
}

// Use exactly the same capacity calculation as the browser source.
function lurkerLayout(members, settings, width = Number(settings.width)) {
	return window.LurkerLayout.computeLayout(members, settings, width);
}

// Update dynamic data without stealing focus from settings or search fields.
function refreshLurkers() {
	if (!$('[data-lurker-status]')) return;
	const enabled = state.lurkers.settings.enabled;
	$('[data-lurker-power]').textContent = t(enabled ? 'lurkerOn' : 'lurkerOff');
	$('[data-lurker-toggle-label]').textContent = t(enabled ? 'lurkerDisable' : 'lurkerEnable');
	$('[data-lurker-action=toggle]').setAttribute('aria-checked', String(enabled));
	$('[data-lurker-status]').textContent = state.settings.paused ? t('lurkerPaused') : t(state.connection);
	$('[data-lurker-presence]').textContent = t(state.audienceStatus);
	$('[data-lurker-obs]').textContent = t(state.overlay.error ? 'lurkerUnavailable' : state.overlay.obsClients ? 'lurkerConnected' : 'lurkerWaiting');
	$('[data-lurker-obs-auto]').checked = !!state.obs.enabled;
	$('[data-lurker-obs-auto]').disabled = !state.obs.configured;
	$('[data-lurker-obs-error]').textContent = state.overlay.error || (state.obs.enabled ? state.obs.status : '');
	$('[data-lurker-action=clear]').disabled = !state.lurkers.members.length;
	const signature = JSON.stringify([state.lurkers.members, state.lurkers.settings, lurkerQuery, state.settings.language]);
	if (signature !== lurkerListSignature) {
		lurkerListSignature = signature;
		const list = $('[data-lurker-members]'), members = state.lurkers.members;
		const visible = new Set(lurkerLayout(members, state.lurkers.settings).visible.map(item => item.id));
		const matches = [...members].reverse().filter(member => (member.login + ' ' + member.name).toLocaleLowerCase().includes(lurkerQuery.toLocaleLowerCase()));
		list.innerHTML = matches.slice(0, 100).map(member => `
			<li class="b-lurkers__member">
				<span class="b-lurkers__avatar"><span>${esc((member.name || member.login).slice(0, 2).toUpperCase())}</span>${/^https:\/\/static-cdn\.jtvnw\.net\//.test(member.avatarUrl || '') ? `<img class="b-lurkers__avatar-image" src="${esc(member.avatarUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>
				<span class="b-lurkers__identity"><strong>${esc(member.name)}</strong><span>@${esc(member.login)}</span></span>
				<span class="b-lurkers__member-status">${t(visible.has(member.id) ? 'lurkerVisible' : 'lurkerHidden')}</span>
				<button type="button" class="icon" data-lurker-action="remove" data-lurker-id="${esc(member.id)}" title="${t('lurkerRemove')}" aria-label="${t('lurkerRemove')}">${icon('x')}</button>
			</li>`).join('') || `<li class="b-lurkers__empty">${t('lurkerEmpty')}</li>`;
		if (matches.length > 100) list.insertAdjacentHTML('beforeend', `<li class="b-lurkers__empty">${t('lurkerMore')}</li>`);
		icons();
	}
	sendLurkerPreview();
}

// Preserve partial typing; numeric validation runs on save and the renderer clamps its preview.
document.addEventListener('input', event => {
	const field = event.target;
	if (field.hasAttribute('data-lurker-search')) {lurkerQuery = field.value; refreshLurkers(); return;}
	if (!field.dataset.lurkerField) return;
	lurkerDraft[field.dataset.lurkerField] = field.type === 'number' ? Number(field.value) : field.value;
	lurkerDirty = true; $('[data-lurker-save-state]').textContent = t('lurkerUnsaved');
	sendLurkerPreview();
});

// Save settings independently of command drafts.
document.addEventListener('submit', event => {
	if (event.target.id !== 'lurker-form') return;
	event.preventDefault();
	void guard(async () => {
		const saved = await call('lurkerSettings', {...lurkerDraft, enabled: state.lurkers.settings.enabled});
		lurkerDraft = structuredClone(saved); lurkerDirty = false;
		await refresh(); renderLurkers(); icons(); toast(t('lurkerSaved'));
	});
});

// Local preview actions never invoke Twitch or alter the real stack.
document.addEventListener('click', event => {
	const button = event.target.closest('[data-lurker-action]'); if (!button) return;
	void guard(async () => {
		const action = button.dataset.lurkerAction;
		if (action === 'test') lurkerSample = Array.from({length: 8}, sampleLurker);
		if (action === 'live') lurkerSample = null;
		if (action === 'addTest') {lurkerSample ??= []; if (lurkerSample.length < 100) lurkerSample.push(sampleLurker());}
		if (action === 'removeTest') lurkerSample?.pop();
		if (['test', 'live', 'addTest', 'removeTest'].includes(action)) {sendLurkerPreview(true); return;}
		button.disabled = true;
		try {
			if (action === 'toggle') {
				await call('lurkerSettings', {...state.lurkers.settings, enabled: !state.lurkers.settings.enabled});
				await refresh(); lurkerDraft.enabled = state.lurkers.settings.enabled;
			}
			if (action === 'remove') {await call('lurkerRemove', button.dataset.lurkerId); await refresh();}
			if (action === 'clear' && await confirmAction('lurkerConfirmClear', 'lurkerClear')) {await call('lurkerClear'); await refresh();}
			if (action === 'copy') {await call('copyLurkerUrl'); toast(t('lurkerCopied'));}
			if (action === 'file') await call('openLurkerFile');
			if (action === 'obsSetup') {
				try {await call('obsSetup'); await refresh();}
				catch (error) {toast(dictionaries[state.settings.language][error.message] || error.message);}
			}
		} finally {if (button.isConnected) button.disabled = false;}
	});
});

// OBS recovery is an explicit opt-in, including after a restart.
document.addEventListener('change', event => {
	if (!event.target.hasAttribute('data-lurker-obs-auto')) return;
	void guard(async () => {try {await call('obsAuto', event.target.checked);} finally {await refresh();}});
});

document.addEventListener('error', event => {
	if (event.target.matches?.('.b-lurkers__avatar-image')) event.target.remove();
}, true);

window.addEventListener('resize', () => {
	if ($('.b-lurkers__frame')) sendLurkerPreview();
});

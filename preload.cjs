const {contextBridge,ipcRenderer}=require('electron');
const actions=['state','save','draft','create','remove','settings','preview','login','openLogin','cancelLogin','logout','export','import','clearHistory','openProfile','backup','tray'];
actions.push('taskbarStatus','taskbarPin');
actions.push('examples','enabled','saveTimer','removeTimer','announcementSettings','timerDraft','timerEnabled','reorder','selectCommand');
actions.push('lurkerSettings','lurkerRemove','lurkerClear','copyLurkerUrl','openLurkerFile','obsSetup','obsAuto');
actions.push('snippetSave','snippetRemove','snippetSettings','snippetDraft');
actions.push('globalEmotes');
contextBridge.exposeInMainWorld('desk',Object.fromEntries(actions.map(name=>[name,data=>ipcRenderer.invoke('desk:'+name,data)])));

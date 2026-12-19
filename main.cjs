const {app,BrowserWindow,ipcMain,dialog,shell,safeStorage,Tray,Menu,nativeTheme,clipboard}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {Store,selectProfile,atomic}=require('./core/store.cjs');
const {TwitchAuth}=require('./core/twitch-auth.cjs');
const {Twitch}=require('./core/twitch.cjs');
const {BOTS,normalize}=require('./core/model.cjs');
const {Lurkers}=require('./core/lurkers.cjs');
const {Overlay}=require('./core/lurker-overlay.cjs');
const {ObsRecovery}=require('./core/obs-control.cjs');
const {prepareObs}=require('./core/obs-setup.cjs');
const {examples}=require('./core/examples.cjs');
const test=process.argv.includes('--test-mode'),startTray=process.argv.includes('--start-tray');
let startupError;
try{app.setPath('userData',selectProfile(path.join(app.getPath('appData'),'CommandDesk'),test,process.env.COMMAND_DESK_TEST_DATA));}catch(e){startupError=e;}
app.setAppUserModelId('com.fermionaplay.commanddesk');
const primary=startupError?true:app.requestSingleInstanceLock();if(!primary)app.quit();
const root=app.getPath('userData'),uiUrl=pathToFileURL(path.join(__dirname,'ui/index.html')).href;
let win,tray,store,auth,twitch,lurkers,overlay,recovery,closing=false,readyToQuit=false;
function secretSave(name,value){
  if(!safeStorage.isEncryptionAvailable())throw Error('secureStorage');
  atomic(path.join(root,name),safeStorage.encryptString(JSON.stringify(value)));
}
function secretLoad(name){const file=path.join(root,name);if(!fs.existsSync(file))return null;try{return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));}catch{throw Error('secureStorage');}}
function state(){return {version:app.getVersion(),settings:store.settings(),commands:store.commands(),draft:store.meta('draft'),drafts:store.drafts(),selectedCommand:store.meta('selectedCommand'),history:store.history(),
  lurkers:lurkers.snapshot(),overlay:overlay.view(),obs:recovery.view(),snippets:store.snippets.snapshot(),
  announcements:store.meta('announcements',[]),announcementSettings:twitch.announcements.settings(),timerDraft:store.meta('timerDraft'),live:twitch.live,
  auth:{...auth.view(),message:undefined},connection:twitch.status,
  audience:twitch.engine.audience.candidates(new Set([...BOTS,...store.settings().excluded,auth.saved?.user.login||'']),'',true),
  audienceStatus:twitch.engine.audience.status(),audienceUpdatedAt:twitch.engine.audience.updatedAt,
  queue:twitch.queue.length,dataPath:root,test};}
function show(){if(win&&!win.isDestroyed()){win.show();if(win.isMinimized())win.restore();win.focus();win.webContents.focus();}}
function theme(){nativeTheme.themeSource=store.settings().theme;win?.setBackgroundColor(store.settings().theme==='dark'?'#191c20':'#f5f7f8');}
// Keep a visual command separate from ordinary response workflows.
function assertLurkerCommand(input){
  const command=normalize(input),settings=lurkers.settings();
  if(command.enabled&&settings.enabled&&[command.trigger,...command.aliases].includes(settings.command))throw Error('lurkerCommandConflict');
  return command;
}
app.on('second-instance',show);
app.whenReady().then(async()=>{
  if(!primary)return;if(startupError)throw startupError;
  store=new Store(root,Date.now,{starter:!test});store.backup();
  auth=new TwitchAuth({saved:secretLoad('auth.bin'),pending:secretLoad('pending-auth.bin'),save:v=>secretSave('auth.bin',v),savePending:v=>secretSave('pending-auth.bin',v)});
  lurkers=new Lurkers({store,fetchAvatar:async id=>{
    if(test||!twitch) return '';
    return twitch.fetchAvatar(id);
  }});
  if(auth.saved?.user?.id)lurkers.setChannel(auth.saved.user.id);
  twitch=new Twitch({auth,store,test,lurkers});
  overlay=new Overlay({store,lurkers,...(test?{port:0}:{})});
  await overlay.start().catch(()=>{});
  recovery=new ObsRecovery({overlay,store,config:test?null:secretLoad('obs-control.bin')});
  win=new BrowserWindow({width:1400,height:920,minWidth:940,minHeight:680,title:'Command Desk',icon:path.join(__dirname,'assets/icon.ico'),show:false,autoHideMenuBar:true,
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.on('focus',()=>win.webContents.focus());
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  require('./core/taskbar.cjs').attachTaskbar({app,shell,ipcMain,win,test,name:'Command Desk',appId:'com.fermionaplay.commanddesk'});
  win.webContents.on('will-navigate',(e,url)=>{if(url!==uiUrl)e.preventDefault();});
  win.webContents.session.setPermissionRequestHandler((_,__,cb)=>cb(false));
  const actions={
    state:()=>state(),
    globalEmotes:()=>twitch.globalEmotes(),
    snippetSave:input=>{const result=store.snippets.save(input);store.snippets.draft({kind:input.kind,value:null});return result;},
    snippetRemove:input=>store.snippets.remove(input),
    snippetSettings:input=>store.snippets.saveSettings(input),
    snippetDraft:input=>store.snippets.draft(input),
    save:input=>{const result=store.save(assertLurkerCommand(input));store.clearDraft(result.id);return result;},
    reorder:ids=>store.reorder(ids),
    draft:input=>store.saveDraft(input),
    selectCommand:id=>{store.selectDraft(id);return state();},
    create:kind=>{const c=(examples(store.settings().language).find(e=>e.key===kind)||examples(store.settings().language)[0]).command;c.enabled=false;const base=c.trigger;let n=2;while(store.commands().some(x=>[x.trigger,...x.aliases].includes(c.trigger)))c.trigger=base+n++;return store.save(c);},
    examples:()=>store.addExamples(),
    enabled:input=>{const found=store.commands().find(c=>c.id===input.id);if(found)assertLurkerCommand({...found,enabled:input.enabled});const c=store.setEnabled(input);if(!c.enabled)twitch.queue=twitch.queue.filter(item=>item.command!==c.trigger);return c;},
    saveTimer:input=>store.saveTimer(input),
    timerDraft:input=>{
      if(input&&(JSON.stringify(input).length>200000||!Array.isArray(input.timers)||input.timers.length>100))throw Error('tooLong');
      store.setMeta('timerDraft',input);
    },
    timerEnabled:({id,enabled})=>{
      const timer=store.meta('announcements',[]).find(value=>value.id===id);if(!timer)throw Error('notFound');
      return store.saveTimer({...timer,enabled:!!enabled});
    },
    removeTimer:id=>store.removeTimer(id),
    announcementSettings:input=>store.saveAnnouncementSettings(input),
    remove:id=>store.remove(id),
    settings:input=>{store.saveSettings(input);if(input.paused)twitch.queue=[];theme();return store.settings();},
    preview:({command,message,user,names})=>{
      if(typeof message!=='string'||message.length>1000||typeof user!=='string'||user.length>25||!Array.isArray(names)||names.length>100)throw Error('invalidPreview');
      return twitch.engine.preview(command,{text:message,userId:'preview-author',login:user.toLowerCase(),name:user,channel:'my_channel'},names.map(n=>String(n).slice(0,25)));
    },
    login:async()=>{await auth.start(require('./twitch-client.json').clientId);return auth.view();},
    openLogin:()=>{const url=auth.view().pending?.url;if(url)return shell.openExternal(url);},
    cancelLogin:()=>auth.cancel(),
    logout:()=>{twitch.stop();lurkers.clear();auth.logout();},
    export:async()=>{const r=await dialog.showSaveDialog(win,{defaultPath:'Command-Desk-commands.json',filters:[{name:'JSON',extensions:['json']}]});if(!r.canceled)atomic(r.filePath,JSON.stringify({version:1,commands:store.commands()},null,2));},
    import:async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});if(r.canceled)return;if(fs.statSync(r.filePaths[0]).size>5000000)throw Error('tooLong');const value=JSON.parse(fs.readFileSync(r.filePaths[0],'utf8'));if(Array.isArray(value?.commands))value.commands.forEach(assertLurkerCommand);store.import(value);},
    lurkerSettings:input=>lurkers.saveSettings(input),
    lurkerRemove:id=>{if(typeof id!=='string'||id.length>80)throw Error('invalidCommand');lurkers.remove(id);},
    lurkerClear:()=>lurkers.clear(),
    copyLurkerUrl:()=>clipboard.writeText(overlay.url()),
    openLurkerFile:()=>shell.showItemInFolder(overlay.file()),
    obsAuto:enabled=>{if(enabled&&!recovery.config)throw Error('lurkerObsConfigure');store.setMeta('obsAutoRecover',enabled===true);void recovery.tick();},
    obsSetup:async()=>{
      if(test)throw Error('lurkerTestOnly');
      const file=path.join(app.getPath('appData'),'obs-studio/plugin_config/obs-websocket/config.json');
      const result=prepareObs(file,{
        running:()=>/"obs64\.exe"/i.test(require('node:child_process').execFileSync('tasklist.exe',['/FI','IMAGENAME eq obs64.exe','/FO','CSV','/NH'],{encoding:'utf8',windowsHide:true})),
        backup:raw=>secretSave('obs-before-'+Date.now()+'.bin',{raw,file})
      });
      if(result.prepared)recovery.usePrepared(result.config);else await recovery.configure(result.config);
      secretSave('obs-control.bin',result.config);store.setMeta('obsAutoRecover',true);
      void recovery.tick();
    },
    clearHistory:()=>store.clearHistory(),
    openProfile:()=>shell.openPath(root),
    backup:()=>store.backup(),
    tray:()=>win.hide()
  };
  for(const [name,fn]of Object.entries(actions))ipcMain.handle('desk:'+name,async(event,data)=>{
    if(closing||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||event.senderFrame.url!==uiUrl)throw Error('Untrusted frame');
    try{return {ok:true,value:await fn(data)};}catch(e){return {ok:false,error:e.publicMessage?'authError':e.message||'operationFailed'};}
  });
  tray=new Tray(path.join(__dirname,'assets/icon.png'));tray.setToolTip('Command Desk');
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Command Desk',click:show},{label:'Exit / Выход / Вийти',click:()=>app.quit()}]));tray.on('double-click',show);
  await win.loadURL(uiUrl);theme();if(!startTray&&!test)win.show();auth.resume();if(!test){void twitch.tick();recovery.start();}
}).catch(async e=>{await dialog.showMessageBox({type:'info',title:'Command Desk',message:'Command Desk: '+e.message,detail:'Your saved data has not been replaced. / Сохранённые данные не заменены.',buttons:['OK']});app.quit();});
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',event=>{
  if(readyToQuit)return;
  event.preventDefault();if(closing)return;closing=true;
  twitch?.dispose();auth?.dispose();lurkers?.dispose();recovery?.close();
  Promise.resolve(overlay?.close()).finally(()=>{try{store?.close();}finally{tray?.destroy();readyToQuit=true;app.quit();}});
});

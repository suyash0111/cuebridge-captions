importScripts("frame-probe.js");
const mounts=new Map();
const manifestFiles=["archive-client.js","word-insight.js","caption-box.js","screen-subtitles.js","playback-audio.js","player.js","panel.js"];
async function episodeIdentity(tab,info){
  const url=new URL(tab.url||info.page);
  const safe=new URL(url.origin+url.pathname);
  for(const name of ["v","episode","episodeId","asin","id","videoId"])if(url.searchParams.has(name))safe.searchParams.set(name,url.searchParams.get(name));
  const title=(tab.title||info.title||"Video").trim();
  const material=[safe.href,title,Math.round(info.duration||0)].join("\n");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(material));
  return {id:"stream-"+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join(""),title,url:safe.href,page:info.page,duration:info.duration};
}
async function mount(tab,auto=false,requested=null){
  if(!tab?.id)throw Error("Open the extension on the tab playing the episode.");
  let frames;
  try{frames=await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},func:inspectFrame});}
  catch{try{frames=await chrome.scripting.executeScript({target:{tabId:tab.id},func:inspectFrame});}catch{return {idle:true,status:"Play a video, then click the toolbar icon on that tab."};}}
  const f=frames.filter(f=>f.result?.hasVideo).sort((a,b)=>b.result.area-a.result.area)[0];
  if(!f){
    const readable=new Set(frames.map(f=>f.result?.origin));
    const origins=[...new Set(frames.flatMap(f=>f.result?.frameSites||[]))].filter(o=>!readable.has(o));
    return {idle:true,origins,status:origins.length?"Allow access to the embedded video player.":"Play an episode, then choose Find video."};
  }
  const target={tabId:tab.id,documentIds:[f.documentId]};
  const [probe]=await chrome.scripting.executeScript({target,func:()=>{
    const v=[...document.querySelectorAll("video")].filter(v=>v.clientWidth && v.clientHeight).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
    return {title:document.title,duration:Number.isFinite(v.duration)?v.duration:0,page:location.href.split("#")[0]};
  }});
  const episode=await episodeIdentity(tab,probe.result);
  const prefs=requested||(await chrome.storage.local.get("languages")).languages||{source:"auto",target:"en"};
  const scale=(await chrome.storage.local.get("fontScale")).fontScale||1;
  await chrome.scripting.executeScript({target,func:(episode,targetLang,scale)=>{
    globalThis.cueBridgeScale=scale;globalThis.cueBridgeSidebar=true;globalThis.cueBridgeEpisode=episode;globalThis.cueBridgeTarget=targetLang;
  },args:[episode,prefs.target,scale]});
  await chrome.scripting.executeScript({target,files:manifestFiles});
  const state=await operate(target,"state");
  mounts.set(tab.id,{target,episode,identity:state.identity,prefs});
  await chrome.storage.session.set({["video-"+tab.id]:true});
  if(auto && !state.busy && (state.status==="Ready" || /unavailable|refused|denied|closed/i.test(state.audio)))
    await operate(target,"process",[prefs.source,prefs.target]);
  return {episode,state,tabId:tab.id};
}
async function operate(target,operation,args=[]){
  const [result]=await chrome.scripting.executeScript({target,func:(key,args)=>{
    const p=globalThis.cueBridgePanel;
    if(!p)throw Error("Find the video again.");
    if(key==="state")return {...p.state(),archiveError:globalThis.cueBridgeArchiveError||"",page:location.href.split("#")[0]};
    if(key==="size"){globalThis.cueBridgeScale=args[0];globalThis.cueBridgePlayer?.repaint();return p.state();}
    if(!["process","advanced","load","clear"].includes(key))throw Error("Unknown player action.");
    p[key](...args);return p.state();
  },args:[operation,args]});
  if(!result || result.result===undefined)throw Error("The episode changed. Find the video again.");
  return result.result;
}
// Serialize requests on a reusable native process. Each native response belongs to one request.
let libraryPort, waiting, queue=Promise.resolve(),idleClose;
function nativeRequest(data){
  const send=()=>new Promise((resolve,reject)=>{
    clearTimeout(idleClose);
    if(!libraryPort){
      libraryPort=chrome.runtime.connectNative("local.cuebridge.caption_engine");
      libraryPort.onMessage.addListener(msg=>{
        const pending=waiting;waiting=null;
        if(msg.type==="error")pending?.reject(Error(msg.value));else pending?.resolve(msg.value);
      });
      libraryPort.onDisconnect.addListener(port=>{
        const reason=chrome.runtime.lastError?.message||"The local library disconnected.";
        if(port===libraryPort){libraryPort=null;waiting?.reject(Error(reason));waiting=null;}
      });
    }
    waiting={resolve,reject};
    try{libraryPort.postMessage({command:"library",...data});}catch(e){waiting=null;reject(e);}
  }).finally(()=>{idleClose=setTimeout(()=>{if(!waiting){libraryPort?.disconnect();libraryPort=null;}},15000);});
  const result=queue.then(send,send);queue=result.catch(()=>{});return result;
}
chrome.action.onClicked.addListener(tab=>{
  if(chrome.sidePanel){
    chrome.sidePanel.open({windowId:tab.windowId}).catch(()=>{});
  }
  mount(tab,true).catch(()=>{});
});
chrome.tabs.onRemoved.addListener(id=>{mounts.delete(id);chrome.storage.session.remove("video-"+id);});
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  const entry=mounts.get(id);
  if(!entry || change.status!=="complete" || !tab.url?.startsWith("https://www.youtube.com/watch"))return;
  if(new URL(tab.url).searchParams.get("v")!==new URL(entry.episode.url).searchParams.get("v"))return;
  operate(entry.target,"state").catch(()=>mount(tab,true,entry.prefs)).catch(()=>{});
});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id)return;
  if(message.type==="dashboard-youtube" && sender.tab && sender.frameId===0 && /^http:\/\/127\.0\.0\.1:\d+\//.test(sender.url||"")){
    if(!/^[\w-]{11}$/.test(message.id) || !["auto","de","en"].includes(message.source) || !["de","en"].includes(message.target))return;
    (async()=>{
      const url="https://www.youtube.com/watch?v="+message.id;
      const tab=await chrome.tabs.create({url});
      for(let i=0;i<30;i++){
        await new Promise(resolve=>setTimeout(resolve,600));
        const current=await chrome.tabs.get(tab.id);
        if(!current.url || current.url==="about:blank" || current.status!=="complete")continue;
        const watch=new URL(current.url);
        if(watch.hostname!=="www.youtube.com" || watch.searchParams.get("v")!==message.id)break;
        const found=await mount(current,true,message);
        if(found.episode)return {ok:true};
      }
      throw Error("Play the YouTube video and click the extension icon to start captions.");
    })().then(reply,e=>reply({error:e.message}));return true;
  }
  if(message.type==="archive-lines" && sender.tab){
    const entry=mounts.get(sender.tab.id);
    if(!entry || entry.episode.id!==message.id || !entry.target.documentIds.includes(sender.documentId))return;
    nativeRequest({operation:"append",id:entry.episode.id,title:entry.episode.title,url:entry.episode.url,rank:message.rank,rows:message.rows})
      .then(()=>reply({ok:true}),e=>reply({error:e.message}));return true;
  }
  if(message.type!=="sidebar" || sender.url!==chrome.runtime.getURL("sidebar.html"))return;
  (async()=>{
    if(message.action==="library")return nativeRequest({operation:"overview"});
    if(message.action==="read")return nativeRequest({operation:"read",id:message.id,offset:message.offset});
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(message.action==="find")return mount(tab);
    let entry=mounts.get(tab?.id);
    if(!entry){
      if(message.action==="state" && tab?.id){
        const previous=await chrome.storage.session.get("video-"+tab.id);
        if(previous["video-"+tab.id])return mount(tab);
      }
      return {idle:true,status:"Click the extension icon on the video tab or choose Find video."};
    }
    let state=await operate(entry.target,"state");
    if(state.identity!==entry.identity || state.page!==entry.episode.page)return mount(tab);
    if(message.action!=="state"){
      if(message.id!==entry.episode.id)throw Error("The active episode changed. Find the video again.");
      if(message.action==="size")await chrome.storage.local.set({fontScale:message.args[0]});
      if(message.action==="process")await chrome.storage.local.set({languages:{source:message.args[0],target:message.args[1]}});
      state=await operate(entry.target,message.action,message.args||[]);
    }
    return {episode:entry.episode,state,tabId:tab.id};
  })().then(reply,e=>reply({error:String(e.message||e)}));return true;
});

globalThis.cueBridgeMountPanel = () => {
const videoPlayer=globalThis.cueBridgePlayer;
if(!videoPlayer) throw Error("Open a video and try again.");
if(globalThis.cueBridgePanel?.identity===videoPlayer.identity){
  if(!globalThis.cueBridgeSidebar)globalThis.cueBridgePanel.show();
  return;
}
globalThis.cueBridgePanel?.remove();
const host=document.createElement("div");
host.setAttribute("data-cuebridge-panel","");
host.style.cssText="all:initial!important;position:fixed!important;top:12px!important;right:12px!important;z-index:2147483647!important;display:block!important";
const ui=host.attachShadow({mode:"open"});
const css=new CSSStyleSheet();
css.replaceSync(`:host{color-scheme:dark}section{box-sizing:border-box;width:min(370px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;padding:18px;border:1px solid #95b09a;border-radius:10px;background:#eef3eb;color:#1f2924;box-shadow:0 8px 38px #0009;font:14px/1.5 system-ui,sans-serif;text-align:left}header{display:flex;align-items:center;justify-content:space-between}h2{margin:0;color:#254a39;font:800 18px system-ui}label{display:block;margin:12px 0 4px}select,button,input{box-sizing:border-box;font:inherit;color:inherit}button,select,input::file-selector-button{background:#fffef9;color:#1f2924;border:1px solid #b1bfb3;border-radius:5px;padding:5px 10px;cursor:pointer}button:disabled,input:disabled{opacity:.55}#prepare{display:block;margin:12px 0;background:#22563f;color:white;font-weight:700}input{width:100%}p{margin:8px 0}#status{color:#385447;white-space:pre-line}summary{cursor:pointer}details{margin:12px 0}button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid #397857}`);
ui.adoptedStyleSheets=[css];
const add=(parent,tag,text,id)=>{
  const node=document.createElement(tag);if(text)node.textContent=text;if(id)node.id=id;parent.append(node);return node;
};
const panel=add(ui,"section");panel.setAttribute("aria-label","CueBridge captions");panel.setAttribute("role","dialog");
const head=add(panel,"header");add(head,"h2","CueBridge captions");const close=add(head,"button","Close","close");
const settings=add(panel,"details");add(settings,"summary","Caption settings");
const label=add(settings,"label","Audio or subtitle language");label.htmlFor="language";
const select=add(settings,"select","","language");
for(const [v,t] of [["auto","Detect from audio"],["en","English"],["de","Deutsch"]])select.add(new Option(t,v));
add(settings,"button","Restart captions","prepare");

const details=add(settings,"details");add(details,"summary","Use a matching subtitle or media file");
const subtitleLabel=add(details,"label","Timed subtitles (SRT or WebVTT)");subtitleLabel.htmlFor="srt";
const file=add(details,"input","","srt");file.type="file";file.accept=".srt,.vtt";
const mediaLabel=add(details,"label","Audio or video of the same edit and dub");mediaLabel.htmlFor="media";
const mediaFile=add(details,"input","","media");mediaFile.type="file";mediaFile.accept="audio/*,video/*,.mkv,.m4a,.flac";
add(panel,"button","Remove captions","clear");
const renderLabel=add(settings,"label","");
const renderMode=add(renderLabel,"input","","overlay");renderMode.type="checkbox";renderMode.checked=true;renderMode.style.width="auto";
renderLabel.append(" Draw subtitles over the picture");
renderMode.onchange=e=>{if(e.isTrusted)videoPlayer.setOverlay(renderMode.checked);};
const info=add(panel,"p","Ready","status");info.setAttribute("role","status");info.setAttribute("aria-live","polite");
const audioStatus=add(panel,"p","","audioStatus");audioStatus.hidden=true;
const byId=id=>ui.getElementById(id);
let removed=false,busy=false, currentEngine, stopWatching;
const status=text=>{info.textContent=text;};
function controls(){for(const id of ["prepare","clear","srt","media","language"])byId(id).disabled=busy;}
const player=(method,...args)=>videoPlayer[method](...args);
function connectEngine(onCue,onRecognized){
  const port=chrome.runtime.connect({name:"prepare-captions"});
  let pending, failure;
  function fail(reason){
    failure=new Error(reason);
    pending?.reject(failure);
    pending=null;
  }
  port.onDisconnect.addListener(()=>{
    const message=chrome.runtime.lastError?.message;
    if(!failure) fail(message || "The local engine closed before finishing.");
  });
  port.onMessage.addListener(message=>{
    if(message.type==="recognized"){onRecognized?.(message.value);return;}
    if(message.type==="cue"){try{onCue(message.value);}catch(err){fail(err.message);port.disconnect();}return;}
    if(message.type==="error"){fail(message.value);return;}
    if(message.type==="reply"){pending?.resolve(message.value);pending=null;}
  });
  return {
    request(message){
      if(failure)return Promise.reject(failure);
      return new Promise((resolve,reject)=>{
        pending={resolve,reject};
        try{port.postMessage(message);}catch(err){fail(err.message);}
      });
    },
    close(){fail("Caption preparation ended.");port.disconnect();}
  };
}
function clock(t){
  const n=Math.round(t*1000);
  return [Math.floor(n/3600000),Math.floor(n/60000)%60,Math.floor(n/1000)%60].map(x=>String(x).padStart(2,"0")).join(":")+","+String(n%1000).padStart(3,"0");
}
async function sendBlock(engine,blob){
  const data=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(",")[1]);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
  await engine.request({command:"chunk",data});
}
async function uploadAudio(engine,url){
  let response;
  try{response=await fetch(url,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});}catch{return false;}
  if(!response.ok || !response.body)return false;
  const type=(response.headers.get("content-type")||"").toLowerCase().split(";")[0];
  if (!(type.startsWith("video/") || type.startsWith("audio/") || type==="application/octet-stream" || !type) ||
      /mpegurl|dash\+xml/.test(type)) {
    await response.body.cancel();
    return false;
  }
  const reader=response.body.getReader();
  let size=0,blocks=[],length=0;
  async function flush(){
    if(!length)return;
    await sendBlock(engine,new Blob(blocks));
    blocks=[];length=0;
  }
  try{
    while(true){
      const {value,done}=await reader.read();if(done)break;
      blocks.push(value);size+=value.length;length+=value.length;
      if(length>=512*1024){await flush();status("Reading video locally: "+Math.ceil(size/1048576)+" MB");}
    }
    await flush();return size>0;
  }finally{reader.releaseLock();}
}
let stopGapAudio,stopTrackChoice,speechLanguage;
function listenForGaps(language){
  speechLanguage=language;
  if(stopGapAudio)return;
  let stopped=false,audioPort,stopCapture;
  const stop=()=>{
    stopped=true;stopCapture?.();audioPort?.close();
    if(stopGapAudio===stop)stopGapAudio=null;
  };
  stop.reset=()=>stopCapture?.reset?.();
  stopGapAudio=stop;
  (async()=>{
    try{
      let preview;
      audioPort=connectEngine(()=>{},row=>preview?.(row));
      audioStatus.hidden=false;audioStatus.textContent="Connecting to browser tab audio…";
      const warmed=audioPort.request({command:"warm"});warmed.catch(()=>{});
      if(stopped)return;
      stopCapture=player("listen",async (blob,onRecognized)=>{
        const data=typeof blob==="string"?blob:await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result.split(",")[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);
        });
        await warmed;
        const trackLanguage=player("audioLanguage");
        const spoken=speechLanguage==="auto" && ["en","de"].includes(trackLanguage)?trackLanguage:speechLanguage;
        preview=onRecognized;
        const response=await audioPort.request({command:"listen",language:spoken,interim:true,data});
        preview=null;
        if(!stopped){
          audioStatus.textContent=response.rows.length?"Live audio captions are on. Replay uses the original speech times.":response.audible?"Receiving tab audio. Waiting for recognizable speech…":"The browser supplied silent audio. Listening for speech…";
        }
        return response.rows;
      },message=>{if(!stopped){audioStatus.textContent=message+" Readable subtitles can still be translated.";stop();}});
    }catch(err){
      if(!stopped)audioStatus.textContent=err.message+" Readable subtitles can still be translated.";
      stop();
    }
  })();
}
function endPreparation(keepAudio=false){
  if(!keepAudio){stopGapAudio?.();stopGapAudio=null;audioStatus.hidden=true;}
  stopTrackChoice?.();stopTrackChoice=null;
  stopWatching?.();
  stopWatching=null;
  const engine=currentEngine;
  currentEngine=null;
  engine?.close();
}
async function prepare(localMedia){
  globalThis.cueBridgeAutoFollow=true;
  globalThis.cueBridgeAudioOnly=false;
  endPreparation();
  player("clear");
  const lang=select.value;
  let count=0, first, source,keepGaps=false;
  status("Connecting to the local caption engine…");
  const engine=connectEngine(([start,end,en,de])=>{
    if(currentEngine!==engine)return;
    player("attach",[[start,end,de,en]],count>0);
    if(count===0)first=start;
    count++;
    status("Preparing captions · "+count+" timed lines available");
  });
  currentEngine=engine;
  async function prepareRows(input,rows){
    const companions=input.other?.cues?.length ? player("trackRows",input.other) : input.otherRows||[];
    const sorted=[...companions].sort((a,b)=>a[0]-b[0]);
    const direct=[],pending=[];
    let j=0;
    for(const row of [...rows].sort((a,b)=>a[0]-b[0])){
      const [a,b,text]=row;
      while(j<sorted.length && sorted[j][0]<a-.12)j++;
      let match=null;
      for(let k=j;k<sorted.length && sorted[k][0]<=a+.12;k++){
        if(Math.abs(sorted[k][1]-b)>.12)continue;
        if(match){match=null;break;}
        match=sorted[k];
      }
      if(match)direct.push(input.language==="de"?[a,b,text,match[2]]:[a,b,match[2],text]);
      else pending.push(row);
    }
    if(direct.length){
      player("attach",direct,count>0);first??=direct[0][0];count+=direct.length;
    }
    // Translate upcoming cues first, including after a seek into an unprepared section.
    while(pending.length && currentEngine===engine){
      const now=player("position");
      const next=pending.findIndex(row=>row[1]>now);
      const batch=pending.splice(Math.max(0,next),8);
      await engine.request({command:"track",language:input.language,rows:batch});
    }
  }
  try{
    let loadedTrack;
    if(localMedia){
      source="the matching file";
      status("Reading the matching file locally…");
      for(let i=0;i<localMedia.size;i+=512*1024){
        await sendBlock(engine,localMedia.slice(i,i+512*1024));
      }
      await engine.request({command:"audio",language:lang});
    }else{
      status("Checking this video’s timed tracks and media…");
      const input=await player("input",lang);
      if(input?.rows){
        source=input.source;
        listenForGaps(lang);
        if(input.track){
          const switchToAudio=()=>{if(currentEngine===engine)followScreen(true).catch(err=>status(err.message));};
          stopTrackChoice=player("watchOff",input.track,switchToAudio);
          if(input.track.mode==="disabled"){switchToAudio();return;}
        }
        await prepareRows(input,input.rows);
        if(currentEngine!==engine)return;
        keepGaps=true;
        if(input.track)loadedTrack=input;
      }else if(input?.url){
        source="the audio";
        listenForGaps(lang);
        try{
          if(!await uploadAudio(engine,input.url)){await followScreen(true);return;}
          await engine.request({command:"audio",language:lang});
        }catch(err){if(count)throw err;await followScreen(true);return;}
      }else{
        await followScreen();
        return;
      }
    }
    status(count+" cues attached from "+source+". First cue starts at "+clock(first)+".");
    if(loadedTrack){
      const seen=new Set(loadedTrack.rows.map(row=>JSON.stringify(row)));
      const pending=[];
      let translating=false;
      stopWatching=player("watchTrack",loadedTrack.track,async rows=>{
        for(const row of rows){
          const key=JSON.stringify(row);
          if(seen.has(key))continue;
          seen.add(key);
          pending.push(row);
        }
        if(translating || !pending.length)return;
        translating=true;
        try{
          while(pending.length && currentEngine===engine){
            await prepareRows(loadedTrack,pending.splice(0));
          }
          if(currentEngine===engine)status(count+" cues attached from player track.");
        }catch(err){
          if(currentEngine===engine){endPreparation();status(err.message);}
        }finally{translating=false;}
      });
    }
  }catch(error){if(currentEngine===engine)throw error;}
  finally{if(currentEngine===engine && !stopWatching && !keepGaps)endPreparation();}
}
async function followScreen(keepAudio=false){
  const language=select.value;
  endPreparation(keepAudio);
  const engine=connectEngine(()=>{});
  currentEngine=engine;
  let surface,latest="",generation=0,working=false;
  const cache=new Map();
  async function follow(text,epoch){
    latest=text;generation=epoch;
    if(!text)return;
    if(cache.has(text)){surface.display(text,cache.get(text),epoch);return;}
    if(working)return;
    working=true;
    try{
      while(latest && !cache.has(latest) && currentEngine===engine){
        const original=latest,version=generation;
        const value=await engine.request({command:"translate",language,text:original,screen:true});
        if(currentEngine!==engine)return;
        cache.set(original,value);
        surface.display(original,value,version);
        if(latest===original && generation!==version)surface.display(original,value,generation);
        status("Following on-screen subtitles. You can close this panel.");
      }
    }catch(err){
      if(currentEngine===engine){endPreparation();status(err.message);}
    }finally{working=false;}
  }
  try{
    if(currentEngine!==engine)return;
    player("clear");
    surface=player("followScreen",follow);
    status("Looking for captions on the playing video…");
    stopWatching=()=>surface.stop();
    if(!keepAudio || !stopGapAudio)listenForGaps(language);
  }catch(err){endPreparation();throw err;}
}
function prepareAudio(){
  globalThis.cueBridgeAutoFollow=true;
  globalThis.cueBridgeAudioOnly=true;
  endPreparation(true);
  player("clear");
  stopGapAudio?.reset();
  status("Captioning from spoken audio");
  listenForGaps(select.value);
}

function parseTrack(text){
  const rows=[];
  const pattern=/^((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{3})/;
  const seconds=s=>s.replace(",",".").split(":").reduce((v,n)=>60*v+Number(n),0);
  for(const block of text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim().split(/\n[ \t]*\n/)){
    const lines=block.split("\n"),i=lines.findIndex(s=>pattern.test(s));if(i<0)continue;
    const [,a,b]=lines[i].match(pattern);const cue=lines.slice(i+1).join("\n").trim();
    if(cue) rows.push([seconds(a),seconds(b),cue.replace(/<\/?(?:i|b|u)>/gi,"")]);
  }
  if(!rows.length) throw Error("Choose an SRT or WebVTT file with timestamps.");
  return rows;
}
async function action(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){status(e.message);show();}finally{busy=false;controls();}}

function place(){(document.fullscreenElement?.tagName==="VIDEO"?document.documentElement:document.fullscreenElement||document.documentElement).append(host);}
function show(){if(removed || globalThis.cueBridgeSidebar)return;place();host.style.setProperty("display","block","important");close.focus({preventScroll:true});}
function remove(){removed=true;endPreparation();host.remove();document.removeEventListener("fullscreenchange",relocate);}
function relocate(){if(host.isConnected)place();}
document.addEventListener("fullscreenchange",relocate);
close.onclick=e=>{if(e.isTrusted)host.style.setProperty("display","none","important");};
byId("prepare").onclick=e=>{if(e.isTrusted)action(prepare);};

mediaFile.onchange=e=>{if(e.isTrusted)action(async()=>{
  const chosen=mediaFile.files[0];
  try{if(chosen)await prepare(chosen);}finally{mediaFile.value="";}
});};
file.onchange=e=>{if(e.isTrusted)action(async()=>{
  const f=file.files[0];if(!f)return;
  try{
    const next=parseTrack(await f.text());endPreparation();
    const translated=[];const engine=connectEngine(([a,b,en,de])=>translated.push([a,b,de,en]));
    currentEngine=engine;status("Preparing the matching subtitle file…");
    try{
      for(let i=0;i<next.length;i+=100)await engine.request({command:"subtitle-file",language:select.value,rows:next.slice(i,i+100)});
      const n=player("attach",translated);status(n+" timed cues attached.");
    }finally{if(currentEngine===engine)endPreparation();}
  }
  finally{file.value="";}
});};
byId("clear").onclick=e=>{if(e.isTrusted)action(async()=>{globalThis.cueBridgeAutoFollow=false;endPreparation();await player("clear");status("Captions removed.");});};
globalThis.cueBridgePanel={
  identity:videoPlayer.identity,show,remove,
  state:()=>({status:info.textContent,audio:audioStatus.hidden?"":audioStatus.textContent,busy,language:select.value,...videoPlayer.info()}),
  process(language,target,audioOnly=false){if(busy)return;select.value=language;globalThis.cueBridgeTarget=target;action(audioOnly?prepareAudio:prepare);},
  load(saved,target){if(busy)throw Error("Wait for preparation to finish.");endPreparation();globalThis.cueBridgeTarget=target;
    player("attach",saved.map(([a,b,en,de])=>[a,b,de,en]),false,false);status(saved.length+" saved cues loaded.");},
  clear(){endPreparation();globalThis.cueBridgeAutoFollow=false;player("clear");status("Captions removed.");},
  advanced(){place();host.style.setProperty("display","block","important");settings.open=true;}
};
place();host.style.setProperty("display","none","important");
if(!globalThis.cueBridgeSidebar || globalThis.cueBridgeAutoFollow)action(globalThis.cueBridgeAudioOnly?prepareAudio:prepare);
};
globalThis.cueBridgeMountPanel();
if(!globalThis.cueBridgeEpisodeTimer){
  globalThis.cueBridgeEpisodeTimer=setInterval(()=>{
    if(!globalThis.cueBridgeAutoFollow || document.hidden)return;
    const video=Array.from(document.querySelectorAll("video")).filter(v=>v.clientWidth && v.clientHeight && v.readyState && !v.paused)
      .sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
    if(!video || globalThis.cueBridgePlayer?.matches(video))return;
    globalThis.cueBridgeMountPlayer(video);
    globalThis.cueBridgeMountPanel();
  },1200);
}

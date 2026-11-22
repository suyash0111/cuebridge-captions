// Each preparation gets its own engine process and private input stream.
chrome.runtime.onConnect.addListener(client => {
  if (client.name === "cuebridge-tab-audio") return;
  if (client.name !== "prepare-captions" || client.sender?.id !== chrome.runtime.id || !client.sender.tab) {
    client.disconnect();
    return;
  }
  const engine = chrome.runtime.connectNative("local.cuebridge.caption_engine");
  client.onMessage.addListener(message => engine.postMessage(message));
  engine.onMessage.addListener(message => client.postMessage(message));
  client.onDisconnect.addListener(() => engine.disconnect());
  engine.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (reason) {
      try {client.postMessage({type:"error", value:"Local caption engine: " + reason});} catch {}
    }
    client.disconnect();
  });
});

let creatingAudioPage;
const audioClients=new Map();
async function audioPage(){
  if(!creatingAudioPage){
    creatingAudioPage=(async()=>{
      if(!(await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"]})).length){
        await chrome.offscreen.createDocument({url:"tab-sound.html",reasons:["USER_MEDIA"],justification:"Read the selected video tab’s audio and keep it audible during local transcription."});
      }
    })().finally(()=>{creatingAudioPage=null;});
  }
  return creatingAudioPage;
}
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=="cuebridge-tab-audio" || port.sender?.id!==chrome.runtime.id || !port.sender?.tab?.id)return;
  const tabId=port.sender.tab.id, key=crypto.randomUUID();
  audioClients.set(key,port);
  const close=()=>chrome.runtime.sendMessage({to:"cuebridge-audio",op:"close",key}).catch(()=>{});
  port.onDisconnect.addListener(()=>{audioClients.delete(key);close();});
  (async()=>{
    await audioPage();
    if(!audioClients.has(key))return;
    const id=await chrome.tabCapture.getMediaStreamId({targetTabId:tabId});
    if(!audioClients.has(key))return;
    const result=await chrome.runtime.sendMessage({to:"cuebridge-audio",op:"open",key,id});
    if(!audioClients.has(key)){close();return;}
    if(!result?.ok)throw Error(result?.error||"Tab audio capture could not start.");
    port.postMessage({kind:"ready"});
  })().catch(err=>{if(audioClients.has(key))port.postMessage({kind:"error",data:err.message});});
});
chrome.runtime.onMessage.addListener((m,sender)=>{
  if(sender.url!==chrome.runtime.getURL("tab-sound.html") || m.to!=="cuebridge-worker")return;
  audioClients.get(m.key)?.postMessage({kind:m.kind,data:m.data});
});
importScripts("sidebar-worker.js");

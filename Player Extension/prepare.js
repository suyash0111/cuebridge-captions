"use strict";
const element=id=>document.getElementById(id);
let tab;

function report(message, origins=[]) {
  element("status").textContent=message;
  const sites=element("sites");
  sites.replaceChildren(...origins.map(origin=>new Option(origin,origin)));
  element("embedLabel").hidden=!origins.length;
  element("allow").hidden=!origins.length;
  element("retry").hidden=false;
}

function inspectFrame() {
  const area=node=>{
    const r=node.getBoundingClientRect();
    return Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left))*
           Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top));
  };
  const videos=[...document.querySelectorAll("video")].filter(v=>v.clientWidth && v.clientHeight);
  const frameSites=[...document.querySelectorAll("iframe[src]")].filter(f=>area(f)>0)
    .map(f=>{try{return new URL(f.src);}catch{return null;}})
    .filter(url=>url && ["http:","https:"].includes(url.protocol)).map(url=>url.origin);
  return {hasVideo:videos.length>0,area:Math.max(0,...videos.map(area)),origin:location.origin,frameSites};
}

async function openPanel() {
  element("allow").hidden=true;element("embedLabel").hidden=true;element("retry").hidden=true;
  const [current]=await chrome.tabs.query({active:true,currentWindow:true});
  tab=current;
  if(!tab?.id) return report("Select the tab playing the video, then click CueBridge.");
  if(tab.url && !/^(https?|file):/.test(tab.url))
    return report("Open the video on its website and click CueBridge there. Browser settings and extension pages cannot host the caption panel.");
  let top;
  try {top=await chrome.scripting.executeScript({target:{tabId:tab.id},func:inspectFrame});}
  catch {
    if(tab.url?.startsWith("file:"))return report("Enable “Allow access to file URLs” in CueBridge’s extension settings to use this local tab, or open the file in the private studio.");
    const origin=tab.url && /^https?:/.test(tab.url)?new URL(tab.url).origin:null;
    return report("The browser denied access to this tab. Allow CueBridge on the video’s site in the browser’s extension menu, then try again.",origin?[origin]:[]);
  }
  let frames=top;
  if(!top[0]?.result?.hasVideo || top[0].result.frameSites.length) {
    try{frames=await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},func:inspectFrame});}catch{}
  }
  const playable=frames.filter(f=>f.result?.hasVideo).sort((a,b)=>b.result.area-a.result.area);
  if(!playable.length){
    const allowed=new Set(frames.map(f=>f.result?.origin));
    const sites=[...new Set(frames.flatMap(f=>f.result?.frameSites||[]))].filter(site=>!allowed.has(site));
    return report(sites.length?"The video may be in an embedded player. Choose its site and allow access, or open the video on that site directly.":"Start the video on this page, then choose Try again. For an embedded video, open its own watch page.",sites);
  }
  const frame=playable[0];
  const target={tabId:tab.id,documentIds:[frame.documentId]};
  await chrome.scripting.executeScript({target,files:["caption-box.js","screen-subtitles.js","playback-audio.js","player.js","panel.js"]});
  const [check]=await chrome.scripting.executeScript({target,func:()=>!!globalThis.cueBridgePanel});
  if(!check?.result) return report("The player changed while opening. Start the video and try again.");
  window.close();
}

function retry(){openPanel().catch(()=>report("The page changed or the browser restricted access. Click CueBridge again on the tab playing the video."));}
element("retry").onclick=retry;
element("allow").onclick=async()=>{
  try{
    const origin=new URL(element("sites").value);
    const granted=await chrome.permissions.request({origins:[origin.protocol+"//"+origin.hostname+"/*"]});
    if(granted)retry();else element("status").textContent="Access was declined. You can also open the video on its own site and click CueBridge there.";
  }catch{element("status").textContent="Use the browser’s extension menu to allow access on the video site, then choose Try again.";}
};
retry();

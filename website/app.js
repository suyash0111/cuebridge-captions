"use strict";
const el = id => document.getElementById(id);
const video = el("video");
const fullscreenTrack=video.addTextTrack("subtitles","English + Deutsch");
const services = {Netflix:"https://www.netflix.com/", "Disney+":"https://www.disneyplus.com/", "Prime Video":"https://www.primevideo.com/", YouTube:"https://www.youtube.com/"};
let mode = "local", file = null, objectUrl = "", rows = [], selectedWord = null, active = false;
let tracking = false, busyPoll = false, generation = null, unlock;
let currentCue = -1, words = [], lookupId = 0;
let fetchingVideo;

async function request(path, options) {
  const response = await fetch("/api/" + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}
function error(err) { el("status").textContent = err.message || String(err); }
function on(id, event, fn) {
  el(id).addEventListener(event, e => Promise.resolve().then(() => fn(e)).catch(error));
}
function studio() {
  el("landing").hidden = true; el("studio").hidden = false; window.scrollTo(0,0);
}
function positionCaptions(){
  const box=el("captions"),screen=el("screen"),inside=mode==="local" && !video.hidden;
  if(inside) screen.append(box); else screen.after(box);
  box.classList.toggle("on-video",inside);
  box.hidden=mode==="live";
}
function controls() {
  el("stop").hidden = !active;
  el("generate").disabled = active || !file;
  for (const id of ["file","lang","demo"]) el(id).disabled = active;
  el("download").disabled = !rows.length;
  el("deck").disabled = !words.length;
  el("saveWord").disabled = !selectedWord;
}
async function openMode(next, service) {
  fetchingVideo?.abort();
  studio();
  if (active && next !== mode) { el("status").textContent = "Stop the current session before changing source."; return; }
  mode = next;
  const live = mode === "live";
  if (live) video.pause();
  el("localTab").classList.toggle("selected", !live);
  el("liveTab").classList.toggle("selected", live);
  el("localTools").hidden = live; el("liveTools").hidden = !live;
  el("screen").hidden = live;
  el("mediaTitle").textContent = live ? (service || "Streaming") + " · synchronized subtitles" : file?.name || (video.src ? "Train announcement · sample" : "Local player");
  const link = el("serviceLink");
  el("youtubeTools").hidden = !live || (service && service!=="YouTube");
  link.hidden = !service;
  if (service) { link.href = services[service]; link.textContent = "Open " + service + " ↗"; }
  positionCaptions();
  document.querySelector("aside").hidden=live;
  document.querySelector(".workspace").classList.toggle("streaming",live);
  if (live) el("status").textContent="Open the extension on your video to prepare synchronized captions.";
  else updateCue(true);
}
function resetRows() {
  rows = []; currentCue = -1; el("transcript").replaceChildren();
  syncFullscreenTrack();
  el("gloss").textContent = "Select a subtitle word to translate it.";
  selectedWord = null; lookupId++; lines("",""); controls();
}
function setFile(input) {
  if (!input || active) return;
  tracking = false; generation = null; file = input; resetRows();
  video.pause(); video.removeAttribute("src"); video.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  const subs = /\.(srt|vtt)$/i.test(file.name);
  objectUrl = subs ? "" : URL.createObjectURL(file);
  video.hidden = subs; el("empty").hidden = !subs;
  positionCaptions();
  if (objectUrl) video.src = objectUrl;
  el("mediaTitle").textContent = file.name;
  el("status").textContent = subs ? "Choose the source language, then generate subtitles." : "Ready to generate subtitles.";
  controls();
}
async function demo(start) {
  if (active) return;
  await openMode("local"); tracking = false; file = null;
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ""; }
  resetRows(); video.hidden = false; el("empty").hidden = true;
  positionCaptions();
  const [data, clip] = await Promise.all([fetch("/demo.json").then(r=>r.json()), fetch("/sample.mp4").then(r=>r.blob())]);
  addRows(data); el("mediaTitle").textContent = "Train announcement · sample"; el("status").textContent = "Select a subtitle word for its translation.";
  objectUrl=URL.createObjectURL(clip);
  const ready = new Promise((resolve,reject)=>{
    function loaded(){video.removeEventListener("error",failed);resolve();}
    function failed(){video.removeEventListener("loadedmetadata",loaded);reject(new Error("The browser could not open the demo movie."));}
    video.addEventListener("loadedmetadata",loaded,{once:true});video.addEventListener("error",failed,{once:true});
  });
  video.src=objectUrl; await ready; video.currentTime=start;
  await video.play(); controls();
}
function timecode(t, srt=false) {
  const ms = Math.round(t * 1000);
  const parts = [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,"0"));
  return srt ? parts.join(":")+","+String(ms%1000).padStart(3,"0") : parts.slice(ms>=3600000?0:1).join(":");
}
function addRows(batch) {
  const fragment = document.createDocumentFragment();
  for (const row of batch) {
    const index = rows.push(row) - 1;
    const button = document.createElement("button"), time = document.createElement("time");
    button.className = "cue"; time.textContent = timecode(row[0]);
    button.append(time, document.createTextNode(row[2]));
    button.onclick = () => { if (!video.hidden) video.currentTime=row[0]+.01; currentCue=index; lines(row[2],row[3]); };
    fragment.append(button);
  }
  el("transcript").append(fragment); controls();
  for(const row of batch) addTimedCue(row);
  if (mode === "local" && video.hidden && rows.length && currentCue < 0) { currentCue=0; lines(rows[0][2],rows[0][3]); }
  else updateCue();
}
function updateCue(force=false) {
  if (mode !== "local" || video.hidden) return;
  const t=video.currentTime;
  let lo=0, hi=rows.length;
  while(lo<hi) { const mid=(lo+hi)>>>1; if(rows[mid][0]<=t) lo=mid+1; else hi=mid; }
  const i=lo>0 && rows[lo-1][1]>t ? lo-1 : -1;
  if (i!==currentCue || force) { currentCue=i; lines(i<0?"":rows[i][2],i<0?"":rows[i][3]); }
}
function lines(en="",de="") {
  for (const [id,lang,text] of [["english","en",en],["german","de",de]]) {
    const fragment=document.createDocumentFragment();
    for (const part of text.split(/([\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*)/u)) {
      if (/^\p{L}/u.test(part)) {
        const button=document.createElement("button"); button.className="word"; button.textContent=part;
        button.onclick=()=>lookup(part,lang).catch(error); fragment.append(button);
      } else fragment.append(part);
    }
    el(id).replaceChildren(fragment);
  }
  visibility();
}
function visibility() {
  el("english").hidden=!el("showEn").checked; el("german").hidden=!el("showDe").checked;
}
function syncFullscreenTrack() {
  fullscreenTrack.mode="hidden";
  for(const cue of Array.from(fullscreenTrack.cues || [])) fullscreenTrack.removeCue(cue);
  for(const row of rows) addTimedCue(row);
  if(document.fullscreenElement && (el("showEn").checked || el("showDe").checked)) fullscreenTrack.mode="showing";
}
function addTimedCue([start,end,en,de]){
  const escape=text=>text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const flip=el("captions").classList.contains("flip"),first=flip?"en":"de";
  const parts=[[first,flip?en:de],[flip?"de":"en",flip?de:en]];
  const text=parts.filter(([language])=>el(language==="en"?"showEn":"showDe").checked)
    .map(([language,line])=>"<c."+ (language===first?"original":"translated")+">"+escape(line)+"</c>").join("\n");
  fullscreenTrack.addCue(new VTTCue(start,end,text));
}
fullscreenTrack.mode="hidden";
fullscreenTrack.addEventListener("cuechange",()=>updateCue());
document.addEventListener("fullscreenchange",syncFullscreenTrack);
async function lookup(word,lang) {
  const id=++lookupId; selectedWord=null; controls();
  el("gloss").textContent=word+" …"; await unlock;
  const pair=await request("lookup?lang="+lang,{method:"POST",body:word});
  if(id===lookupId){selectedWord=pair;el("gloss").textContent=pair.join(" · ");controls();}
}
function download(name, data, type) {
  const url=URL.createObjectURL(new Blob([data],{type})), a=document.createElement("a");
  a.href=url; a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function begin() {
  await unlock;
  if(active) return;
  const params=new URLSearchParams({lang:el("lang").value});
  params.set("ext",file.name.split(".").pop());
  params.set("title",file.name);
  if(window.jobSettings)for(const [key,value] of Object.entries(window.jobSettings))params.set(key,value);
  active=true; tracking=false; controls();
  el("status").textContent="Reading your file locally…";
  try {
    await request("file?"+params,{method:"POST",body:file});
    resetRows(); generation=null; tracking=true;
  } catch(err) {active=false;controls();throw err;}
  await poll();
}
async function poll() {
  if(busyPoll) return; busyPoll=true;
  try {
    await unlock;
    const watching=tracking;
    const data=await request(watching?"state?after="+rows.length:"state?ping=1");
    if(!watching || !tracking) return;
    if(generation!==null && generation!==data.generation){tracking=false;active=false;controls();return;}
    generation=data.generation;
    if(data.rows.length) addRows(data.rows);
    el("status").textContent=data.status; active=data.active; controls();
    if(!active){
      tracking=false;
      document.dispatchEvent(new CustomEvent("captionjobend",{detail:{status:data.status,id:data.job_id}}));
    }
  } catch(err){error(err);} finally {busyPoll=false;}
}
on("home","click",()=>{el("landing").hidden=false;el("studio").hidden=true;video.pause();window.scrollTo(0,0);});
on("back","click",()=>el("home").click());
for(const button of document.querySelectorAll("[data-mode],[data-service],[data-demo]")) {
  button.onclick=()=> (button.hasAttribute("data-demo") ? demo(Number(button.dataset.demo)) : openMode(button.dataset.mode||"live",button.dataset.service)).catch(error);
}
on("file","change",()=>{setFile(el("file").files[0]);el("file").value="";});
for(const event of ["dragover","dragleave","drop"]) el("screen").addEventListener(event,e=>{el("screen").classList.toggle("drag",event==="dragover");if(event==="drop")setFile(e.dataTransfer.files[0]);});
for(const event of ["dragover","drop"]) document.addEventListener(event,e=>e.preventDefault());
on("generate","click",begin);
async function prepareLink(value){
  if(active) return;
  const url=new URL(value);
  if(url.protocol!=="https:" && url.origin!==location.origin) throw Error("Use an HTTPS video file URL.");
  const name=decodeURIComponent(url.pathname.split("/").pop());
  if(!/\.(mp4|webm|mov|m4v)$/i.test(name)) throw Error("Use a direct MP4 or WebM file link. For a watch page, open the player extension there.");
  fetchingVideo?.abort();
  const transfer=new AbortController();fetchingVideo=transfer;
  el("status").textContent="Reading the video before preparing subtitles…";
  let blob;
  try{
    const response=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",signal:transfer.signal});
    if(!response.ok)throw Error();
    blob=await response.blob();
  }catch{
    if(transfer.signal.aborted)return;
    throw Error("This source could not be read directly. Open its watch page and use the player extension.");
  }finally{if(fetchingVideo===transfer)fetchingVideo=null;}
  if(active || mode!=="live")return;
  await openMode("local");
  setFile(new File([blob],name,{type:blob.type}));
  video.play().catch(()=>{});
  await begin();
}
on("prepareUrl","click",()=>prepareLink(el("directUrl").value));
on("practiceHere","click",()=>prepareLink(new URL("/sample.mp4",location.href).href));
on("extensionFolder","click",()=>request("extension-folder",{method:"POST"}));
on("browserLink","click",async()=>{
  const result=await request("browser-link",{method:"POST"});
  await navigator.clipboard.writeText(result.url);
  el("copied").textContent="Paste the link into your other browser within two minutes. It works once.";
});
on("loadYoutube","click",()=>{
  let url; try {url=new URL(el("youtubeUrl").value);} catch {throw new Error("Enter a full YouTube video link.");}
  const host=url.hostname.replace(/^www\.|^m\./,"");
  const id=host==="youtu.be"?url.pathname.slice(1):host==="youtube.com"?(url.searchParams.get("v")||url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]):"";
  if(!/^[\w-]{11}$/.test(id||"")) throw new Error("Enter a link to an individual YouTube video.");
  const link=el("serviceLink");
  link.href="https://www.youtube.com/watch?v="+id;link.textContent="Watch on YouTube ↗";link.hidden=false;
  link.click();
  el("status").textContent="On YouTube, open Show transcript if available, then click the CueBridge extension.";

});
on("stop","click",async()=>{await request("stop",{method:"POST"});el("status").textContent="Stopping…";});
video.addEventListener("timeupdate",()=>updateCue());video.addEventListener("seeked",()=>updateCue(true));
video.addEventListener("error",()=>{if(objectUrl) el("status").textContent="Browser preview unavailable for this format. You can still generate and download its subtitles.";});
for(const id of ["showEn","showDe"]) on(id,"change",()=>{visibility();syncFullscreenTrack();});
on("saveWord","click",()=>{if(selectedWord && !words.some(pair=>pair.join()===selectedWord.join())) words.push(selectedWord);el("gloss").textContent=selectedWord.join(" · ")+" — saved for export";controls();});
on("deck","click",()=>download("cuebridge-anki.tsv",words.map(pair=>pair.map(s=>s.replace(/[\t\r\n]/g," ")).join("\t")).join("\n"),"text/tab-separated-values;charset=utf-8"));
on("download","click",()=>download((file?.name||"Sintel")+".en-de.srt","\uFEFF"+rows.map(([start,end,en,de],i)=>[i+1,timecode(start,true)+" --> "+timecode(end,true),en,de,""].join("\r\n")).join("\r\n"),"text/plain;charset=utf-8"));
const ticket=new URLSearchParams(location.hash.slice(1)).get("key");
history.replaceState(null,"",location.pathname);
unlock=ticket?request("unlock",{method:"POST",body:ticket}):Promise.resolve();
unlock.catch(error);setInterval(()=>poll(),1500); controls();

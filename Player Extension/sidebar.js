"use strict";
const $=id=>document.getElementById(id);
let episode=null, library={jobs:[],name:"Local viewer"}, pageNumber=0, page="player", revision=0;
async function send(action,extra={}){
  const response=await chrome.runtime.sendMessage({type:"sidebar",action,...extra});
  if(response?.error)throw Error(response.error);
  return response;
}
function report(e){$("status").textContent=e.message||String(e);}
function click(id,fn){$(id).onclick=()=>Promise.resolve().then(fn).catch(report);}
function languages(){
  $("pairLabel").textContent=$("target").value==="en"?"Deutsch → English":"English → Deutsch";
}
$("source").onchange=()=>{if($("source").value!=="auto")$("target").value=$("source").value==="de"?"en":"de";languages();};
$("target").onchange=()=>{if($("source").value===$("target").value)$("source").value=$("target").value==="de"?"en":"de";languages();};
function renderSaved(){
  const job=library.jobs.find(j=>j.id===episode?.id);
  $("load").hidden=!job;$("emptySaved").hidden=!!job;
  if(job)$("savedAt").textContent=new Date(job.created*1000).toLocaleString();
}
function display(data){
  if(!data)return;
  episode=data.episode||null;$("episode").hidden=!episode;$("idle").hidden=!!episode;
  if(episode){
    $("title").textContent=episode.title;$("status").textContent=[data.state.status,data.state.audio,data.state.archiveError].filter(Boolean).join("\n");
    $("process").disabled=$("audioOnly").disabled=$("load").disabled=!!data.state.busy;
  }else{
    $("status").textContent=data.status||"";
    if(data.origins){$("origins").replaceChildren(...data.origins.map(o=>new Option(o,o)));$("embed").hidden=!data.origins.length;}
  }
  renderSaved();
}
async function refresh(action){
  const version=++revision;
  const result=await send(action);if(version===revision)display(result);
}
async function allRows(id){
  const rows=[];
  for(;;){const chunk=await send("read",{id,offset:rows.length});rows.push(...chunk);if(chunk.length<40)return rows;}
}
async function command(action,args=[]){
  if(!episode)return;
  const version=++revision;
  const data=await send(action,{id:episode.id,args});if(version===revision)display(data);
}
click("process",()=>command("process",[$("source").value,$("target").value]));
click("audioOnly",()=>command("process",[$("source").value,$("target").value,true]));
click("advanced",()=>command("advanced"));click("clear",()=>command("clear"));
click("load",async()=>{const id=episode.id;const rows=await allRows(id);if(episode?.id===id)await command("load",[rows,$("target").value]);});
click("find",()=>refresh("find"));
$("allowSite").onclick=async()=>{
  try{const u=new URL($("origins").value);if(await chrome.permissions.request({origins:[u.protocol+"//"+u.hostname+"/*"]}))await refresh("find");}catch(e){report(e);}
};
function historyList(){
  const start=pageNumber*6,jobs=library.jobs.slice(start,start+6),list=$("jobs");list.replaceChildren();
  if(!jobs.length)list.textContent="Episodes with saved captions appear here.";
  for(const j of jobs){
    const row=document.createElement("article"),name=document.createElement("strong"),sub=document.createElement("small"),deck=document.createElement("button");
    row.className="row";name.textContent=j.title;sub.textContent="English + Deutsch · Saved cues";name.append(sub);row.append(name);
    if(j.url && /^https?:\/\//.test(j.url)){
      const a=document.createElement("a");a.textContent="Watch ↗";a.href=j.url;a.target="_blank";a.rel="noreferrer";row.append(a);
    }
    deck.textContent="Anki ↓";deck.onclick=async()=>{
      try{const rows=await allRows(j.id),flip=$("target").value==="de";const pairs=new Set(rows.map(r=>(flip?[r[2],r[3]]:[r[3],r[2]]).map(x=>x.replace(/[\t\r\n]+/g," ")).join("\t")));
        const url=URL.createObjectURL(new Blob(["#separator:Tab\n#html:false\n"+Array.from(pairs).join("\n")],{type:"text/tab-separated-values"}));
        const a=document.createElement("a");a.href=url;a.download="episode-sentences.tsv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }catch(e){deck.textContent=e.message;}
    };row.append(deck);list.append(row);
  }
  $("page").textContent="Page "+(pageNumber+1);$("prev").disabled=pageNumber===0;$("next").disabled=start+6>=library.jobs.length;
}
async function syncLibrary(){
  library=await send("library");$("profile").textContent=$("accountName").textContent=library.name;
  $("accountStats").textContent=library.jobs.length+" saved episodes";renderSaved();historyList();
}
for(const b of document.querySelectorAll("[data-page]"))b.onclick=()=>{
  page=b.dataset.page;for(const n of ["player","account","history"])$(n+"Page").hidden=n!==page;
  for(const tab of document.querySelectorAll("[data-page]"))tab.classList.toggle("selected",tab===b);
  syncLibrary().catch(report);
};
click("prev",()=>{pageNumber--;historyList();});click("next",()=>{pageNumber++;historyList();});
(async()=>{
  const prefs=(await chrome.storage.local.get("languages")).languages;
  if(prefs){$("source").value=prefs.source;$("target").value=prefs.target;}
  $("fontSize").value=String((await chrome.storage.local.get("fontScale")).fontScale||1);
  $("fontSize").onchange=()=>command("size",[Number($("fontSize").value)]).catch(report);
  languages();document.querySelector('[data-page="player"]').click();
  await refresh("state");
  let tick=0,running=false;
  setInterval(async()=>{if(document.hidden || running)return;running=true;
    try{if(page==="player")await refresh("state");if(++tick%6===0)await syncLibrary();}catch(e){report(e);}finally{running=false;}
  },1000);
})().catch(report);

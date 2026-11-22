"use strict";
(() => {
  let kind="Player", inputType="file", picked, library={jobs:[],name:"Local viewer"}, currentJob, restoredFile, deckAvailable=false;
  const languages={en:"English",de:"Deutsch"};
  const showText=(id,text)=>{el(id).textContent=text;};
  function listen(id,fn){el(id).onclick=()=>Promise.resolve().then(fn).catch(e=>{showText("dashStatus",e.message);error(e);});}
  function mark(id,on){el(id).classList.toggle("active",on);el(id).setAttribute("aria-pressed",String(on));}
  function form(){
    el("landing").classList.toggle("anki",kind==="Anki");
    el("deckMedia").hidden=el("ankiOptions").hidden=kind!=="Anki";el("drop").hidden=inputType!=="file";el("urlInput").hidden=inputType!=="url";
    mark("ankiMode",kind==="Anki");mark("playerMode",kind==="Player");mark("localSource",inputType==="file");mark("urlSource",inputType==="url");
    showText("purpose",kind==="Anki"?"Create Anki sentence cards from a media file.":"Prepare synchronized subtitles from a media file.");
    showText("startJob",inputType==="url"?"Open on YouTube ↗":kind==="Anki"?"Make cards":"Start player");
    el("startJob").disabled=active || (inputType==="file"?!picked:!el("watchUrl").value.trim());
  }
  function view(name){
    el("landing").hidden=false;el("studio").hidden=true;video.pause();
    for(const n of ["dashboard","profile","history"])el(n+"Page").hidden=name!==n;
    for(const b of document.querySelectorAll(".terminal-nav [data-view]"))b.classList.toggle("active",b.dataset.view===name);
    window.scrollTo(0,0);form();refresh().catch(e=>showText("dashStatus",e.message));
  }
  for(const button of document.querySelectorAll("[data-view]"))button.onclick=()=>view(button.dataset.view);
  el("home").addEventListener("click",()=>view("dashboard"));
  function button(text,fn){const b=document.createElement("button");b.textContent=text;b.onclick=()=>fn().catch(error);return b;}
  function list(id,entries){
    const box=el(id);box.replaceChildren();
    if(!entries.length){const p=document.createElement("p");p.textContent="Your processed media will appear here.";box.append(p);return;}
    for(const j of entries){
      const a=document.createElement("article"),d=document.createElement("div"),b=document.createElement("strong"),s=document.createElement("small");
      b.textContent=j.title;s.textContent=j.kind+" · "+new Date(j.created*1000).toLocaleDateString()+" · "+timecode(j.seconds);d.append(b,s);a.append(d);
      if(j.url && /^https?:\/\//.test(j.url)){const link=document.createElement("a");link.className="job-action";link.href=j.url;link.target="_blank";link.rel="noreferrer";link.textContent="Watch ↗";a.append(link);}
      a.append(button("Open",()=>openJob(j)));box.append(a);
    }
  }
  async function refresh(){
    await unlock;library=await request("library");
    const seconds=library.jobs.reduce((n,j)=>n+j.seconds,0);
    const duration=Math.floor(seconds/3600)+"h "+String(Math.floor(seconds/60)%60).padStart(2,"0")+"m";
    const cards=library.jobs.reduce((n,j)=>n+j.cards,0);
    for(const key of ["navTime","balanceTime","profileTime"])showText(key,duration);
    for(const key of ["navCards","balanceCards","profileCards"])showText(key,String(cards));
    if(document.activeElement!==el("displayName"))el("displayName").value=library.name;
    list("recent",library.jobs.slice(0,2));list("allJobs",library.jobs);
  }
  async function openJob(j){
    if(active){showText("dashStatus","Wait for the current job to finish.");return;}
    const saved=await request("job?id="+encodeURIComponent(j.id));
    await openMode("local");tracking=false;resetRows();file=null;video.pause();video.removeAttribute("src");video.load();
    video.hidden=true;el("empty").hidden=false;positionCaptions();addRows(saved);currentJob=j.id;deckAvailable=j.kind==="Anki";restoredFile=j.title;
    el("mediaTitle").textContent=j.title;el("sentenceDeck").hidden=false;
    showText("status","Saved transcript loaded. Choose the original media file to watch with these subtitles.");controls();
  }
  el("file").addEventListener("change",e=>{
    const f=e.target.files[0];if(!restoredFile || !f || f.name!==restoredFile)return;
    e.stopImmediatePropagation();const cues=rows.slice();restoredFile=null;setFile(f);addRows(cues);el("file").value="";
    showText("status","Saved subtitles loaded on the video timeline.");
  },true);
  function pick(f){picked=f;showText("filename",f?.name||"Upload media file");form();}
  el("dashboardFile").onchange=e=>pick(e.target.files[0]);
  el("drop").ondrop=e=>{e.preventDefault();pick(e.dataTransfer.files[0]);};
  el("watchUrl").oninput=form;
  for(const [id,k] of [["playerMode","Player"],["ankiMode","Anki"]])listen(id,()=>{kind=k;form();});
  for(const [id,k] of [["localSource","file"],["urlSource","url"]])listen(id,()=>{inputType=k;form();});
  el("source").onchange=()=>{if(el("source").value!=="auto")el("target").value=el("source").value==="de"?"en":"de";};
  el("target").onchange=()=>{if(el("source").value===el("target").value)el("source").value=el("target").value==="de"?"en":"de";};
  function order(target){
    const box=el("captions");box.classList.toggle("flip",target==="de");box.prepend(el(target==="de"?"english":"german"));
  }
  async function exportCards(){
    if(deckAvailable){
      const link=document.createElement("a");link.href="/api/deck?id="+encodeURIComponent(currentJob);link.download="CueBridge.apkg";link.click();
      showText("status","Anki deck ready. Open the .apkg file in Anki.");return;
    }
    const params=new URLSearchParams({id:currentJob,level:el("level").value,limit:el("cardCount").value,target:el("target").value});
    const cards=await request("cards?"+params);
    download("cuebridge-sentences.tsv","#separator:Tab\n#html:false\n"+cards.map(pair=>pair.map(s=>s.replace(/[\r\n\t]+/g," ")).join("\t")).join("\n"),"text/tab-separated-values;charset=utf-8");
    showText("status",cards.length+" sentence cards exported for Anki.");
  }
  listen("sentenceDeck",exportCards);
  document.addEventListener("captionjobend",async e=>{
    if(e.detail.status!=="Complete" || !e.detail.id)return;
    currentJob=e.detail.id;deckAvailable=window.jobSettings?.kind==="Anki";el("sentenceDeck").hidden=false;
    try{if(window.jobSettings?.kind==="Anki")await exportCards();await refresh();}catch(err){error(err);}
  });
  listen("startJob",async()=>{
    if(inputType==="url"){
      let u;try{u=new URL(el("watchUrl").value);}catch{throw Error("Enter a YouTube video link.");}
      const domain=u.hostname.replace(/^(www\.|m\.)/,"");
      const id=domain==="youtu.be"?u.pathname.slice(1):domain==="youtube.com"?u.searchParams.get("v")||u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1]:null;
      if(!/^[\w-]{11}$/.test(id||""))throw Error("Enter a link to an individual YouTube video.");
      const saved=library.jobs.find(j=>{
        if(!j.url)return false;
        try{const u=new URL(j.url);return u.hostname.endsWith(".youtube.com") && u.searchParams.get("v")===id;}catch{return false;}
      });
      if(saved && kind==="Anki"){
        currentJob=saved.id;deckAvailable=false;await exportCards();showText("dashStatus","Saved YouTube sentence cards exported.");return;
      }
      if(document.documentElement.dataset.cuebridgeExtension){
        document.dispatchEvent(new Event("cuebridge-open-youtube"));
        showText("dashStatus","Opening the video and preparing available English and German subtitles. Saved cues appear in History.");return;
      }
      window.open("https://www.youtube.com/watch?v="+id,"_blank","noopener,noreferrer");
      showText("dashStatus","Open the CueBridge extension on the video and choose Process episode."+ (kind==="Anki"?" Export its saved sentence cards from History.":""));return;
    }
    if(!picked)return;
    window.jobSettings={kind,focus:el("deckFocus").value,clip:el("clipType").value,level:el("level").value,limit:el("cardCount").value,target:el("target").value};
    restoredFile=null;currentJob=null;el("sentenceDeck").hidden=true;el("lang").value=el("source").value;order(el("target").value);
    await openMode("local");setFile(picked);await begin();
  });
  listen("saveProfile",async()=>{await request("profile",{method:"POST",body:el("displayName").value});await refresh();showText("profileStatus","Display name saved on this computer.");});
  function help(install){
    showText("helpTitle",install?"Install the player extension":"How it works");
    showText("helpBody",install?"In your browser’s extensions page, turn on Developer mode. Choose Load unpacked and select the Player Extension folder. If it is already installed, reload it and refresh your video tab.":"Choose a file and its spoken language. Player prepares bilingual captions on the media timeline. Anki exports sentence cards. For streaming, open the extension while your episode plays.");
    showText("helpAction",install?"Open extension folder":"Play local demo");
    listen("helpAction",async()=>{el("instructions").close();if(install){await unlock;await request("extension-folder",{method:"POST"});}else{order("en");await demo(8);}});
    el("instructions").showModal();
  }
  listen("dismiss",()=>el("instructions").close());listen("how",()=>help(false));listen("install",()=>help(true));
  view("dashboard");
})();

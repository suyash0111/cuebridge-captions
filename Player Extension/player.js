globalThis.cueBridgeMountPlayer = (selected) => {
  const visible = [...document.querySelectorAll("video")].filter(v => v.clientWidth && v.clientHeight);
  const video = selected || visible.sort((a,b) => b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
  if (!video) throw Error("Open the video on its own site, start it once, then click the extension there.");
  const previous = globalThis.cueBridgePlayer;
  if (previous?.matches(video)) return;
  previous?.dispose();
  const source = video.currentSrc;
  function titleAddress() {
    const url = new URL(location.href);
    for (const key of ["t","start","time","time_continue"]) url.searchParams.delete(key);
    return url.origin + url.pathname + url.search;
  }
  const address = titleAddress();
  const identity = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  let ourTrack, hiddenTracks = [], disposed = false;
  let overPicture=true,audioTrack,liveTrack,liveCue,screenBusy=false,screenStart=null;
  const screenRanges=[];
  const siteMask=globalThis.cueBridgePrimeMask(video);
  const pairs=new WeakMap();
  if(!globalThis.cueBridgeCueStyle){
    const style=new CSSStyleSheet();
    style.replaceSync("video::cue(.cbOriginal){color:white;font-weight:bold;background:transparent;text-shadow:0 1px 4px black}video::cue(.cbTranslation){color:#f9d785;background:transparent;text-shadow:0 1px 4px black}");
    document.adoptedStyleSheets=[...document.adoptedStyleSheets,style];globalThis.cueBridgeCueStyle=style;
  }
  const display=globalThis.cueBridgeCaptionBox("data-cuebridge-lines");
  function paint(){
    const native=document.fullscreenElement===video || document.pictureInPictureElement===video || !overPicture;
    const mode=native?"showing":"hidden";
    if(ourTrack?.cues?.length && ourTrack.mode!=="disabled" && ourTrack.mode!==mode)ourTrack.mode=mode;
    const timed=Array.from(ourTrack?.activeCues||[]);
    const audioMode=native && !screenBusy && !timed.length?"showing":"hidden";
    if(audioTrack && audioTrack.mode!==audioMode)audioTrack.mode=audioMode;
    const spoken=Array.from(audioTrack?.activeCues||[]);
    if(liveCue && (screenBusy || timed.length)){
      liveTrack.removeCue(liveCue);liveCue=null;liveTrack.mode="disabled";
    }
    const showLive=!!liveCue && !spoken.length;
    const liveMode=native && showLive?"showing":"hidden";
    if(liveCue && liveTrack.mode!==liveMode)liveTrack.mode=liveMode;
    if(native){
      const escape=text=>text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
      for(const cue of [...timed,...spoken,...Array.from(liveTrack?.activeCues||[])]){
        const pair=pairs.get(cue);if(!pair)continue;
        const [first,second]=globalThis.cueBridgeTarget==="de"?[pair[1],pair[0]]:pair;
        const clean=globalThis.cueBridgeCleanCaption;
        const text=[["cbOriginal",clean(first)],["cbTranslation",clean(second)]]
          .filter(([,line])=>line).map(([style,line])=>"<c."+style+">"+escape(line)+"</c>").join("\n");
        if(cue.text!==text)cue.text=text;
      }
    }
    siteMask.update(!native && !screenBusy && timed.length>0);
    if(native || screenBusy){display.remove();return;}
    const active=timed.length?timed:spoken.length?spoken:Array.from(liveTrack?.activeCues||[]);
    if(!active.length){display.remove();return;}
    const sources=[],translations=[];
    for(const cue of active){
      const [first,...rest]=pairs.get(cue)||cue.getCueAsHTML().textContent.split("\n");
      if(!sources.includes(first))sources.push(first);
      const translation=rest.join("\n");
      if(translation && !translations.includes(translation))translations.push(translation);
    }
    display.draw(video,sources.join("\n"),translations.join("\n"));
  }
  const resize=new ResizeObserver(paint);
  resize.observe(video);
  window.addEventListener("scroll",paint,true);
  document.addEventListener("fullscreenchange",paint);
  for(const event of ["leavepictureinpicture","enterpictureinpicture","seeked"])video.addEventListener(event,paint);
  const matches = v => !disposed && v === video && video.isConnected && video.currentSrc === source &&
    address === titleAddress();
  function requireCurrent() {
    if (!matches(video)) throw Error("The title or video changed. Open the extension again on the intended video.");
    if (document.querySelector(".html5-video-player.ad-showing")) throw Error("Wait for the advertisement to finish, then open the extension on the video.");
  }
  function clear() {
    resetScreenHistory();
    siteMask.update(false);
    display?.remove();
    if (ourTrack) {
      ourTrack.mode="hidden";
      for (const cue of Array.from(ourTrack.cues||[])) ourTrack.removeCue(cue);
      ourTrack.mode="disabled";
    }
    for (const track of hiddenTracks) if(track.mode==="hidden") track.mode="showing";
    hiddenTracks=[];
  }
  function attach(rows, append=false, archive=true) {
    requireCurrent();
    const cues = rows.map(([start,end,text,english]) => {
      if (!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start) throw Error("A subtitle timestamp is invalid.");
      const joined=english===undefined?text:text+"\n"+english;
      const cue=new VTTCue(start,end,joined.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"));
      if(english!==undefined)pairs.set(cue,[text,english]);
      return cue;
    });
    if (!cues.length) throw Error("The subtitle track has no timed cues.");
    if(archive)globalThis.cueBridgeArchive?.(video,rows.filter(r=>r[3]).map(([a,b,de,en])=>[a,b,en,de]),3);
    if (append && ourTrack?.cues?.length) {
      for (const cue of cues) ourTrack.addCue(cue);
      paint();
      return ourTrack.cues.length;
    }
    clear();
    ourTrack ||= video.addTextTrack("captions","CueBridge · English + Deutsch","mul");
    ourTrack.addEventListener("cuechange",paint);
    hiddenTracks=Array.from(video.textTracks).filter(t=>t!==ourTrack && t!==audioTrack && t.mode==="showing" && ["subtitles","captions"].includes(t.kind));
    for(const t of hiddenTracks) t.mode="hidden";
    ourTrack.mode="hidden";
    for(const cue of cues) ourTrack.addCue(cue);
    ourTrack.mode="showing";
    paint();
    return cues.length;
  }
  function showAudioTrack(track){
    audioTrack=track;
    track.addEventListener("cuechange",paint);
    function clearLive(){
      if(!liveCue)return;
      liveTrack.removeCue(liveCue);liveCue=null;liveTrack.mode="disabled";paint();
    }
    function showLive(de,en){
      if(video.paused || video.seeking || screenBusy || ourTrack?.activeCues?.length)return;
      if(!liveTrack){
        liveTrack=video.addTextTrack("captions","CueBridge · live preview","mul");
        liveTrack.addEventListener("cuechange",paint);
      }
      clearLive();
      liveTrack.mode="hidden";
      const now=video.currentTime;
      const readingTime=Math.min(3.2,Math.max(1.3,Math.max(en.length,de.length)/16));
      liveCue=new VTTCue(now,now+readingTime*video.playbackRate,"");
      pairs.set(liveCue,[de,en]);liveTrack.addCue(liveCue);paint();
    }
    return {paint,showLive,clearLive,setPair(cue,de,en,archive=true){
      pairs.set(cue,[de,en]);
      if(archive && de && en)globalThis.cueBridgeArchive?.(video,[[cue.startTime,cue.endTime,en,de]],1);
    },alreadyCaptioned(time){
      return Array.from(ourTrack?.cues||[]).some(c=>c.startTime<=time && time<c.endTime) ||
        (screenStart!==null && screenStart<=time && time<=video.currentTime) ||
        screenRanges.some(([a,b])=>a<=time && time<=b);
    },release(){
      clearLive();
      track.removeEventListener("cuechange",paint);
      if(audioTrack===track)audioTrack=null;
      paint();
    }};
  }
  function trackRows(track) {
    return Array.from(track.cues||[],cue=>[cue.startTime,cue.endTime,cue.getCueAsHTML?.().textContent||cue.text]);
  }
  function watchTrack(track,onChange) {
    let first,last,length;
    function check(){
      if(!matches(video))return;
      const cues=track.cues;
      if(!cues?.length)return;
      if(length===cues.length && first===cues[0] && last===cues[cues.length-1])return;
      length=cues.length;first=cues[0];last=cues[length-1];
      onChange(trackRows(track));
    }
    const timer=setInterval(check,1500);
    video.addEventListener("seeked",check);
    track.addEventListener("cuechange",check);
    check();
    return ()=>{
      clearInterval(timer);
      video.removeEventListener("seeked",check);
      track.removeEventListener("cuechange",check);
    };
  }
  function watchOff(track,onOff){
    function check(){if(track.mode==="disabled")onOff();}
    video.textTracks.addEventListener("change",check);
    return ()=>video.textTracks.removeEventListener("change",check);
  }
  async function input(language) {
    requireCurrent();
    const candidates=Array.from(video.textTracks).filter(t=>["subtitles","captions"].includes(t.kind) && !t.label.startsWith("CueBridge"));
    function trackLanguage(t){
      const tag=(t.language||"").toLowerCase().split(/[-_]/)[0];
      if(["en","eng"].includes(tag))return "en";
      if(["de","deu","ger"].includes(tag))return "de";
      if(/\b(Deutsch|German|deu|ger)\b/i.test(t.label))return "de";
      if(/\b(English|Englisch|eng)\b/i.test(t.label))return "en";
      if(!tag && !t.label && candidates.length===1 && language!=="auto")return language;
      return null;
    }
    const visiblePrime=globalThis.cueBridgePrimeSurface(video);
    const tracks=candidates.filter(t=>t.mode!=="disabled" && trackLanguage(t) && (t.mode==="showing" || (visiblePrime && globalThis.cueBridgePrimeText(video))) && (language==="auto"||trackLanguage(t)===language));
    const priority=t=>(visiblePrime && trackLanguage(t)==="de"?4:0)+Number(t.mode==="showing");
    tracks.sort((a,b)=>priority(b)-priority(a));
    for(const t of tracks){
      if(visiblePrime && trackLanguage(t)!=="de")return {screen:true};
      for(let i=0;i<35 && t.mode!=="disabled" && !t.cues?.length;i++) await new Promise(r=>setTimeout(r,100));
      if(t.mode==="disabled")continue;
      const rows=trackRows(t);
      if(rows.length){
        if(visiblePrime){
          const normalize=line=>line.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
          const visible=normalize(globalThis.cueBridgePrimeText(video));
          const now=video.currentTime;
          const timed=normalize(rows.filter(([a,b])=>a<=now && now<b).map(row=>row[2]).join(" "));
          if(visible && visible!==timed)return {screen:true};
        }
        const other=tracksForPair(t);
        let otherRows=[];
        if(other){
          const previous=other.mode;
          try{
            if(previous==="disabled")other.mode="hidden";
            for(let i=0;i<8 && !other.cues?.length;i++)await new Promise(r=>setTimeout(r,50));
            otherRows=trackRows(other);
          }finally{other.mode=previous;}
        }
        return {rows,otherRows,language:trackLanguage(t),source:"player track",track:t,other};
      }
    }
    function tracksForPair(t){
      const target=trackLanguage(t)==="de"?"en":"de";
      return candidates.find(track=>trackLanguage(track)===target && track.cues?.length) ||
        candidates.find(track=>trackLanguage(track)===target);
    }
    if(visiblePrime)return {screen:true};
    if(/(^|\.)youtube\.com$/.test(location.hostname)){
      const segments=[...document.querySelectorAll("ytd-transcript-segment-renderer, transcript-segment-view-model")].filter(n=>n.getClientRects().length);
      const timed=[];
      for(const segment of segments){
        const clock=segment.querySelector(".segment-timestamp,[class*='Timestamp']")?.textContent.trim();
        const text=segment.querySelector(".segment-text,[class*='SegmentText']")?.textContent.trim();
        if(text && /^\d+(?::\d{2}){1,2}$/.test(clock||"")){
          const time=clock.split(":").reduce((v,n)=>v*60+Number(n),0);
          if(timed.length && timed.at(-1)[0]===time) timed.at(-1)[1]+=" "+text;
          else timed.push([time,text]);
        }
      }
      if(timed.length){
        if(language==="auto") throw Error("Choose English or Deutsch to match the open YouTube transcript.");
        return {language, source:"visible YouTube transcript", rows:timed.map(([start,text],i)=>[start,Math.min(timed[i+1]?.[0]??start+5,start+8),text]).filter(r=>r[1]>r[0])};
      }
    }
    if(globalThis.cueBridgeFindLine(video))return {screen:true};
    if (!video.mediaKeys && !(video.audioTracks?.length>1)) {
      if (source.startsWith("blob:"+location.origin+"/")) return {url:source};
      if (/^https?:/.test(source)) {
        const url=new URL(source);
        if (url.origin===location.origin || url.protocol==="https:") return {url:source};
      }
    }
    return null;
  }
  function changed(){if(!matches(video)) dispose();}
  function resetScreenHistory(){
    screenRanges.length=0;
    screenStart=null;
  }
  function dispose(){
    clear();siteMask.release();disposed=true;
    resize.disconnect();
    ourTrack?.removeEventListener("cuechange",paint);
    liveTrack?.removeEventListener("cuechange",paint);
    window.removeEventListener("scroll",paint,true);
    document.removeEventListener("fullscreenchange",paint);
    for(const event of ["leavepictureinpicture","enterpictureinpicture","seeked"])video.removeEventListener(event,paint);
    if(globalThis.cueBridgePanel?.identity===identity) globalThis.cueBridgePanel.remove();
    for(const type of ["timeupdate","loadedmetadata","emptied","play"]) video.removeEventListener(type,changed);
    window.removeEventListener("popstate",changed);
    video.removeEventListener("seeking",resetScreenHistory);
  }
  video.addEventListener("seeking",resetScreenHistory);
  for(const type of ["timeupdate","loadedmetadata","emptied","play"]) video.addEventListener(type,changed);
  window.addEventListener("popstate",changed);
  globalThis.cueBridgePlayer={identity,matches,dispose,clear,attach,repaint:paint,input,trackRows,watchTrack,watchOff,position:()=>video.currentTime,audioLanguage:()=>Array.from(video.audioTracks||[]).find(t=>t.enabled)?.language?.split("-")[0],listen:(fn,report)=>{requireCurrent();return globalThis.cueBridgeListen(video,fn,report,showAudioTrack);},followScreen:line=>{requireCurrent();return globalThis.cueBridgeScreenSubtitles(video,line,active=>{if(active)screenStart=video.currentTime;
      else if(screenStart!==null){
        if(!video.seeking && video.currentTime>=screenStart)screenRanges.push([screenStart,video.currentTime]);
        screenStart=null;
      }
      screenBusy=active;paint();});},setOverlay:value=>{overPicture=value;paint();},info:()=>({identity,title:document.title,duration:video.duration})};
};
globalThis.cueBridgeMountPlayer();

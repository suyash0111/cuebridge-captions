(() => {
  const known = ".jw-text-track-container,.jw-captions,.vjs-text-track-display,.plyr__captions,.shaka-text-container,.ytp-caption-window-container,.bmpui-ui-subtitle-overlay,.dplayer-subtitle,.art-subtitle,.player-timedtext,.atvwebplayersdk-captions-text";
  const excluded = "button,a,input,textarea,select,svg,canvas,script,style,video,[role=button],[role=menu],[role=dialog],[aria-hidden=true],[data-cuebridge-panel],[data-cuebridge-lines],[data-cuebridge-translation]";
  function shown(el){
    return el.getClientRects().length && el.checkVisibility({opacityProperty:true,visibilityProperty:true});
  }
  function scope(video) {
    let el=video.parentElement;
    const r=video.getBoundingClientRect();
    while(el?.parentElement && el.parentElement!==document.body && el.parentElement.clientHeight<=r.height*1.6)el=el.parentElement;
    return el||document.body;
  }
  const primeText=".atvwebplayersdk-captions-text,[class*='atvwebplayersdk-captions-text-'],[data-testid='captions-text']";
  function primeSurface(video){
    return /(^|\.)primevideo\.com$/i.test(location.hostname) || !!scope(video).querySelector(primeText+",.atvwebplayersdk-captions-overlay,.atvwebplayersdk-player-container") ||
      (/(^|\.)amazon\.[a-z.]+$/i.test(location.hostname) && /\/(gp\/video|Amazon-Video|video)\//i.test(location.pathname));
  }
  globalThis.cueBridgePrimeSurface=primeSurface;
  function primeLines(video){
    const rect=video.getBoundingClientRect();
    const nodes=Array.from(scope(video).querySelectorAll(primeText)).filter(el=>{
      const b=el.getBoundingClientRect();
      return !el.closest(excluded) && shown(el) && el.innerText.trim() && b.bottom>rect.top && b.top<rect.bottom && b.left<rect.right && b.right>rect.left;
    });
    return nodes.filter(el=>!nodes.some(other=>other!==el && other.contains(el)));
  }
  function locate(video){
    if(primeSurface(video))return primeLines(video)[0]||null;
    if(/(^|\.)youtube\.com$/.test(location.hostname)){
      return Array.from(document.querySelectorAll(".ytp-caption-window-container .caption-window"))
        .find(el=>el.innerText.trim() && shown(el))||null;
    }
    const rect=video.getBoundingClientRect();
    if(!rect.width || !rect.height)return null;
    let best=null,score=0;
    function search(root){
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT,{acceptNode:el=>el.matches(excluded)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
      for(let el=walker.nextNode();el;el=walker.nextNode()){
        if(el.shadowRoot)search(el.shadowRoot);
        if(!Array.from(el.childNodes).some(n=>n.nodeType===3 && n.textContent.trim()))continue;
        const line=el.innerText?.trim();
        if(!line || line.length>800 || !/\p{L}/u.test(line) || /^(next episode|nächste folge|skip intro|skip credits|überspringen)$/i.test(line))continue;
        const range=document.createRange();range.selectNodeContents(el);
        const r=range.getBoundingClientRect();
        const x=(r.left+r.width/2-rect.left)/rect.width, y=(r.top+r.height/2-rect.top)/rect.height;
        if(!r.width || !r.height || x<.16 || x>.84 || y<.48 || y>.98 || !shown(el))continue;
        const container=el.closest(known);
        const weight=(container?3:0)+1-Math.abs(.5-x)-Math.abs(.84-y);
        if(weight>score){score=weight;best=container||el;}
      }
    }
    search(scope(video));
    return best;
  }
  globalThis.cueBridgeFindLine=locate;
  function sourceMask(){
    const hideRule=new CSSStyleSheet();
    hideRule.replaceSync("[data-cuebridge-source],[data-cuebridge-source] *{color:transparent!important;-webkit-text-fill-color:transparent!important;background:transparent!important;text-shadow:none!important;-webkit-text-stroke:0 transparent!important;}");
    const hidden=new Set(),roots=new Set();
    function conceal(items){
      for(const el of hidden)if(!items.includes(el)){el.removeAttribute("data-cuebridge-source");hidden.delete(el);}
      for(const el of items){
        if(hidden.has(el))continue;
        const root=el.getRootNode();
        if(!roots.has(root)){root.adoptedStyleSheets=[...root.adoptedStyleSheets,hideRule];roots.add(root);}
        el.setAttribute("data-cuebridge-source","");hidden.add(el);
      }
    }
    return {conceal,release(){
      conceal([]);
      for(const root of roots)root.adoptedStyleSheets=root.adoptedStyleSheets.filter(s=>s!==hideRule);
      roots.clear();
    }};
  }
  globalThis.cueBridgePrimeText=video=>primeLines(video).map(n=>n.innerText.trim()).join(" ");
  globalThis.cueBridgePrimeMask=video=>{
    const mask=sourceMask();
    let active=false;
    const sync=()=>mask.conceal(primeLines(video));
    const observer=new MutationObserver(sync);
    return {update(wanted){
      if(wanted && primeSurface(video)){
        if(!active){observer.observe(scope(video),{subtree:true,childList:true,characterData:true});active=true;}
        sync();
      }else if(active){observer.disconnect();active=false;mask.conceal([]);}
    },release(){observer.disconnect();mask.release();}};

  };
  globalThis.cueBridgeScreenSubtitles=(video,onLine,onPriority)=>{
    const display=globalThis.cueBridgeCaptionBox("data-cuebridge-translation");
    let current="",pair=null,stopped=false,priority=false,epoch=0,sourceTrack,hiddenTrack,anchor;
    let nodes=[],start=video.currentTime,last=start;
    const mask=sourceMask(),conceal=mask.conceal;
    function claim(active){if(priority!==active){priority=active;onPriority(active);}}
    function unhideTrack(){
      if(hiddenTrack?.mode==="hidden")hiddenTrack.mode="showing";
      hiddenTrack=null;
    }
    function read(){
      nodes=[];
      const prime=primeSurface(video);
      if(prime){
        nodes=primeLines(video);
        if(nodes.length){sourceTrack=null;return nodes.map(n=>n.innerText.trim()).join("\n");}
      }
      const native=Array.from(video.textTracks).find(t=>t.mode==="showing" && !t.label.startsWith("CueBridge") && t.activeCues?.length && ["subtitles","captions"].includes(t.kind));
      sourceTrack=native||(hiddenTrack?.mode==="hidden" && hiddenTrack.activeCues?.length?hiddenTrack:null);
      if(sourceTrack)return Array.from(sourceTrack.activeCues,c=>c.getCueAsHTML?.().textContent||c.text).join("\n").trim();
      if(prime)return "";
      if(!anchor?.isConnected || !anchor.innerText?.trim() || !shown(anchor))anchor=locate(video);
      if(anchor){nodes=[anchor];return anchor.innerText.trim();}
      return "";
    }
    function render(){
      if(!current || document.fullscreenElement===video){
        unhideTrack();conceal([]);display.remove();claim(Boolean(current));return;
      }
      if(hiddenTrack!==sourceTrack)unhideTrack();
      if(sourceTrack){hiddenTrack=sourceTrack;hiddenTrack.mode="hidden";}
      conceal(nodes);claim(true);
      if(pair)display.draw(video,pair.de,pair.en);else display.remove();
    }
    function update(){
      if(stopped || video.seeking)return;
      const next=read();
      last=video.currentTime;
      if(next!==current){
        remember();start=video.currentTime;current=next;pair=null;epoch++;onLine(next,epoch);
      }
      render();
    }
    function remember(){
      if(pair && last>start)globalThis.cueBridgeArchive?.(video,[[start,last,pair.en,pair.de]],2);
    }
    function reset(){
      remember();start=last=video.currentTime;
      epoch++;current="";pair=null;unhideTrack();conceal([]);claim(false);display.remove();onLine("",epoch);
    }
    const observer=new MutationObserver(records=>{
      if(records.some(r=>!((r.target.parentElement?.closest(excluded)) || (r.target.nodeType===1 && r.target.matches(excluded)))))update();
    });
    observer.observe(scope(video),{subtree:true,childList:true,characterData:true});
    const watchedTracks=new Set();
    function watchNativeCues(){
      for(const track of video.textTracks){
        if(watchedTracks.has(track) || track.label.startsWith("CueBridge") || !["subtitles","captions"].includes(track.kind))continue;
        track.addEventListener("cuechange",update);watchedTracks.add(track);
      }
      update();
    }
    video.textTracks.addEventListener("addtrack",watchNativeCues);
    video.textTracks.addEventListener("change",update);
    watchNativeCues();
    const timer=setInterval(update,120);
    video.addEventListener("seeking",reset);
    video.addEventListener("seeked",update);
    return {stop(){
      stopped=true;observer.disconnect();clearInterval(timer);reset();
      video.textTracks.removeEventListener("addtrack",watchNativeCues);
      video.textTracks.removeEventListener("change",update);
      for(const track of watchedTracks)track.removeEventListener("cuechange",update);
      mask.release();
      video.removeEventListener("seeking",reset);video.removeEventListener("seeked",update);
    },display(source,value,version){
      if(stopped || version!==epoch || video.seeking || current!==source || read()!==source)return;
      pair=value;render();
    }};
  };
})();

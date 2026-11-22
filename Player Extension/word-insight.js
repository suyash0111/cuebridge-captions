// Translate a selected word locally while the video keeps playing.
globalThis.cueBridgeWordLine=(node,line,video,pair)=>{
  node.cueBridgeContext=pair;
  if(node.textContent===line && node.dataset.interactive)return;
  node.dataset.interactive="1";
  const fragment=document.createDocumentFragment();
  for(const part of line.split(/([\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*)/u)){
    if(!/^\p{L}/u.test(part)){fragment.append(part);continue;}
    const word=document.createElement("button");
    word.type="button";word.textContent=part;
    word.style.cssText="all:unset;pointer-events:auto;cursor:pointer;font:inherit;color:inherit;text-shadow:inherit";
    word.onclick=async event=>{
      if(!event.isTrusted)return;
      event.stopPropagation();
      globalThis.cueBridgeInsight?.remove();
      const box=document.createElement("div");globalThis.cueBridgeInsight=box;
      box.setAttribute("data-cuebridge-panel","");box.setAttribute("role","dialog");box.setAttribute("aria-label","Word insight");
      box.style.cssText="all:initial;box-sizing:border-box;position:fixed;z-index:2147483647;width:min(310px,90vw);padding:14px;background:#151116;color:white;border:1px solid #985771;border-radius:6px;font:14px/1.5 system-ui;box-shadow:0 6px 24px #0008";
      const tag=document.createElement("small"),close=document.createElement("button"),entry=document.createElement("strong"),result=document.createElement("p"),context=document.createElement("p");
      tag.textContent="WORD INSIGHT";tag.style.cssText="color:#ff789d;font:700 10px monospace;letter-spacing:2px";
      close.textContent="×";close.setAttribute("aria-label","Close word insight");close.onclick=()=>box.remove();close.style.cssText="float:right;cursor:pointer;background:transparent;color:white;border:0;font-size:20px";
      entry.textContent=part;entry.style.display="block";result.textContent="Translating…";context.textContent=node.cueBridgeContext;context.style.color="#ff91ad";
      box.append(close,tag,entry,result,context);(document.fullscreenElement||document.documentElement).append(box);
      const r=node.getBoundingClientRect();box.style.left=Math.max(5,Math.min(innerWidth-box.offsetWidth-5,r.left))+"px";
      box.style.top=Math.max(5,Math.min(innerHeight-box.offsetHeight-5,r.top-box.offsetHeight-8))+"px";
      const port=chrome.runtime.connect({name:"prepare-captions"});
      port.onMessage.addListener(msg=>{
        if(msg.type==="reply" || msg.type==="error"){
          result.textContent=msg.type==="reply"?msg.value.translation:String(msg.value);port.disconnect();
        }
      });
      port.onDisconnect.addListener(()=>{const failure=chrome.runtime.lastError?.message;if(failure && box.isConnected)result.textContent=failure;});
      port.postMessage({command:"translate",language:node.lang,text:part});
    };
    fragment.append(word);
  }
  node.replaceChildren(fragment);
};

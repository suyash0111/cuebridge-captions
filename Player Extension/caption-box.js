globalThis.cueBridgeCaptionBox=(attribute)=>{
  const box=document.createElement("div");
  box.setAttribute(attribute,"");
  box.translate=false;box.classList.add("notranslate");
  box.style.cssText="all:initial;box-sizing:border-box;position:fixed;z-index:2147483646;pointer-events:none;transform:translate(-50%,-100%);text-align:center;white-space:pre-line;overflow-wrap:anywhere;line-height:1.15;font-family:Arial,system-ui,sans-serif;text-shadow:0 2px 4px #000,0 0 4px #000,1px 1px 2px #000,-1px -1px 2px #000;";
  const original=document.createElement("span"), translated=document.createElement("span");
  original.style.cssText="display:block;color:#fff;font-weight:800;";
  translated.style.cssText="display:block;color:#f9d785;font-weight:700;margin-top:.14em;";
  original.lang="de";translated.lang="en";
  box.append(original,translated);
  function draw(video,source,translation){
    const englishFirst=globalThis.cueBridgeTarget==="de";
    original.lang=englishFirst?"en":"de";translated.lang=englishFirst?"de":"en";
    if(englishFirst)[source,translation]=[translation,source];
    const rect=video.getBoundingClientRect();
    const parent=document.fullscreenElement||document.documentElement;
    if(parent===video || rect.width<1 || rect.height<1 || rect.bottom<=0 || rect.top>=innerHeight){box.remove();return;}
    if(box.parentNode!==parent)parent.append(box);
    if(globalThis.cueBridgeWordLine){
      globalThis.cueBridgeWordLine(original,source,video,translation);
      globalThis.cueBridgeWordLine(translated,translation,video,source);
    }else{
      if(original.textContent!==source)original.textContent=source;
      if(translated.textContent!==translation)translated.textContent=translation;
    }
    const scale=globalThis.cueBridgeScale||1;
    original.style.fontSize=Math.min(54,Math.max(22,rect.width*.048),rect.height*.12)*scale+"px";
    translated.style.fontSize=Math.min(43,Math.max(19,rect.width*.028),rect.height*.1)*scale+"px";
    Object.assign(box.style,{left:(rect.left+rect.width/2)+"px",top:(rect.bottom-Math.max(8,rect.height*.085))+"px",width:(rect.width*.94)+"px"});
  }
  return {draw,remove:()=>box.remove()};
};

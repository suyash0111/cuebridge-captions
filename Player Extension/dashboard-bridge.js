// The private dashboard can open a YouTube watch page after a click on its media form.
if(document.querySelector('meta[name="cuebridge-local"]')){
  document.documentElement.dataset.cuebridgeExtension=chrome.runtime.getManifest().version;
  document.addEventListener("cuebridge-open-youtube",async()=>{
    if(!navigator.userActivation.isActive)return;
    const u=document.getElementById("watchUrl");
    if(!u)return;
    try{
      const url=new URL(u.value),host=url.hostname.replace(/^(www\.|m\.)/,"");
      const id=host==="youtu.be"?url.pathname.slice(1):host==="youtube.com"?url.searchParams.get("v")||url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1]:null;
      if(!/^[\w-]{11}$/.test(id||""))return;
      const result=await chrome.runtime.sendMessage({type:"dashboard-youtube",id,source:document.getElementById("source").value,target:document.getElementById("target").value});
      if(result?.error)throw Error(result.error);
    }catch(e){document.getElementById("dashStatus").textContent=e.message;}
  });
}

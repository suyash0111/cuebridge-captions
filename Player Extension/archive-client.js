// Runs in the isolated content-script world of the selected video frame.
if(!globalThis.cueBridgeArchive){
  const batches=new Map();
  let timer;
  async function flush(){
    clearTimeout(timer);timer=null;
    for(const [key,entry] of Array.from(batches)){
      batches.delete(key);
      try {
        for(let i=0;i<entry.rows.length;i+=150){
          const result=await chrome.runtime.sendMessage({...entry,rows:entry.rows.slice(i,i+150),type:"archive-lines"});
          if(result?.error)throw Error(result.error);
        }
      }catch(e){globalThis.cueBridgeArchiveError="Could not save episode history. "+e.message;}
    }
  }
  globalThis.cueBridgeArchive=(video,rows,rank)=>{
    if(!rows.length || !globalThis.cueBridgeSidebar)return;
    const identity=globalThis.cueBridgeEpisode;
    if(!identity || identity.page!==location.href.split("#")[0])return;
    if(identity.duration && Number.isFinite(video.duration) && Math.abs(identity.duration-video.duration)>1)return;
    const key=identity.id+":"+rank;
    if(!batches.has(key))batches.set(key,{...identity,rank,rows:[]});
    batches.get(key).rows.push(...rows);
    if(!timer)timer=setTimeout(flush,450);
  };
  addEventListener("pagehide",flush);
}

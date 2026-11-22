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

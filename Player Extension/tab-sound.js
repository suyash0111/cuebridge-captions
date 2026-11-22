const sessions=new Map();
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || sender.tab || m.to!=="cuebridge-audio")return;
  if(m.op==="close"){
    sessions.get(m.key)?.();reply(true);return;
  }
  if(m.op!=="open")return;
  open(m.key,m.id).then(()=>reply({ok:true}),err=>reply({error:err.message}));
  return true;
});
async function open(key,id){
  let stopped=false,stream,output,recorder,timer;
  const send=(kind,data)=>chrome.runtime.sendMessage({to:"cuebridge-worker",key,kind,data}).catch(stop);
  function stop(){
    if(stopped)return;
    stopped=true;clearTimeout(timer);
    if(recorder?.state==="recording")recorder.stop();
    stream?.getTracks().forEach(t=>t.stop());
    output?.close().catch(()=>{});
    sessions.delete(key);
  }
  sessions.set(key,stop);
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{mandatory:{chromeMediaSource:"tab",chromeMediaSourceId:id}}});
    if(stopped){stream.getTracks().forEach(t=>t.stop());return;}
    output=new AudioContext();
    const source=output.createMediaStreamSource(stream);
    source.connect(output.destination);
    const meter=output.createAnalyser();
    meter.fftSize=1024;source.connect(meter);
    const wave=new Float32Array(meter.fftSize);
    await output.resume();
    if(stopped)return;
    let sequence=0;
    function record(){
      if(stopped)return;
      const seq=++sequence;
      let duration=0;
      const rec=new MediaRecorder(stream,{mimeType:"audio/webm;codecs=opus"});
      recorder=rec;
      rec.ondataavailable=e=>{
        if(stopped || !e.data.size)return;
        const reader=new FileReader();
        reader.onload=()=>{if(!stopped)send("clip",{seq,duration,base64:reader.result.split(",")[1]});};
        reader.readAsDataURL(e.data);
      };
      rec.onerror=()=>{send("error","The browser stopped sharing this tab’s audio.");stop();};
      rec.start();
      const started=performance.now();
      send("begin",{seq,stamp:performance.timeOrigin+started});
      let firstVoice=0,lastVoice=0;
      function boundary(){
        if(stopped)return;
        meter.getFloatTimeDomainData(wave);
        let energy=0;
        for(const v of wave)energy+=v*v;
        const now=performance.now(),elapsed=now-started;
        if(energy/wave.length>0.00006){firstVoice||=now;lastVoice=now;}
        const phraseEnded=firstVoice && (now-lastVoice>=200 || now-firstVoice>=2700);
        if(phraseEnded || (!firstVoice && elapsed>=1600)){
          duration=elapsed/1000;
          rec.stop();record();
        }else{timer=setTimeout(boundary,80);}
      }
      timer=setTimeout(boundary,100);
    }
    stream.getAudioTracks()[0].onended=()=>{send("error","Tab audio capture ended.");stop();};
    record();
  }catch(err){stop();throw err;}
}

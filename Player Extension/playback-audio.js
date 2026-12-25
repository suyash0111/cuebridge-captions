(() => {
  globalThis.cueBridgeListen = (video, recognize, report, showTrack) => {
    let tabPort, stopElement, elementAttempted=false;
    const starts=new Map();
    const captions = video.addTextTrack("captions", "CueBridge · playback audio", "mul");
    captions.mode = "showing";
    const presentation=showTrack(captions);
    let epoch = 0, stopped = false, working = false;
    let lastReset=performance.timeOrigin+performance.now();
    const pending=[];
    const covered = [];
    function cueText(text) {
      return text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    }
    function cue(start,end,text) {
      return new VTTCue(start,end,cueText(text));
    }
    async function process() {
      if (working) return;
      working = true;
      try {
        while (pending.length && !stopped) {
          const clip = pending.shift();
          if (covered.some(([a,b])=>a<=clip.start+.08 && b>=clip.end-.08)) continue;
          const canPreview=(start,end)=>!stopped && clip.epoch===epoch && !video.paused && !video.seeking &&
            video.currentTime>=start && !presentation.alreadyCaptioned((start+end)/2);
          const interim=new Map();
          const rows = await recognize(clip.base64,([a,b,text,language])=>{
            const start=clip.start+a*clip.rate,end=Math.min(clip.end,clip.start+b*clip.rate);
            if(stopped || clip.epoch!==epoch || end<=start || presentation.alreadyCaptioned((start+end)/2))return;
            const de=language==="de"?text:"",en=language==="en"?text:"";
            const line=cue(start,end,text);
            interim.set(a+":"+b,line);
            presentation.setPair(line,de,en,false);
            captions.addCue(line);
            if(canPreview(start,end))presentation.showLive(de,en);
            presentation.paint();
          });
          if (stopped || clip.epoch!==epoch) continue;
          if(!rows.length)continue;
          covered.push([clip.start,clip.end]);

          let latest;
          for(const [a,b,en,de] of rows){
            const start=clip.start+a*clip.rate, end=Math.min(clip.end,clip.start+b*clip.rate);
            if(end<=start || presentation.alreadyCaptioned((start+end)/2))continue;
            const partial=interim.get(a+":"+b);
            const line=partial || cue(start,end,de+"\n"+en);
            presentation.setPair(line,de,en);
            if(partial)partial.text=cueText(de+"\n"+en);
            if(!partial){
              const existing=Array.from(captions.cues||[]).some(c=>start<c.endTime && end>c.startTime && c.text===line.text);
              if(!existing)captions.addCue(line);
            }
            if(canPreview(start,end))latest=[de,en];
          }
          if(latest)presentation.showLive(...latest);
          presentation.paint();
        }
      } catch (err) {if (!stopped){stop();report(err.message);}}
      finally {working=false;}
    }
    function reset(){
      ++epoch;lastReset=performance.timeOrigin+performance.now();
      pending.length=0;starts.clear();presentation.clearLive();
    }
    const events={seeking:reset,waiting:reset,pause:reset,ended:reset,emptied:reset,ratechange:reset};
    function stop(){
      if(stopped)return;
      stopped=true;reset();
      for(const [event,fn] of Object.entries(events)) video.removeEventListener(event,fn);
      tabPort?.disconnect();stopElement?.();
      for(const c of Array.from(captions.cues||[]))captions.removeCue(c);
      captions.mode="disabled";presentation.release();
    }
    for(const [event,fn] of Object.entries(events))video.addEventListener(event,fn);
    function audioUnavailable(reason){
      if(stopped || elementAttempted)return;
      elementAttempted=true;
      // A dashboard-launched YouTube tab may expose the media element's audio
      // before the user grants browser tab capture through the toolbar.
      let stream,timer,recorder;
      if(!video.mediaKeys && /(^|\.)youtube\.com$/.test(location.hostname) && video.captureStream){
        try{
          stream=video.captureStream();
          const tracks=stream.getAudioTracks();
          if(!tracks.length)throw Error("No audio track");
          const audio=new MediaStream(tracks);
          stopElement=()=>{
            clearTimeout(timer);
            if(recorder?.state==="recording")recorder.stop();
            for(const track of stream.getTracks())track.stop();
          };
          function record(){
            if(stopped)return;
            if(video.paused || video.seeking || video.readyState<3){
              timer=setTimeout(record,180);return;
            }
            const start=video.currentTime,rate=video.playbackRate,version=epoch;
            let end=start;
            recorder=new MediaRecorder(audio,{mimeType:"audio/webm;codecs=opus"});
            recorder.ondataavailable=event=>{
              if(stopped || version!==epoch || !event.data.size || end<=start)return;
              if(pending.length>=4)pending.shift();
              pending.push({start,end,rate,epoch:version,base64:event.data});process();
            };
            recorder.onerror=()=>{stop();report(reason);};
            recorder.onstop=()=>{if(!stopped)record();};
            recorder.start();timer=setTimeout(()=>{end=video.currentTime;if(recorder.state==="recording")recorder.stop();},1600);
          }
          record();return;
        }catch{stream?.getTracks().forEach(track=>track.stop());}
      }
      stop();report(reason);
    }
    tabPort=chrome.runtime.connect({name:"cuebridge-tab-audio"});
    tabPort.onMessage.addListener(({kind,data})=>{
      if(stopped)return;
      if(kind==="ready")return;
      if(kind==="error"){audioUnavailable("Browser tab audio is unavailable. "+data);return;}
      if(kind==="begin"){
        if(data.stamp>=lastReset && !video.paused && !video.seeking && video.readyState>=3){
          const transit=Math.max(0,performance.timeOrigin+performance.now()-data.stamp)/1000;
          const rate=video.playbackRate;
          starts.set(data.seq,{start:Math.max(0,video.currentTime-transit*rate),rate,epoch});
          starts.delete(data.seq-3);
        }
      }else if(kind==="clip"){
        const clip=starts.get(data.seq);starts.delete(data.seq);
        if(!clip || clip.epoch!==epoch || video.seeking || video.paused)return;
        if(pending.length>=4)pending.shift();
        const end=Math.min(video.currentTime,clip.start+data.duration*clip.rate);
        pending.push({...clip,end,base64:data.base64});process();
      }
    });
    tabPort.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError;
      if(!stopped){tabPort=null;audioUnavailable("The browser closed the tab audio connection.");}
    });
    stop.reset = () => {
      reset();
      covered.length = 0;
      for (const line of Array.from(captions.cues || [])) captions.removeCue(line);
      presentation.paint();
    };
    return stop;
  };
})();

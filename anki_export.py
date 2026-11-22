"""Build a local Anki package with optional clips from the user's media."""
from fractions import Fraction
from hashlib import sha256
from html import escape
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import wave

from library_store import select_cards

import genanki


def deck_path(identifier):
    if len(identifier) != 32 or any(x not in "0123456789abcdef" for x in identifier):
        raise ValueError("Unknown deck.")
    folder = Path(os.environ.get("CUEBRIDGE_LIBRARY_DIR", Path(__file__).parent / "library")) / "decks"
    folder.mkdir(parents=True, exist_ok=True)
    return folder / (identifier + ".apkg")


def media_clip(source, start, end, stem, video_mode):
    import av
    import numpy as np

    def local_only(*args):
        raise ValueError("Choose a self-contained media file.")
    with open(source, "rb") as source_file, av.open(source_file,io_open=local_only) as media:
        audio = next(iter(media.streams.audio), None)
        visual = next(iter(media.streams.video), None) if video_mode else None
        if audio is None:
            return None
        origin = (media.start_time or 0) / av.time_base
        begin, finish = start + origin, min(end, start + 30) + origin
        media.seek(max(0, int(begin * av.time_base)),backward=True)
        resampler = av.AudioResampler(format="s16", layout="mono", rate=24000)
        pcm = np.zeros(max(1, round((finish-begin)*24000)),dtype=np.int16)
        video_path = stem.with_suffix(".mp4")
        writer = av.open(str(video_path), "w") if visual else None
        try:
            if writer:
                vs = writer.add_stream("libx264", rate=12)
                vs.width = max(2, min(512, visual.width)//2*2)
                vs.height = max(2, round(vs.width*visual.height/visual.width/2)*2)
                vs.pix_fmt = "yuv420p"
                vs.options = {"preset":"veryfast","crf":"27"}
                sound = writer.add_stream("aac", rate=24000)
                sound.layout = "mono"
            last_frame = -1
            streams = [audio, visual] if visual else [audio]
            ended = set()
            for packet in media.demux(streams):
                for frame in packet.decode():
                    if frame.time is None:
                        continue
                    when = float(frame.time)
                    if when >= finish:
                        ended.add(packet.stream.index)
                        break
                    if packet.stream == audio:
                        for converted in resampler.resample(frame):
                            data = converted.to_ndarray().reshape(-1)
                            offset = round(((converted.time if converted.time is not None else when)-begin)*24000)
                            a,b=max(0,offset),min(len(pcm),offset+len(data))
                            if b>a:pcm[a:b]=data[a-offset:b-offset]
                    elif when >= begin:
                        slot = int((when-begin)*12)
                        if slot<=last_frame:continue
                        vf=frame.reformat(width=vs.width,height=vs.height,format="yuv420p")
                        vf.pts=slot;vf.time_base=Fraction(1,12)
                        for encoded in vs.encode(vf):writer.mux(encoded)
                        last_frame=slot
                if len(ended)==len(streams):break
            if writer and last_frame>=0:
                for encoded in vs.encode():writer.mux(encoded)
                for i in range(0,len(pcm),1024):
                    af=av.AudioFrame.from_ndarray(pcm[None,i:i+1024],format="s16",layout="mono")
                    af.sample_rate=24000;af.pts=i;af.time_base=Fraction(1,24000)
                    for encoded in sound.encode(af):writer.mux(encoded)
                for encoded in sound.encode():writer.mux(encoded)
                return video_path
        finally:
            if writer:writer.close()
        path=stem.with_suffix(".wav")
        with wave.open(str(path),"wb") as out:
            out.setnchannels(1);out.setsampwidth(2);out.setframerate(24000);out.writeframes(pcm.tobytes())
        return path


def make_deck(identifier,title,rows,level,limit,target,focus,clip_type,source=None):
    selected=select_cards(rows,level,limit,target,focus)
    spans={(de,en) if target=="en" else (en,de):(a,b) for a,b,en,de in reversed(rows)}
    model=genanki.Model(1497388924,"CueBridge Sentence",
        fields=[{"name":n} for n in ("Sentence","Translation","Clip")],
        templates=[{"name":"Listen and translate","qfmt":"{{Sentence}}<br>{{Clip}}",
                    "afmt":"{{FrontSide}}<hr id=answer><i>{{Translation}}</i>"}],
        css=".card{background:#161217;color:white;text-align:center;font:700 26px Arial;padding:24px}i{color:#ff7196}")
    number=int.from_bytes(sha256(title.encode("utf-8")).digest()[:4],"big") or 1
    deck=genanki.Deck(number,"CueBridge::"+title.replace("::"," - "))
    destination=deck_path(identifier)
    with TemporaryDirectory() as temp:
        clips=[]
        for i,(front,back) in enumerate(selected):
            clip=None
            if source and clip_type!="text":
                a,b=spans[(front,back)]
                clip=media_clip(source,a,b,Path(temp)/f"rf-{identifier}-{i}",clip_type=="video")
                if clip:clips.append(str(clip))
            deck.add_note(genanki.Note(model=model,guid=genanki.guid_for(title,front,back),
                fields=[escape(front),escape(back),f"[sound:{clip.name}]" if clip else ""]))
        package=genanki.Package(deck);package.media_files=clips
        partial=destination.with_suffix(".partial")
        try:
            package.write_to_file(str(partial));partial.replace(destination)
        finally:
            partial.unlink(missing_ok=True)
    return len(selected)

"""One browser connection, one local caption job. Native messages contain data only."""
import base64
import io
import json
import math
import struct
import sys
import tempfile


def read_message():
    prefix = sys.stdin.buffer.read(4)
    if not prefix:
        return None
    length, = struct.unpack("<I", prefix)
    if not 0 < length <= 32 * 1024 * 1024:
        raise ValueError("Invalid caption request size.")
    data = sys.stdin.buffer.read(length)
    if len(data) != length:
        raise EOFError("The video tab disconnected.")
    return json.loads(data)


def send(kind, value):
    data = json.dumps({"type": kind, "value": value}, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(data)) + data)
    sys.stdout.buffer.flush()


def translated_rows(engine, cues, language):
    if language not in {"en", "de"}:
        raise ValueError("Choose English or German to match the subtitle track.")
    for start, end, line in cues:
        if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end):
            continue
        if isinstance(line, str) and line.strip():
            yield start, end, *engine.bilingual(line.strip(), language), language


def decode_media(media, allow_silence=False):
    import av
    import numpy as np

    def reject_external_resource(*args):
        raise ValueError("The player supplied a media reference instead of audio data.")

    pcm = io.BytesIO()
    resample = av.AudioResampler(format="flt", layout="mono", rate=16000)
    with av.open(media, mode="r", io_open=reject_external_resource,
                 options={"format_whitelist": "mov,matroska,webm,wav,ogg,mp3,aac,flac"}) as container:
        if not container.streams.audio:
            raise ValueError("The player supplied video without audio. Enable its subtitle track or load matching subtitles.")
        for frame in container.decode(audio=0):
            for converted in resample.resample(frame):
                pcm.write(converted.to_ndarray().tobytes())
        for converted in resample.resample(None):
            pcm.write(converted.to_ndarray().tobytes())
    samples = np.frombuffer(pcm.getbuffer(), dtype=np.float32)
    if not samples.size or (not allow_silence and not np.any(samples)):
        raise ValueError("The player supplied silent audio. Enable its subtitle track or load matching subtitles.")
    return samples


def run():
    from engine import CaptionEngine

    engine = CaptionEngine()
    detector = None
    with tempfile.TemporaryFile(mode="w+b") as media:
        while (message := read_message()) is not None:
            cmd = message["command"]
            if cmd == "library":
                from episode_archive import library_command
                send("reply", library_command(message))
            elif cmd == "ready":
                send("reply", True)
            elif cmd == "subtitle-file":
                from engine import subtitle_pair
                if detector is None:
                    from langid.langid import LanguageIdentifier, model
                    detector = LanguageIdentifier.from_modelstring(model, norm_probs=True)
                    detector.set_languages(["en","de"])
                language = message.get("language","auto")
                for a,b,text in message["rows"]:
                    if math.isfinite(a) and math.isfinite(b) and 0 <= a < b and isinstance(text,str) and text.strip():
                        en,de = subtitle_pair(engine,text,language,detector.classify)
                        send("cue",[a,b,en,de])
                send("reply",True)
            elif cmd == "warm":
                _ = engine.speech
                from faster_whisper.vad import get_vad_model
                get_vad_model()
                for direction in ("de_en","en_de"):
                    engine.translation(direction)
                send("reply", True)
            elif cmd == "translate":
                language, line = message["language"], message["text"]
                if language not in {"auto","en", "de"} or not isinstance(line, str) or not 0 < len(line.strip()) <= 800:
                    raise ValueError("Select a visible English or German subtitle line.")
                if language == "auto" or (message.get("screen") and len(line.split()) >= 4):
                    if detector is None:
                        from langid.langid import LanguageIdentifier, model
                        detector = LanguageIdentifier.from_modelstring(model, norm_probs=True)
                        detector.set_languages(["en","de"])
                    detected, confidence = detector.classify(line)
                    if language == "auto" or confidence > 0.95:
                        language = detected
                english, german = engine.bilingual(line.strip(), language)
                send("reply", {"de": german, "en": english, "language": language,
                               "translation": english if language == "de" else german})
            elif cmd == "listen":
                language = message["language"]
                if language not in {"auto","en","de"}:
                    raise ValueError("Unknown playback language.")
                clip = io.BytesIO(base64.b64decode(message["data"], validate=True))
                samples = decode_media(clip, allow_silence=True)
                rows = []
                peak = float(abs(samples).max())
                audible = 0.0001 <= peak
                if audible:
                    if peak < 0.12:
                        samples = samples * min(8.0, 0.12 / peak)
                    partial = (lambda row: send("recognized", row)) if message.get("interim", True) else None
                    rows = list(engine.captions(
                        samples, None if language == "auto" else language,
                        include_language=True, short_clip=True, on_recognized=partial,
                    ))
                send("reply", {"rows": rows, "audible": audible})
            elif cmd == "chunk":
                media.write(base64.b64decode(message["data"], validate=True))
                send("reply", True)
            elif cmd in {"audio", "track"}:
                language = message["language"]
                if language not in {"en", "de", "auto"}:
                    raise ValueError("Unknown spoken language.")
                if cmd == "audio":
                    if not media.tell():
                        raise ValueError("No audio was received from the player.")
                    media.seek(0)
                    rows = engine.captions(decode_media(media), None if language == "auto" else language, include_language=True)
                else:
                    rows = translated_rows(engine, message["rows"], language)
                count = 0
                for row in rows:
                    send("cue", row)
                    count += 1
                if not count:
                    raise ValueError("No speech or timed subtitle cues were found.")
                send("reply", count)
            else:
                raise ValueError("Unknown caption command.")


if __name__ == "__main__":
    try:
        run()
    except (BrokenPipeError, EOFError):
        pass
    except Exception as exc:
        send("error", str(exc))

from contextvars import ContextVar
from functools import cached_property, lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile
import os
import re

import ctranslate2
import numpy as np
import sentencepiece
from faster_whisper import WhisperModel

MODELS = Path(__file__).resolve().parent / "models"


# Live packets contain at most three seconds of audio. The shorter encoder
# input keeps ample silence after the phrase without encoding 30 seconds.
_live_encoder_frames = ContextVar("live_encoder_frames", default=None)


class ClipWhisperModel(WhisperModel):
    def encode(self, features):
        limit = _live_encoder_frames.get()
        if limit is not None and features.shape[-1] > limit:
            features = np.ascontiguousarray(features[..., :limit])
        return super().encode(features)

    def transcribe_clip(self, audio, **options):
        sample_rate = self.feature_extractor.sampling_rate
        if not isinstance(audio, np.ndarray) or audio.ndim != 1 or audio.size > sample_rate * 3.2:
            return self.transcribe(audio, **options)

        token = _live_encoder_frames.set(1000)
        try:
            segments, info = self.transcribe(audio, **options)
            segments = list(segments)
        except (RuntimeError, ValueError):
            segments, info = None, None
        finally:
            _live_encoder_frames.reset(token)

        if segments is None:
            return self.transcribe(audio, **options)
        if info.duration_after_vad > 0.15 and (
            not segments or info.language_probability < 0.55
            or any(segment.avg_logprob < -0.8 for segment in segments)
        ):
            return self.transcribe(audio, **options)
        return segments, info


class CaptionEngine:
    @cached_property
    def speech(self):
        return ClipWhisperModel(str(MODELS / "speech"), device="cpu", compute_type="int8",
                            cpu_threads=min(6, os.cpu_count() or 2), local_files_only=True)

    @lru_cache(maxsize=2)
    def translation(self, direction):
        folder = MODELS / direction
        return (
            ctranslate2.Translator(str(folder), device="cpu", compute_type="int8", intra_threads=3),
            sentencepiece.SentencePieceProcessor(model_file=str(folder / "source.spm")),
            sentencepiece.SentencePieceProcessor(model_file=str(folder / "target.spm")),
        )

    def bilingual(self, text, language):
        german = language == "de"
        model, encoder, decoder = self.translation("de_en" if german else "en_de")
        tokens = [*encoder.encode(text, out_type=str), "</s>"]
        result = model.translate_batch([tokens], beam_size=3, max_decoding_length=256)[0]
        translated = decoder.decode(result.hypotheses[0]).strip()
        return (translated, text) if german else (text, translated)

    def captions(self, audio, language, live=False, include_language=False, short_clip=False, on_recognized=None):
        options = dict(language=language, beam_size=1 if live else 3,
                       condition_on_previous_text=False, vad_filter=not live)
        if short_clip:
            options.update(
                temperature=0.0,
                word_timestamps=True,
                vad_parameters={
                    "threshold": 0.35,
                    "min_speech_duration_ms": 100,
                    "min_silence_duration_ms": 300,
                    "speech_pad_ms": 180,
                },
            )
        speech = self.speech
        if short_clip and isinstance(speech, ClipWhisperModel):
            segments, info = speech.transcribe_clip(audio, **options)
        else:
            segments, info = speech.transcribe(audio, **options)
        language = info.language
        if language not in {"de", "en"}:
            options["language"] = language
            segments, _ = self.speech.transcribe(audio, task="translate", **options)
            language = "en"
        for segment in segments:
            phrases = caption_phrases(segment) if short_clip else [
                (segment.start, segment.end, segment.text.strip())
            ]
            for start, end, text in phrases:
                if not text or end <= start:
                    continue
                if on_recognized is not None:
                    on_recognized((start, end, text, language))
                row = (start, end, *self.bilingual(text, language))
                yield (*row, language) if include_language else row


def caption_phrases(segment):
    """Align live cues to words and break long passages at readable boundaries."""
    words = [word for word in (segment.words or []) if word.word.strip()]
    if not words or words[-1].end <= words[0].start:
        return [(segment.start, segment.end, " ".join(segment.text.split()))]
    phrases = []
    start = end = words[0].start
    text = ""
    for word in words:
        if text and end > start and (word.start - end > 0.6 or len(text + word.word) > 85):
            phrases.append((start, end, " ".join(text.split())))
            start, text = word.start, ""
        text += word.word
        end = word.end
    if text and end > start:
        phrases.append((start, end, " ".join(text.split())))
    elif text and phrases:
        first, last, previous = phrases[-1]
        phrases[-1] = (first, last, " ".join((previous + text).split()))
    return phrases


def stamp(seconds):
    seconds, milliseconds = divmod(round(max(0, seconds) * 1000), 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{milliseconds:03}"


def subtitle_pair(engine, text, language, detect):
    """Keep supplied bilingual lines, translating a monolingual cue only once."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) == 2:
        first, score_a = detect(lines[0])
        second, score_b = detect(lines[1])
        if first != second and min(score_a, score_b) >= .80:
            return tuple(lines if first == "en" else reversed(lines))
    sentence = " ".join(lines)
    if language in {None, "auto"}:
        language = detect(sentence)[0]
    return engine.bilingual(sentence, language)


def subtitle_detector():
    from langid.langid import LanguageIdentifier, model
    detector = LanguageIdentifier.from_modelstring(model, norm_probs=True)
    detector.set_languages(["en","de"])
    return detector.classify


def subtitle_rows(path, engine, language):
    from html import unescape
    timestamp = r"(?:\d+:)?\d{2}:\d{2}[,.]\d{3}"
    def seconds(value):
        result = 0.0
        for part in value.replace(",", ".").split(":"):
            result = result * 60 + float(part)
        return result
    detect = subtitle_detector()
    data = Path(path).read_text(encoding="utf-8-sig")
    for block in re.split(r"\n\s*\n", data.strip()):
        lines = block.splitlines()
        for index, line in enumerate(lines[:2]):
            match = re.match(rf"({timestamp})\s*-->\s*({timestamp})", line)
            if match:
                text = unescape(re.sub(r"<[^>]*>", "", "\n".join(lines[index + 1:]))).strip()
                start, end = map(seconds, match.groups())
                if text and end > start:
                    yield start, end, *subtitle_pair(engine, text, language, detect)
                break


def save_srt(rows, destination, cancelled, progress):
    destination = Path(destination)
    with NamedTemporaryFile("w", encoding="utf-8-sig", dir=destination.parent,
                            suffix=".part", delete=False) as out:
        partial = Path(out.name)
    try:
        count = 0
        with partial.open("w", encoding="utf-8-sig") as out:
            for start, end, english, german in rows:
                if cancelled.is_set():
                    return False
                count += 1
                out.write(f"{count}\n{stamp(start)} --> {stamp(end)}\n{english}\n{german}\n\n")
                progress(end)
        if cancelled.is_set():
            return False
        if not count:
            raise ValueError("No speech or subtitle cues were found.")
        partial.replace(destination)
        return True
    finally:
        partial.unlink(missing_ok=True)

from functools import cached_property, lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile
import os
import re

import ctranslate2
import sentencepiece
from faster_whisper import WhisperModel

MODELS = Path(__file__).resolve().parent / "models"


class CaptionEngine:
    @cached_property
    def speech(self):
        return WhisperModel(str(MODELS / "speech"), device="cpu", compute_type="int8",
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

    def captions(self, audio, language, live=False, include_language=False, short_clip=False, hint=None, on_recognized=None):
        options = dict(language=language, beam_size=1 if live or short_clip else 3,
                       condition_on_previous_text=False, vad_filter=not live)
        if short_clip:
            options["temperature"] = 0.0
            options["vad_parameters"] = {"min_speech_duration_ms": 100, "min_silence_duration_ms": 200}
        segments, info = self.speech.transcribe(audio, **options)
        if short_clip and language is None and hint in {"de","en"} and info.language != hint and info.language_probability < 0.85:
            options["language"] = hint
            segments, info = self.speech.transcribe(audio, **options)
        language = info.language
        if language not in {"de", "en"}:
            options["language"] = language
            segments, _ = self.speech.transcribe(audio, task="translate", **options)
            language = "en"
        for segment in segments:
            text = segment.text.strip()
            if text and segment.end > segment.start:
                if on_recognized is not None:
                    on_recognized((segment.start, segment.end, text, language))
                row = (segment.start, segment.end, *self.bilingual(text, language))
                yield (*row, language) if include_language else row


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

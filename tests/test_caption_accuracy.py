from types import SimpleNamespace
import unittest
from unittest.mock import Mock

import numpy as np

from engine import CaptionEngine, ClipWhisperModel, _live_encoder_frames, caption_phrases


class CaptionAccuracyTest(unittest.TestCase):
    def test_short_live_clips_use_the_smaller_encoder_and_retry_uncertain_results(self):
        recognizer = object.__new__(ClipWhisperModel)
        recognizer.feature_extractor = SimpleNamespace(sampling_rate=16000)
        observed = []

        def transcribe(audio, **options):
            observed.append(_live_encoder_frames.get())
            score = -1.0 if len(observed) == 1 else -0.3
            return iter([SimpleNamespace(avg_logprob=score)]), SimpleNamespace(
                duration_after_vad=1.0, language_probability=0.8
            )

        recognizer.transcribe = transcribe
        segments, _ = recognizer.transcribe_clip(np.zeros(32000), language="de")
        self.assertEqual(list(segments)[0].avg_logprob, -0.3)
        self.assertEqual(observed, [1000, None])
        self.assertIsNone(_live_encoder_frames.get())

    def test_full_media_does_not_use_the_live_encoder_limit(self):
        recognizer = object.__new__(ClipWhisperModel)
        recognizer.feature_extractor = SimpleNamespace(sampling_rate=16000)
        recognizer.transcribe = Mock(return_value=([], None))
        recognizer.transcribe_clip(np.zeros(64000), language="en")
        recognizer.transcribe.assert_called_once()
        self.assertIsNone(_live_encoder_frames.get())

    def test_phrase_boundaries_follow_words_and_pause(self):
        segment = SimpleNamespace(
            start=0.0, end=3.0, text="Hallo. Danke.",
            words=[
                SimpleNamespace(word=" Hallo.", start=0.2, end=0.45),
                SimpleNamespace(word=" Danke.", start=1.3, end=1.55),
            ],
        )
        self.assertEqual(
            caption_phrases(segment),
            [(0.2, 0.45, "Hallo."), (1.3, 1.55, "Danke.")],
        )

    def test_audio_language_and_words_come_from_recognition(self):
        engine = CaptionEngine()
        engine.speech = Mock()
        engine.speech.transcribe.return_value = ([
            SimpleNamespace(start=0.1, end=1.0, text="Hallo.", words=[]),
        ], SimpleNamespace(language="de"))
        calls = []

        def translate(text, language):
            calls.append(("translation", text, language))
            return "Hello.", text

        engine.bilingual = translate
        rows = list(engine.captions(
            object(), None, short_clip=True,
            on_recognized=lambda row: calls.append(("recognized", *row)),
        ))
        self.assertEqual(rows, [(0.1, 1.0, "Hello.", "Hallo.")])
        self.assertEqual(calls, [
            ("recognized", 0.1, 1.0, "Hallo.", "de"),
            ("translation", "Hallo.", "de"),
        ])
        self.assertIsNone(engine.speech.transcribe.call_args.kwargs["language"])
        self.assertTrue(engine.speech.transcribe.call_args.kwargs["word_timestamps"])
        engine.speech.transcribe.assert_called_once()

"""Synthetic contract tests for host-side tempo/key/beat analysis."""
import io
from contextlib import redirect_stdout
import json
import math
from pathlib import Path
import tempfile
import unittest

import numpy as np
import soundfile as sf

from analyze_audio import analyze_key, analyze_tempo, main


SAMPLE_RATE = 22050


def click_track(bpm: float, seconds: float = 8.0, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    samples = np.zeros(round(seconds * sample_rate), dtype=np.float32)
    period = 60.0 / bpm
    time = 0.0
    while time < seconds - 0.1:
        start = round(time * sample_rate)
        length = min(round(0.03 * sample_rate), len(samples) - start)
        shape = np.arange(length, dtype=np.float32)
        samples[start:start + length] += (
            0.6 * np.sin(2 * math.pi * 1200 * shape / sample_rate)
            * np.exp(-shape / (0.008 * sample_rate))
        )
        time += period
    return samples


def chord_track(chords: list[list[int]], seconds_each: float = 1.5,
                sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    segments = []
    time = np.arange(round(seconds_each * sample_rate), dtype=np.float32) / sample_rate
    for chord in chords:
        signal = np.zeros_like(time)
        for pitch_class in chord:
            frequency = 440.0 * 2 ** ((pitch_class - 9) / 12)
            signal += 0.15 * np.sin(2 * math.pi * frequency * time)
            signal += 0.08 * np.sin(2 * math.pi * 2 * frequency * time)
        segments.append(signal)
    return np.concatenate(segments).astype(np.float32)


class TempoAnalysisTest(unittest.TestCase):
    def test_click_track_reports_bpm_beats_and_half_or_double_alternatives(self) -> None:
        result = analyze_tempo(click_track(100.0), SAMPLE_RATE)
        self.assertIsNotNone(result["bpm"])
        self.assertAlmostEqual(result["bpm"], 100.0, delta=2.0)
        self.assertGreater(result["confidence"], 0.4)
        self.assertGreater(result["beatConfidence"], 0.5)
        self.assertGreaterEqual(len(result["beats"]), 8)
        self.assertAlmostEqual(result["firstBeat"], result["beats"][0], places=3)
        self.assertIn(result["downbeat"], result["beats"])
        self.assertGreaterEqual(result["downbeat"], result["firstBeat"])
        self.assertTrue(any(abs(alt["bpm"] - 50.0) < 2.0 or abs(alt["bpm"] - 200.0) < 4.0
                            for alt in result["alternatives"]))

    def test_fallback_full_mix_reports_lower_confidence(self) -> None:
        signal = click_track(128.0)
        normal = analyze_tempo(signal, SAMPLE_RATE)
        fallback = analyze_tempo(signal, SAMPLE_RATE, fallback=True)
        self.assertAlmostEqual(fallback["bpm"], normal["bpm"], delta=0.01)
        self.assertTrue(fallback["fallback"])
        self.assertLess(fallback["confidence"], normal["confidence"])

    def test_silence_and_short_signals_are_explicitly_unknown(self) -> None:
        silence = analyze_tempo(np.zeros(SAMPLE_RATE * 8, dtype=np.float32), SAMPLE_RATE)
        short = analyze_tempo(click_track(100.0, seconds=0.5), SAMPLE_RATE)
        for result in (silence, short):
            with self.subTest(result=result):
                self.assertIsNone(result["bpm"])
                self.assertEqual(result["confidence"], 0)
                self.assertEqual(result["beats"], [])
                self.assertIsNone(result["firstBeat"])
                self.assertIsNone(result["downbeat"])


class KeyAnalysisTest(unittest.TestCase):
    def test_chord_progressions_report_tonic_mode_confidence_and_alternatives(self) -> None:
        cases = [
            ("C major", [[0, 4, 7], [5, 9, 0], [7, 11, 2], [0, 4, 7]]),
            ("A minor", [[9, 0, 4], [2, 5, 9], [4, 7, 11], [9, 0, 4]]),
        ]
        for expected, chords in cases:
            with self.subTest(expected=expected):
                result = analyze_key(chord_track(chords), SAMPLE_RATE)
                self.assertIsNotNone(result["key"])
                self.assertEqual(result["key"]["label"], expected)
                self.assertIn(result["key"]["mode"], ("major", "minor"))
                self.assertRegex(result["key"]["camelot"], r"^(?:[1-9]|1[0-2])[AB]$")
                self.assertGreater(result["confidence"], 0.7)
                self.assertGreaterEqual(len(result["alternatives"]), 1)
                self.assertNotEqual(result["alternatives"][0]["label"], expected)

    def test_silence_is_explicitly_unknown(self) -> None:
        result = analyze_key(np.zeros(SAMPLE_RATE * 4, dtype=np.float32), SAMPLE_RATE)
        self.assertIsNone(result["key"])
        self.assertEqual(result["confidence"], 0)
        self.assertEqual(result["alternatives"], [])


class AnalysisCliTest(unittest.TestCase):
    def test_cli_reads_wav_and_writes_json(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "chords.wav"
            sf.write(source, chord_track([[0, 4, 7], [5, 9, 0], [0, 4, 7]]), SAMPLE_RATE, subtype="FLOAT")
            output = io.StringIO()
            with redirect_stdout(output):
                code = main(["key", str(source)])
            self.assertEqual(code, 0)
            result = json.loads(output.getvalue())
            self.assertEqual(result["key"]["label"], "C major")


if __name__ == "__main__":
    unittest.main()

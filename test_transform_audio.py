"""Contract tests for local stem time-stretch and pitch-shift processing."""
import math
from pathlib import Path
import tempfile
import unittest

import numpy as np
import soundfile as sf

from transform_audio import expected_frames, transform_stem, transform_wav


def tone(seconds: float = 2.0, hz: float = 440.0, amplitude: float = 0.25,
         sample_rate: int = 44100) -> np.ndarray:
    t = np.arange(round(seconds * sample_rate), dtype=np.float32) / sample_rate
    return (amplitude * np.sin(2 * math.pi * hz * t)).astype(np.float32)


def dominant_frequency(samples: np.ndarray, sample_rate: int = 44100) -> float:
    mono = samples[:, 0] if samples.ndim == 2 else samples
    middle = mono[len(mono) // 4: 3 * len(mono) // 4]
    window = np.hanning(len(middle))
    spectrum = np.abs(np.fft.rfft(middle * window))
    frequencies = np.fft.rfftfreq(len(middle), 1 / sample_rate)
    return float(frequencies[int(np.argmax(spectrum))])


def rms(samples: np.ndarray) -> float:
    return float(np.sqrt(np.mean(samples.astype(np.float64) ** 2)))


class ExpectedFramesTest(unittest.TestCase):
    def test_rounds_to_nearest_frame_and_never_returns_empty_audio(self) -> None:
        self.assertEqual(expected_frames(44100, 1.0), 44100)
        self.assertEqual(expected_frames(44100, 1.2), 36750)
        self.assertEqual(expected_frames(44101, 1.2), 36751)
        self.assertEqual(expected_frames(3, 2.0), 2)
        self.assertEqual(expected_frames(1, 100.0), 1)

    def test_rejects_invalid_ratio_and_frames(self) -> None:
        for frames, ratio in [(0, 1.0), (-1, 1.0), (100, 0.0), (100, -1.0), (100, math.nan)]:
            with self.subTest(frames=frames, ratio=ratio):
                with self.assertRaises(ValueError):
                    expected_frames(frames, ratio)


class TransformStemTest(unittest.TestCase):
    def test_zero_operation_preserves_samples_exactly(self) -> None:
        samples = np.column_stack([tone(hz=440), tone(hz=880)]).astype(np.float32)
        result = transform_stem(samples, 44100, stretch_ratio=1.0, semitones=0.0)
        self.assertEqual(result.shape, samples.shape)
        np.testing.assert_array_equal(result, samples)

    def test_pitch_shift_moves_sine_two_semitones_without_changing_length(self) -> None:
        samples = tone()
        result = transform_stem(samples, 44100, stretch_ratio=1.0, semitones=2.0)
        expected_hz = 440.0 * 2 ** (2 / 12)
        self.assertEqual(result.shape, samples.shape)
        self.assertAlmostEqual(dominant_frequency(result), expected_hz, delta=2.0)
        self.assertGreater(rms(result) / rms(samples), 0.95)
        self.assertLess(rms(result) / rms(samples), 1.05)

    def test_time_stretch_changes_duration_and_preserves_pitch_and_level(self) -> None:
        samples = tone()
        for ratio in (0.8, 1.2):
            with self.subTest(ratio=ratio):
                result = transform_stem(samples, 44100, stretch_ratio=ratio, semitones=0.0)
                self.assertEqual(result.shape, (expected_frames(len(samples), ratio),))
                self.assertAlmostEqual(dominant_frequency(result), 440.0, delta=2.0)
                self.assertGreater(rms(result) / rms(samples), 0.95)
                self.assertLess(rms(result) / rms(samples), 1.05)

    def test_combined_stretch_and_shift_changes_length_and_pitch_once(self) -> None:
        samples = tone()
        result = transform_stem(samples, 44100, stretch_ratio=1.2, semitones=2.0)
        self.assertEqual(result.shape, (expected_frames(len(samples), 1.2),))
        self.assertAlmostEqual(dominant_frequency(result), 440.0 * 2 ** (2 / 12), delta=2.5)
        self.assertGreater(rms(result) / rms(samples), 0.95)
        self.assertLess(rms(result) / rms(samples), 1.05)

    def test_same_target_frames_keeps_coincident_pulses_aligned_across_stems(self) -> None:
        sample_rate = 44100
        ratio = 1.08
        position = (8000, 22050, 36000)

        def pulses(amplitude: float) -> np.ndarray:
            signal = np.zeros(sample_rate, dtype=np.float32)
            for index in position:
                signal[index] = amplitude
            return signal

        first = pulses(0.5)
        second = pulses(0.25)
        wanted = expected_frames(sample_rate, ratio)
        first_out = transform_stem(first, sample_rate, ratio, 0.0, target_frames=wanted)
        second_out = transform_stem(second, sample_rate, ratio, 0.0, target_frames=wanted)
        self.assertEqual(first_out.shape, (wanted,))
        self.assertEqual(second_out.shape, (wanted,))
        for index in position:
            approx = round(index / ratio)
            window = slice(max(0, approx - 400), min(wanted, approx + 400))
            first_peak = window.start + int(np.argmax(np.abs(first_out[window])))
            second_peak = window.start + int(np.argmax(np.abs(second_out[window])))
            self.assertEqual(first_peak, second_peak)

    def test_stereo_channels_remain_independent_and_relative_levels_are_kept(self) -> None:
        left = tone(hz=440, amplitude=0.2)
        right = tone(hz=880, amplitude=0.4)
        samples = np.column_stack([left, right]).astype(np.float32)
        result = transform_stem(samples, 44100, stretch_ratio=1.0, semitones=2.0)
        self.assertEqual(result.shape, samples.shape)
        self.assertAlmostEqual(dominant_frequency(result[:, 0]), 440.0 * 2 ** (2 / 12), delta=2.0)
        self.assertAlmostEqual(dominant_frequency(result[:, 1]), 880.0 * 2 ** (2 / 12), delta=3.0)
        self.assertAlmostEqual(rms(result[:, 1]) / rms(result[:, 0]), 2.0, delta=0.2)

    def test_explicit_target_frames_pads_with_silence_or_trims(self) -> None:
        samples = tone(seconds=1.0)
        padded = transform_stem(samples, 44100, 1.0, 0.0, target_frames=47000)
        self.assertEqual(padded.shape, (47000,))
        np.testing.assert_array_equal(padded[:len(samples)], samples)
        np.testing.assert_array_equal(padded[len(samples):], np.zeros(2900, dtype=np.float32))

        trimmed = transform_stem(samples, 44100, 1.0, 0.0, target_frames=30000)
        self.assertEqual(trimmed.shape, (30000,))
        np.testing.assert_array_equal(trimmed, samples[:30000])

    def test_target_frames_aligns_engine_output_to_shared_length(self) -> None:
        samples = tone(seconds=1.0)
        result = transform_stem(samples, 44100, 1.1, 0.0, target_frames=41000)
        self.assertEqual(result.shape, (41000,))

    def test_rejects_invalid_audio_and_parameters(self) -> None:
        samples = tone(seconds=0.1)
        cases = [
            (np.zeros((0,), dtype=np.float32), 44100, 1.0, 0.0, None),
            (samples, 0, 1.0, 0.0, None),
            (samples, 44100, 0.0, 0.0, None),
            (samples, 44100, math.inf, 0.0, None),
            (samples, 44100, 1.0, math.nan, None),
            (samples, 44100, 1.0, 0.0, 0),
            (np.zeros((10, 2, 1), dtype=np.float32), 44100, 1.0, 0.0, None),
        ]
        for signal, rate, ratio, semitones, target in cases:
            with self.subTest(signal=getattr(signal, "shape", None), rate=rate,
                              ratio=ratio, semitones=semitones, target=target):
                with self.assertRaises(ValueError):
                    transform_stem(signal, rate, ratio, semitones, target_frames=target)


class TransformWavTest(unittest.TestCase):
    def test_writes_float_wav_with_same_rate_channels_and_target_length(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.wav"
            destination = Path(directory) / "stems" / "matched.wav"
            samples = np.column_stack([tone(hz=440, amplitude=0.2),
                                       tone(hz=880, amplitude=0.2)]).astype(np.float32)
            sf.write(source, samples, 44100, subtype="FLOAT")
            frames = transform_wav(source, destination, stretch_ratio=1.2, semitones=0.0)
            wanted = expected_frames(len(samples), 1.2)
            self.assertEqual(frames, wanted)
            info = sf.info(destination)
            self.assertEqual(info.samplerate, 44100)
            self.assertEqual(info.channels, 2)
            self.assertEqual(info.subtype, "FLOAT")
            output, rate = sf.read(destination, dtype="float32")
            self.assertEqual(rate, 44100)
            self.assertEqual(output.shape, (wanted, 2))
            self.assertTrue(np.isfinite(output).all())
            self.assertGreater(rms(output) / rms(samples), 0.9)
            self.assertLess(rms(output) / rms(samples), 1.1)

    def test_invalid_source_does_not_create_destination(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "bad.wav"
            destination = Path(directory) / "out.wav"
            source.write_bytes(b"not audio")
            with self.assertRaises(Exception):
                transform_wav(source, destination, 1.0, 0.0)
            self.assertFalse(destination.exists())


if __name__ == "__main__":
    unittest.main()

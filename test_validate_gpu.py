"""Integration check for #2. Requires the real checkpoint and CUDA."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

import numpy as np
import soundfile as sf
import torch
import validate_gpu


class DeviceSelectionTest(unittest.TestCase):
    def test_detection_and_forced_modes(self) -> None:
        with patch.object(torch.cuda, 'is_available', return_value=False), \
             patch.object(torch.backends.mps, 'is_available', return_value=False):
            self.assertEqual(validate_gpu.select_device('auto'), 'cpu')
            with self.assertRaisesRegex(RuntimeError, 'No supported'):
                validate_gpu.select_device('gpu')
        with patch.object(torch.cuda, 'is_available', return_value=True), \
             patch.object(torch.backends.mps, 'is_available', return_value=True):
            self.assertEqual(validate_gpu.select_device('auto'), 'cuda')
            self.assertEqual(validate_gpu.select_device('cpu'), 'cpu')
        with patch.object(torch.cuda, 'is_available', return_value=False), \
             patch.object(torch.backends.mps, 'is_available', return_value=True):
            self.assertEqual(validate_gpu.select_device('gpu'), 'mps')

    def test_auto_retries_failed_gpu_on_cpu_but_forced_gpu_fails(self) -> None:
        model = MagicMock()
        audio = torch.zeros(1)
        with patch.object(validate_gpu, 'apply_model', side_effect=[RuntimeError('GPU failure'), ['stems']]) as apply:
            self.assertEqual(validate_gpu.infer(model, audio, 'mps', 'auto'), ('stems', 'cpu'))
            self.assertEqual([call.kwargs['device'] for call in apply.call_args_list], ['mps', 'cpu'])
        with patch.object(validate_gpu, 'apply_model', side_effect=RuntimeError('GPU failure')) as apply:
            with self.assertRaisesRegex(RuntimeError, 'GPU failure'):
                validate_gpu.infer(model, audio, 'mps', 'gpu')
            self.assertEqual(apply.call_count, 1)


class SeparationTest(unittest.TestCase):
    def check_run_preserves_whole_song_timing(self, device: str) -> None:
        with tempfile.TemporaryDirectory(dir="media") as directory:
            source = Path(directory) / "tone.wav"
            output = Path(directory) / "stems"
            # Cross the model's 7.8-second segment boundary.
            sf.write(source, np.sin(np.arange(441000) * 0.03) * 0.1, 44100)
            subprocess.run([sys.executable, "validate_gpu.py", source, output, '--device', device], check=True)
            report = json.loads((output / "report.json").read_text())
            self.assertEqual(report["device"], 'cuda' if device == 'gpu' else 'cpu')
            if device == 'gpu':
                self.assertGreater(report["peak_allocated_mib"], 0)
            self.assertGreater(report["seconds"], 0)
            for name in ("vocals", "drums", "bass", "guitar", "other", "piano"):
                with self.subTest(stem=name):
                    samples, rate = sf.read(output / f"{name}.wav")
                    self.assertEqual(rate, 44100)
                    self.assertEqual(samples.shape, (441000, 2))
                    self.assertTrue(np.isfinite(samples).all())

    def test_cpu_run_preserves_whole_song_timing(self) -> None:
        self.check_run_preserves_whole_song_timing('cpu')

    @unittest.skipUnless(torch.cuda.is_available(), 'Requires CUDA')
    def test_gpu_run_preserves_whole_song_timing(self) -> None:
        self.check_run_preserves_whole_song_timing('gpu')

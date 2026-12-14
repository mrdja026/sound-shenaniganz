"""Integration check for #2. Requires the real checkpoint and CUDA."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
import soundfile as sf


class SeparationTest(unittest.TestCase):
    def test_gpu_run_preserves_whole_song_timing(self) -> None:
        with tempfile.TemporaryDirectory(dir="media") as directory:
            source = Path(directory) / "tone.wav"
            output = Path(directory) / "stems"
            # Cross the model's 7.8-second segment boundary.
            sf.write(source, np.sin(np.arange(441000) * 0.03) * 0.1, 44100)
            subprocess.run([sys.executable, "validate_gpu.py", source, output], check=True)
            report = json.loads((output / "report.json").read_text())
            self.assertGreater(report["peak_allocated_mib"], 0)
            self.assertGreater(report["seconds"], 0)
            for name in ("vocals", "drums", "bass", "guitar", "other", "piano"):
                with self.subTest(stem=name):
                    samples, rate = sf.read(output / f"{name}.wav")
                    self.assertEqual(rate, 44100)
                    self.assertEqual(samples.shape, (441000, 2))
                    self.assertTrue(np.isfinite(samples).all())

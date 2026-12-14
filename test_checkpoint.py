import tempfile
import unittest
from pathlib import Path

from validate_gpu import ensure_checkpoint


class CheckpointTest(unittest.TestCase):
    def test_failed_download_does_not_install_partial_weights(self) -> None:
        with tempfile.TemporaryDirectory(dir="media") as root:
            target = Path(root) / "model.th"
            source = Path(root) / "bad.th"
            source.write_bytes(b"incomplete")
            with self.assertRaisesRegex(ValueError, "digest"):
                ensure_checkpoint(target, source.resolve().as_uri())
            self.assertFalse(target.exists())

"""Entry point for the packaged local audio processor."""
import runpy
import sys

MODULES = {
    "separation": "validate_gpu",
    "analysis": "analyze_audio",
    "transform": "transform_audio",
}

if len(sys.argv) < 2 or sys.argv[1] not in MODULES:
    raise SystemExit("Expected separation, analysis, or transform")
module = MODULES[sys.argv.pop(1)]
runpy.run_module(module, run_name="__main__")

"""Start the bundled backend with imports pinned to the application directory."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path[:0] = [str(ROOT / "visualizer"), str(ROOT)]

from server import serve

if __name__ == "__main__":
    serve(0, desktop=True)

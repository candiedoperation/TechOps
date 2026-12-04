"""Launcher that lets ``python app.py`` run the real entrypoint in ``src/app.py``.

It puts ``src`` and the project root on ``sys.path`` first, so imports such as ``Chat`` and ``listeners`` resolve, and
then executes ``src/app.py`` as ``__main__`` so its ``if __name__ == "__main__"`` block starts the bot.
"""

import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# Slice-assign at the front so these folders take priority over any installed package with the same name.
sys.path[:0] = [str(ROOT / "src"), str(ROOT)]
runpy.run_path(str(ROOT / "src" / "app.py"), run_name="__main__")

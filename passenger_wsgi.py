"""Entry point for cPanel "Setup Python App" (Phusion Passenger).

Setup Python App settings:
  Application root:  inkwell
  Application URL:   docs.mintbig.com
  Startup file:      passenger_wsgi.py
  Entry point:       application
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

from config.wsgi import application  # noqa: E402,F401

"""
cPanel Phusion Passenger WSGI entrypoint.
Place repository outside `public_html` (e.g. `~/till_app/`) and set Startup File
to `passenger_wsgi.py` with Application Entry Point `application`.
"""
import os
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "backend.config.settings.prod")

from backend.config.wsgi import application  # noqa: E402, F401

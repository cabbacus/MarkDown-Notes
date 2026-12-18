#!/usr/bin/env python
"""Django's command-line utility. Lives at the repo root so the same commands
work locally and on cPanel (`cd ~/inkwell && python manage.py ...`)."""

import os
import sys
from pathlib import Path


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    from django.core.management import execute_from_command_line

    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()

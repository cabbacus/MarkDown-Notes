from pathlib import Path

import environ

# repo root: <root>/backend/config/settings/_env.py → parents[3]
ROOT_DIR = Path(__file__).resolve().parents[3]
BACKEND_DIR = ROOT_DIR / "backend"

env = environ.Env(
    DJANGO_ENV=(str, "dev"),
    DEBUG=(bool, False),
)

_env_file = ROOT_DIR / ".env"
if _env_file.exists():
    environ.Env.read_env(_env_file)

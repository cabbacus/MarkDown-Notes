from .base import *  # noqa: F401,F403
from .base import env

DEBUG = env.bool("DEBUG", default=True)

# Vite dev server (5173) proxies /api and /admin to Django (8000).
CSRF_TRUSTED_ORIGINS = env.list(
    "CSRF_TRUSTED_ORIGINS", default=["http://localhost:5173", "http://127.0.0.1:5173"]
)

EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

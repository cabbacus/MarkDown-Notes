from ._env import BACKEND_DIR, ROOT_DIR, env

SECRET_KEY = env("SECRET_KEY")
DEBUG = env("DEBUG")
ALLOWED_HOSTS = env.list("ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])
CSRF_TRUSTED_ORIGINS = env.list("CSRF_TRUSTED_ORIGINS", default=[])
SITE_URL = env("SITE_URL", default="http://localhost:5173")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "apps.accounts",
    "apps.core",
    "apps.clients",
    "apps.jobs",
    "apps.documents",
    "apps.shares",
    "apps.notes",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.middleware.PrivateSiteHeadersMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BACKEND_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# PostgreSQL 14+  →  postgres://user:pass@host:5432/name
# MySQL 8 / MariaDB 10.5+ (cPanel)  →  mysql://user:pass@localhost:3306/name
DATABASES = {"default": env.db("DATABASE_URL")}
DATABASES["default"]["CONN_MAX_AGE"] = env.int("DB_CONN_MAX_AGE", default=60)
if DATABASES["default"]["ENGINE"] == "django.db.backends.mysql":
    DATABASES["default"]["OPTIONS"] = {
        "charset": "utf8mb4",  # full Unicode (emoji etc.)
        "init_command": "SET sql_mode='STRICT_TRANS_TABLES'",
        "isolation_level": "read committed",
    }
    DATABASES["default"]["TEST"] = {"CHARSET": "utf8mb4", "COLLATION": "utf8mb4_unicode_ci"}

SILENCED_SYSTEM_CHECKS = [
    # MariaDB can't build the Lower(email) unique constraint. Not needed there:
    # the plain UNIQUE(email) uses a case-insensitive collation, and emails are
    # lowercased on save anyway (tested in test_email_unique_case_insensitive).
    "models.W044",
]

# No Redis on cPanel: the database cache is used for rate limiting etc.
# Create the table once with `python manage.py createcachetable`.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "django_cache",
    }
}

AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = env("TIME_ZONE", default="UTC")
# Hour (in TIME_ZONE) the daily note summary goes out to people who chose it.
DAILY_SUMMARY_HOUR = env.int("DAILY_SUMMARY_HOUR", default=8)
USE_I18N = True
USE_TZ = True

# Static files: Django admin assets + the React build (frontend/dist),
# both served by WhiteNoise. Vite builds with base "/static/".
STATIC_URL = "/static/"
STATIC_ROOT = ROOT_DIR / "staticfiles"
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
STATICFILES_DIRS = [FRONTEND_DIST] if FRONTEND_DIST.exists() else []
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    # WhiteNoise compression without threads (cPanel limits threads per account).
    "staticfiles": {"BACKEND": "apps.core.storage.SequentialCompressedStaticFilesStorage"},
}
WHITENOISE_IMMUTABLE_FILE_TEST = r"^.+/assets/.+-[0-9a-zA-Z_-]{8,}\.(js|css|woff2?|png|svg|jpg|webp)$"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Sessions: cookie only for this host (never .mintbig.com).
SESSION_COOKIE_DOMAIN = None
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 60 * 60 * 24 * 14  # 14 days
CSRF_COOKIE_SAMESITE = "Lax"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "apps.accounts.permissions.IsAuthenticatedPasswordOk",
    ],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    # Uses the database cache (no Redis on cPanel).
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.ScopedRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "login": env("THROTTLE_LOGIN", default="10/min"),
        "password_reset": env("THROTTLE_PASSWORD_RESET", default="5/hour"),
        "token": env("THROTTLE_TOKEN", default="30/min"),
        "image_upload": env("THROTTLE_IMAGE_UPLOAD", default="200/hour"),
        "notes": env("THROTTLE_NOTES", default="120/hour"),
        "search": env("THROTTLE_SEARCH", default="60/min"),
    },
}

# Accounts
INVITE_TTL_DAYS = 7
PASSWORD_RESET_TIMEOUT = 60 * 60 * 2  # reset links valid 2 hours
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", default="Inkwell <docs@mintbig.com>")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "%(asctime)s %(levelname)s %(name)s: %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}

APP_VERSION = env("APP_VERSION", default="dev")

# Images: pasted/dropped screenshots go to Cloudinary (cloudinary://<key>:<secret>@<cloud_name>)
CLOUDINARY_URL = env("CLOUDINARY_URL", default="")
CLOUDINARY_FOLDER = env("CLOUDINARY_FOLDER", default="inkwell")
IMAGE_MAX_BYTES = env.int("IMAGE_MAX_BYTES", default=10 * 1024 * 1024)

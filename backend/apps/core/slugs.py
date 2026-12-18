import re

from django.core.exceptions import ValidationError
from django.utils.text import slugify

SLUG_MAX = 80
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$")

# First URL segment can't be one of these (spec §4.4): app routes, API, and
# folders on the server that .htaccess blocks.
RESERVED_TOP_LEVEL = frozenset({
    "app", "api", "admin", "login", "logout", "invite", "reset", "forgot-password", "s",
    "static", "staticfiles", "media", "assets", "health", "backend", "frontend", "scripts",
    "doc", "docs", "tmp", "logs",
})
# Second segment under /app/<client>/<project> can't clash with /app/<page>/<sub>.
RESERVED_APP_PAGES = frozenset({"account", "clients", "team", "inbox", "settings", "new", "projects"})
RESERVED_CLIENT_SLUGS = RESERVED_TOP_LEVEL | RESERVED_APP_PAGES

SLUG_HELP = "Use lowercase letters, numbers and hyphens (max 80), starting and ending with a letter or number."


def validate_slug(value: str):
    if not SLUG_RE.match(value or ""):
        raise ValidationError(SLUG_HELP)


def validate_client_slug(value: str):
    validate_slug(value)
    if value in RESERVED_CLIENT_SLUGS:
        raise ValidationError(f"“{value}” is reserved by the app. Choose another.")


def make_slug(text: str, fallback: str = "item") -> str:
    # Django's slugify keeps "_", which our URLs don't allow.
    base = re.sub(r"[-_]+", "-", slugify(text or ""))[:SLUG_MAX].strip("-")
    return base or fallback


def unique_slug(text: str, taken, fallback: str = "item") -> str:
    """Slug from `text`, adding -2, -3, … until `taken(slug)` is False."""
    base = make_slug(text, fallback)
    slug, n = base, 2
    while taken(slug):
        suffix = f"-{n}"
        slug = base[: SLUG_MAX - len(suffix)].rstrip("-") + suffix
        n += 1
    return slug

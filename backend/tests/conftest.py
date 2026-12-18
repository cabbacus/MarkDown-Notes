import pytest
from django.core.cache import cache


@pytest.fixture(autouse=True)
def _test_settings(settings):
    # Throttling uses the cache; locmem avoids needing the DB cache table in tests.
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    settings.SITE_URL = "https://docs.mintbig.com"
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    settings.PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]  # tests only: fast
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def password():
    return "Correct-Horse-42"


@pytest.fixture
def admin_user(django_user_model, password):
    return django_user_model.objects.create_user("admin@mintbig.com", password, role="admin", name="Chirag")


@pytest.fixture
def member(django_user_model, password):
    return django_user_model.objects.create_user("member@mintbig.com", password, role="member", name="Mia")


@pytest.fixture
def admin_client(admin_user):
    from django.test import Client

    c = Client()  # own instance: can be used together with member_client
    c.force_login(admin_user)
    return c


@pytest.fixture
def member_client(member):
    from django.test import Client

    c = Client()
    c.force_login(member)
    return c

import pytest
from django.core.exceptions import ValidationError

from apps.core.slugs import SLUG_RE, make_slug, unique_slug, validate_client_slug


@pytest.mark.parametrize("text, expected", [
    ("Acme Corp", "acme-corp"),
    ("my_project  v2", "my-project-v2"),
    ("Café Déjà Vu", "cafe-deja-vu"),
    ("--Hello--World--", "hello-world"),
    ("!!!", "item"),
    ("", "item"),
    ("x" * 120, "x" * 80),
])
def test_make_slug(text, expected):
    slug = make_slug(text)
    assert slug == expected
    assert SLUG_RE.match(slug)


def test_unique_slug_suffix_respects_max_length():
    taken = {"a" * 80}
    slug = unique_slug("a" * 100, lambda s: s in taken)
    assert slug == "a" * 78 + "-2"
    assert len(slug) == 80


def test_reserved_client_slug():
    with pytest.raises(ValidationError):
        validate_client_slug("api")
    validate_client_slug("acme")

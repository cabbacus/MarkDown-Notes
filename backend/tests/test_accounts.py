import pytest
from django.contrib.auth import authenticate, get_user_model
from django.db import IntegrityError

User = get_user_model()


@pytest.mark.django_db
def test_create_user_lowercases_email_and_defaults_to_member():
    u = User.objects.create_user("Chirag@MintBig.com", "a-long-password-1")
    assert u.email == "chirag@mintbig.com"
    assert u.role == User.Role.MEMBER
    assert not u.is_staff


@pytest.mark.django_db
def test_superuser_is_admin_role():
    u = User.objects.create_superuser("admin@mintbig.com", "a-long-password-1")
    assert u.is_admin and u.is_staff and u.is_superuser


@pytest.mark.django_db
def test_email_unique_case_insensitive():
    User.objects.create_user("a@mintbig.com", "x")
    with pytest.raises(IntegrityError):
        User.objects.create_user("A@MINTBIG.COM", "x")


@pytest.mark.django_db
def test_login_with_email_any_case():
    User.objects.create_user("staff@mintbig.com", "a-long-password-1")
    assert authenticate(username="Staff@MintBig.com", password="a-long-password-1") is not None
    assert authenticate(username="staff@mintbig.com", password="wrong") is None

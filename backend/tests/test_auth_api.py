import re
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.core import mail
from django.test import Client
from django.utils import timezone

from apps.accounts.models import Invite
from apps.jobs.runner import run_pending

User = get_user_model()
pytestmark = pytest.mark.django_db


def post(client, url, data=None):
    return client.post(url, data or {}, content_type="application/json")


def patch(client, url, data):
    return client.patch(url, data, content_type="application/json")


def link_from_last_email(pattern):
    body = mail.outbox[-1].body
    m = re.search(pattern, body)
    assert m, body
    return m


# ------------------------------------------------------------------ login / me

def test_no_signup_endpoint(client):
    assert post(client, "/api/auth/signup", {"email": "x@y.com"}).status_code == 404


def test_login_logout_me(client, member, password):
    assert client.get("/api/auth/me").status_code == 403

    r = post(client, "/api/auth/login", {"email": "MEMBER@mintbig.com", "password": password})
    assert r.status_code == 200
    assert r.json()["email"] == "member@mintbig.com"
    assert r.json()["role"] == "member"

    assert client.get("/api/auth/me").json()["name"] == "Mia"
    assert post(client, "/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 403


def test_login_wrong_password_generic_error(client, member):
    r = post(client, "/api/auth/login", {"email": "member@mintbig.com", "password": "nope"})
    assert r.status_code == 400
    assert r.json()["detail"] == "Email or password is incorrect."
    r = post(client, "/api/auth/login", {"email": "ghost@mintbig.com", "password": "nope"})
    assert r.json()["detail"] == "Email or password is incorrect."


def test_disabled_user_cannot_login_and_is_signed_out(client, member, password):
    post(client, "/api/auth/login", {"email": member.email, "password": password})
    member.is_active = False
    member.save()
    assert client.get("/api/auth/me").status_code == 403
    r = post(client, "/api/auth/login", {"email": member.email, "password": password})
    assert r.status_code == 400


def test_login_is_rate_limited(client, member):
    codes = [post(client, "/api/auth/login", {"email": member.email, "password": "x"}).status_code
             for _ in range(11)]
    assert codes[-1] == 429


def test_login_requires_csrf(member, password):
    c = Client(enforce_csrf_checks=True)
    r = c.post("/api/auth/login", {"email": member.email, "password": password}, content_type="application/json")
    assert r.status_code == 403

    c.get("/api/auth/csrf")
    token = c.cookies["csrftoken"].value
    r = c.post("/api/auth/login", {"email": member.email, "password": password},
               content_type="application/json", HTTP_X_CSRFTOKEN=token)
    assert r.status_code == 200


# ------------------------------------------------------------------ passwords

def test_change_password(member_client, member, password):
    r = post(member_client, "/api/auth/password/change",
             {"current_password": "wrong", "new_password": "Another-Strong-77"})
    assert r.status_code == 400 and "current_password" in r.json()

    r = post(member_client, "/api/auth/password/change",
             {"current_password": password, "new_password": "short"})
    assert r.status_code == 400 and "new_password" in r.json()

    r = post(member_client, "/api/auth/password/change",
             {"current_password": password, "new_password": "Another-Strong-77"})
    assert r.status_code == 200
    member.refresh_from_db()
    assert member.check_password("Another-Strong-77")
    assert member_client.get("/api/auth/me").status_code == 200  # still signed in


def test_password_reset_flow(client, member, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        assert post(client, "/api/auth/password/reset", {"email": "Member@MintBig.com"}).status_code == 204
    assert len(mail.outbox) == 1
    m = link_from_last_email(r"https://docs\.mintbig\.com/reset/([^/\s]+)/([^/\s]+)")
    uid, token = m.groups()

    r = post(client, "/api/auth/password/reset/confirm", {"uid": uid, "token": token, "new_password": "Brand-New-Pass-9"})
    assert r.status_code == 204
    member.refresh_from_db()
    assert member.check_password("Brand-New-Pass-9")

    # link works once
    r = post(client, "/api/auth/password/reset/confirm", {"uid": uid, "token": token, "new_password": "Other-New-Pass-9"})
    assert r.status_code == 400


def test_password_reset_unknown_email_same_answer(client, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        assert post(client, "/api/auth/password/reset", {"email": "ghost@mintbig.com"}).status_code == 204
    assert mail.outbox == []


def test_forced_password_change_blocks_api(admin_client, client, password):
    r = post(admin_client, "/api/users", {"email": "temp@mintbig.com", "name": "Tem",
                                          "role": "member", "temporary_password": "Temp-Pass-12345"})
    assert r.status_code == 201
    assert r.json()["must_change_password"] is True

    c = Client()
    post(c, "/api/auth/login", {"email": "temp@mintbig.com", "password": "Temp-Pass-12345"})
    assert c.get("/api/auth/me").json()["must_change_password"] is True
    assert c.get("/api/users").status_code == 403  # blocked until changed (and not admin anyway)

    r = post(c, "/api/auth/password/change", {"current_password": "Temp-Pass-12345", "new_password": "My-Own-Pass-321"})
    assert r.status_code == 200
    assert r.json()["must_change_password"] is False


# ------------------------------------------------------------------ invites

def invite(admin_client, email="new@mintbig.com", role="member", capture=None):
    with capture(execute=True):
        r = post(admin_client, "/api/invites", {"email": email, "role": role, "message": "Welcome!"})
    assert r.status_code == 201, r.json()
    token = link_from_last_email(r"https://docs\.mintbig\.com/invite/(\S+)").group(1)
    return r.json(), token


def test_invite_accept_flow(admin_client, django_capture_on_commit_callbacks):
    data, token = invite(admin_client, role="viewer", capture=django_capture_on_commit_callbacks)
    assert data["status"] == "pending"
    assert "Chirag invited you" in mail.outbox[-1].subject
    assert not Invite.objects.filter(token_hash__contains=token).exists()  # raw token never stored

    c = Client()
    info = c.get(f"/api/auth/invites/{token}").json()
    assert info == {**info, "email": "new@mintbig.com", "role": "viewer", "invited_by": "Chirag"}

    r = post(c, f"/api/auth/invites/{token}", {"name": "Nia", "password": "weak"})
    assert r.status_code == 400 and "password" in r.json()

    r = post(c, f"/api/auth/invites/{token}", {"name": "Nia", "password": "Viewer-Pass-2026"})
    assert r.status_code == 201
    assert r.json()["role"] == "viewer"
    assert c.get("/api/auth/me").json()["email"] == "new@mintbig.com"  # signed in

    # single use
    assert Client().get(f"/api/auth/invites/{token}").status_code == 404


def test_invite_expired_or_revoked(admin_client, django_capture_on_commit_callbacks):
    data, token = invite(admin_client, capture=django_capture_on_commit_callbacks)
    Invite.objects.filter(pk=data["id"]).update(expires_at=timezone.now() - timedelta(minutes=1))
    assert Client().get(f"/api/auth/invites/{token}").status_code == 404

    data, token = invite(admin_client, email="two@mintbig.com", capture=django_capture_on_commit_callbacks)
    assert post(admin_client, f"/api/invites/{data['id']}/revoke").status_code == 204
    assert Client().get(f"/api/auth/invites/{token}").status_code == 404


def test_resend_replaces_token(admin_client, django_capture_on_commit_callbacks):
    data, old = invite(admin_client, capture=django_capture_on_commit_callbacks)
    with django_capture_on_commit_callbacks(execute=True):
        assert post(admin_client, f"/api/invites/{data['id']}/resend").status_code == 200
    new = link_from_last_email(r"/invite/(\S+)").group(1)
    assert new != old
    assert Client().get(f"/api/auth/invites/{old}").status_code == 404
    assert Client().get(f"/api/auth/invites/{new}").status_code == 200


def test_reinvite_same_email_revokes_previous(admin_client, django_capture_on_commit_callbacks):
    _, first = invite(admin_client, capture=django_capture_on_commit_callbacks)
    _, second = invite(admin_client, capture=django_capture_on_commit_callbacks)
    assert Client().get(f"/api/auth/invites/{first}").status_code == 404
    assert Client().get(f"/api/auth/invites/{second}").status_code == 200
    assert len(admin_client.get("/api/invites").json()) == 1


def test_cannot_invite_existing_user(admin_client, member):
    r = post(admin_client, "/api/invites", {"email": "MEMBER@mintbig.com", "role": "member"})
    assert r.status_code == 400 and "email" in r.json()


def test_invite_email_retried_by_cron_if_immediate_send_fails(admin_client, settings, django_capture_on_commit_callbacks):
    settings.EMAIL_BACKEND = "tests.failing_email.Backend"
    with django_capture_on_commit_callbacks(execute=True):
        r = post(admin_client, "/api/invites", {"email": "later@mintbig.com", "role": "member"})
    assert r.status_code == 201  # request still succeeds
    assert mail.outbox == []

    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    from apps.jobs.models import Job
    Job.objects.update(run_after=timezone.now())
    run_pending(max_seconds=5)
    assert len(mail.outbox) == 1


# ------------------------------------------------------------------ admin: permissions + users

def test_member_cannot_use_admin_endpoints(member_client):
    assert member_client.get("/api/users").status_code == 403
    assert member_client.get("/api/invites").status_code == 403
    assert post(member_client, "/api/invites", {"email": "a@b.com", "role": "admin"}).status_code == 403


def test_admin_changes_role_and_disables(admin_client, member):
    r = patch(admin_client, f"/api/users/{member.pk}", {"role": "viewer", "is_active": False})
    assert r.status_code == 200
    member.refresh_from_db()
    assert member.role == "viewer" and not member.is_active


def test_admin_cannot_demote_or_disable_self(admin_client, admin_user):
    assert patch(admin_client, f"/api/users/{admin_user.pk}", {"role": "member"}).status_code == 400
    assert patch(admin_client, f"/api/users/{admin_user.pk}", {"is_active": False}).status_code == 400
    assert patch(admin_client, f"/api/users/{admin_user.pk}", {"name": "Chirag P"}).status_code == 200


def test_last_admin_protected(admin_client, admin_user, django_user_model, password):
    other = django_user_model.objects.create_user("boss@mintbig.com", password, role="admin")
    assert patch(admin_client, f"/api/users/{other.pk}", {"role": "member"}).status_code == 200
    # admin_user is now the only admin; another admin can't remove them, and they can't remove themselves
    assert patch(admin_client, f"/api/users/{admin_user.pk}", {"role": "member"}).status_code == 400


def test_email_is_read_only_on_update(admin_client, member):
    patch(admin_client, f"/api/users/{member.pk}", {"email": "hacked@x.com"})
    member.refresh_from_db()
    assert member.email == "member@mintbig.com"

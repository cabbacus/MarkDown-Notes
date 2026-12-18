"""Step 10: two-step sign-in, note email settings + daily summary, search, project template."""

from datetime import datetime, timedelta
from datetime import timezone as dt_timezone

import pytest
from django.core import mail
from django.test import Client as HttpClient
from django.utils import timezone

from apps.accounts import totp
from apps.clients.models import Client, ClientContact, Project, ProjectMember
from apps.documents.models import Document
from apps.jobs.models import Job
from apps.jobs.registry import get_handler, schedule_recurring
from apps.notes.models import Note
from apps.notes.tasks import _next_summary

pytestmark = pytest.mark.django_db

P = "/api/clients/acme/projects/portal"


@pytest.fixture(autouse=True)
def _run_jobs_now(monkeypatch):
    monkeypatch.setattr("django.db.transaction.on_commit", lambda func, *a, **k: func())


def post(c, url, data=None):
    return c.post(url, data or {}, content_type="application/json")


def patch(c, url, data):
    return c.patch(url, data, content_type="application/json")


def login(c, email, password):
    return post(c, "/api/auth/login", {"email": email, "password": password})


def enable_2fa(c):
    setup = post(c, "/api/auth/2fa/setup").json()
    assert setup["qr_image"].startswith("data:image/svg+xml") and setup["otpauth_uri"].startswith("otpauth://totp/Inkwell")
    r = post(c, "/api/auth/2fa/enable", {"code": totp.code_at(setup["secret"])})
    assert r.status_code == 200, r.json()
    return setup["secret"], r.json()["recovery_codes"]


# ------------------------------------------------------------ TOTP

def test_totp_matches_rfc6238_vector():
    # RFC 6238 appendix B, SHA-1 key "12345678901234567890", T=59 → 94287082 (last 6 digits: 287082)
    import base64
    secret = base64.b32encode(b"12345678901234567890").decode()
    assert totp.code_at(secret, now=59) == "287082"
    assert totp.verify(secret, "287 082", now=59) == 1
    assert totp.verify(secret, "287082", last_step=1, now=59) is None  # used once already


# ------------------------------------------------------------ two-step sign-in

def test_two_step_sign_in(member, member_client, password, monkeypatch):
    clock = [1_800_000_000.0]
    monkeypatch.setattr(totp, "_now", lambda: clock[0])
    secret, codes = enable_2fa(member_client)
    assert len(codes) == 10
    assert member_client.get("/api/auth/me").json()["two_factor_enabled"] is True

    c = HttpClient()
    r = login(c, member.email, password).json()
    assert r == {"two_factor_required": True}
    assert c.get("/api/auth/me").status_code in (401, 403)  # not signed in yet

    assert post(c, "/api/auth/login/2fa", {"code": "000000"}).status_code == 400
    # The code used to switch it on can't be used again
    assert post(c, "/api/auth/login/2fa", {"code": totp.code_at(secret)}).status_code == 400
    clock[0] += totp.STEP
    r = post(c, "/api/auth/login/2fa", {"code": totp.code_at(secret)})
    assert r.status_code == 200 and r.json()["email"] == member.email
    assert c.get("/api/auth/me").status_code == 200


def test_recovery_code_works_once(member, member_client, password):
    _, codes = enable_2fa(member_client)
    c = HttpClient()
    login(c, member.email, password)
    assert post(c, "/api/auth/login/2fa", {"code": codes[3].upper()}).status_code == 200
    c2 = HttpClient()
    login(c2, member.email, password)
    assert post(c2, "/api/auth/login/2fa", {"code": codes[3]}).status_code == 400
    member.refresh_from_db()
    assert len(member.recovery_codes) == 9


def test_too_many_wrong_codes_restart_sign_in(member, member_client, password):
    _, codes = enable_2fa(member_client)
    c = HttpClient()
    login(c, member.email, password)
    for _ in range(5):
        assert post(c, "/api/auth/login/2fa", {"code": "111111"}).status_code == 400
    r = post(c, "/api/auth/login/2fa", {"code": codes[0]})
    assert r.status_code == 400 and r.json()["restart"] is True


def test_no_second_step_without_password(member, member_client):
    enable_2fa(member_client)
    r = post(HttpClient(), "/api/auth/login/2fa", {"code": "123456"})
    assert r.status_code == 400 and r.json()["restart"] is True


def test_enable_needs_a_correct_code(member_client):
    post(member_client, "/api/auth/2fa/setup")
    assert post(member_client, "/api/auth/2fa/enable", {"code": "000000"}).status_code == 400
    assert post(HttpClient(), "/api/auth/2fa/enable", {"code": "000000"}).status_code in (401, 403)


def test_disable_and_new_codes_need_password(member, member_client, password):
    _, old = enable_2fa(member_client)
    assert post(member_client, "/api/auth/2fa/recovery-codes", {"password": "wrong"}).status_code == 400
    new = post(member_client, "/api/auth/2fa/recovery-codes", {"password": password}).json()["recovery_codes"]
    assert set(new).isdisjoint(old)
    assert post(member_client, "/api/auth/2fa/disable", {"password": "wrong"}).status_code == 400
    r = post(member_client, "/api/auth/2fa/disable", {"password": password}).json()
    assert r["two_factor_enabled"] is False
    assert login(HttpClient(), member.email, password).json()["email"] == member.email


def test_admin_can_reset_someones_2fa(member, member_client, admin_client, password):
    enable_2fa(member_client)
    assert post(member_client, f"/api/users/{member.pk}/reset-2fa").status_code == 403
    r = post(admin_client, f"/api/users/{member.pk}/reset-2fa").json()
    assert r["two_factor_enabled"] is False
    assert "email" in login(HttpClient(), member.email, password).json()


# ------------------------------------------------------------ note emails

@pytest.fixture
def project(admin_user, member):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    ProjectMember.objects.create(project=p, user=member, role="editor")
    return p


@pytest.fixture
def published(admin_client, project, admin_user):
    Document.objects.create(project=project, title="Login", slug="login", owner=admin_user,
                            draft_content="# Login\n\nUsers pay by card or bank transfer.\n")
    Document.objects.create(project=project, title="Billing", slug="billing", owner=admin_user,
                            draft_content="# Billing\n\nInvoices go out monthly.\n")
    for slug in ("login", "billing"):
        assert post(admin_client, f"{P}/documents/{slug}/publish").status_code == 201
    return project


def client_reader(admin_client, project, email="cara@acme.test", **opts):
    contact = ClientContact.objects.create(client=project.client, email=email, name="Cara")
    link = post(admin_client, f"{P}/shares", {"contact_id": contact.id, "send_email": False, **opts}).json()["link"]
    c = HttpClient()
    assert post(c, "/api/s/open", {"token": link.rsplit("/s/", 1)[1]}).status_code == 200
    return c


NOTES = "/api/reader/clients/acme/projects/portal/documents/login/notes"


def test_note_email_setting(member, member_client, admin_client, published):
    assert patch(member_client, "/api/auth/me", {"note_emails": "daily", "role": "admin"}).json()["role"] == "member"
    member.refresh_from_db()
    assert member.note_emails == "daily" and member.role == "member"
    cara = client_reader(admin_client, published)
    mail.outbox.clear()
    post(cara, NOTES, {"body": "Add PayPal?"})
    assert mail.outbox == []  # daily people don't get it right away


def test_daily_summary(member, member_client, admin_client, published, settings):
    settings.DAILY_SUMMARY_HOUR = 8
    patch(member_client, "/api/auth/me", {"note_emails": "daily"})
    cara = client_reader(admin_client, published)
    post(cara, NOTES, {"body": "Add PayPal?", "anchor_quote": "card"})
    post(cara, "/api/reader/clients/acme/projects/portal/documents/billing/notes", {"body": "Weekly please"})
    post(admin_client, NOTES, {"body": "team only", "visibility": "internal"})  # not a client note
    mail.outbox.clear()

    due = timezone.now() + timedelta(minutes=1)
    get_handler("notes.daily_summary")({"due": due.isoformat()})
    assert len(mail.outbox) == 1
    m = mail.outbox[0]
    assert m.to == [member.email] and m.subject == "2 client notes in the last day"
    body = m.body
    assert "Add PayPal?" in body and "Weekly please" in body and "team only" not in body
    assert '"card"' in body and "https://docs.mintbig.com/acme/portal/login?note=" in body

    # The next day's run doesn't repeat them.
    mail.outbox.clear()
    get_handler("notes.daily_summary")({"due": (due + timedelta(days=1)).isoformat()})
    assert mail.outbox == []


def test_daily_summary_is_scheduled_once(settings):
    settings.DAILY_SUMMARY_HOUR = 8
    settings.TIME_ZONE = "UTC"
    now = datetime(2026, 12, 18, 9, 30, tzinfo=dt_timezone.utc)
    assert _next_summary(now) == datetime(2026, 12, 19, 8, 0, tzinfo=dt_timezone.utc)
    assert _next_summary(now.replace(hour=7)) == datetime(2026, 12, 18, 8, 0, tzinfo=dt_timezone.utc)
    schedule_recurring(now)
    schedule_recurring(now)
    jobs = Job.objects.filter(kind="notes.daily_summary")
    assert jobs.count() == 1 and jobs[0].run_after == datetime(2026, 12, 19, 8, 0, tzinfo=dt_timezone.utc)


# ------------------------------------------------------------ search

def test_search_for_team_and_clients(admin_client, member_client, published, admin_user):
    # A draft-only document and an unpublished edit
    Document.objects.create(project=published, title="Secret plan", slug="secret", owner=admin_user,
                            draft_content="# Secret plan\n\nPay by crypto.\n")
    patch(admin_client, f"{P}/documents/billing", {"draft_content": "# Billing\n\nInvoices go out weekly.\n"})

    r = admin_client.get("/api/search", {"q": "pay"}).json()["results"]
    assert {x["slug"] for x in r} == {"login", "secret"}
    login = next(x for x in r if x["slug"] == "login")
    assert login["snippet"]["match"].lower() == "pay" and "card" in login["snippet"]["after"]
    assert next(x for x in r if x["slug"] == "secret")["in_draft"] is True

    # Every word must match
    assert [x["slug"] for x in admin_client.get("/api/search", {"q": "pay transfer"}).json()["results"]] == ["login"]
    assert admin_client.get("/api/search", {"q": "x"}).json()["results"] == []  # too short

    # Members only see their projects
    other = Project.objects.create(client=published.client, name="Other", slug="other")
    Document.objects.create(project=other, title="Pay elsewhere", slug="pay", owner=admin_user, draft_content="pay")
    assert "pay" in {x["slug"] for x in admin_client.get("/api/search", {"q": "pay"}).json()["results"]}
    assert "pay" not in {x["slug"] for x in member_client.get("/api/search", {"q": "pay"}).json()["results"]}

    # Clients: published text of shared documents only
    cara = client_reader(admin_client, published)
    url = "/api/reader/clients/acme/projects/portal/search"
    assert [x["slug"] for x in cara.get(url, {"q": "pay"}).json()["results"]] == ["login"]
    assert cara.get(url, {"q": "weekly"}).json()["results"] == []
    assert [x["slug"] for x in cara.get(url, {"q": "monthly"}).json()["results"]] == ["billing"]
    assert cara.get("/api/search", {"q": "pay"}).status_code in (401, 403)
    only_login = client_reader(admin_client, published, email="lee@acme.test",
                               document_ids=[Document.objects.get(slug="login").pk])
    assert only_login.get(url, {"q": "monthly"}).json()["results"] == []


# ------------------------------------------------------------ project template

def test_project_template_adds_sections_and_starter_doc(admin_client, admin_user):
    Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    r = post(admin_client, "/api/clients/acme/projects", {"name": "App", "default_sections": True})
    assert r.status_code == 201
    p = Project.objects.get(slug="app")
    assert [x.name for x in p.sections.all()] == ["Requirements", "Design", "Meeting notes"]
    d = Document.objects.get(project=p)
    assert d.title == "Requirements" and d.section.name == "Requirements" and d.status == "draft"
    assert "## Acceptance criteria" not in d.draft_content and "**Acceptance criteria**" in d.draft_content

    post(admin_client, "/api/clients/acme/projects", {"name": "Bare"})
    assert not Document.objects.filter(project__slug="bare").exists()

import re
from datetime import timedelta

import pytest
from django.core import mail
from django.test import Client as HttpClient
from django.utils import timezone

from apps.clients.models import Client, ClientContact, Project, ProjectMember, Section
from apps.documents import services
from apps.documents.models import Document
from apps.shares.access import COOKIE
from apps.shares.models import ClientShare

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _run_jobs_now(monkeypatch):
    """Jobs normally run after the transaction commits; in these tests, run them right away."""
    monkeypatch.setattr("django.db.transaction.on_commit", lambda func, *a, **k: func())

P = "/api/clients/acme/projects/portal"
READER = "/api/reader/clients/acme/projects/portal"


def post(c, url, data=None):
    return c.post(url, data or {}, content_type="application/json")


@pytest.fixture
def project(admin_user):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    sec = Section.objects.create(project=p, name="Requirements", slug="requirements")
    for slug, title in [("login", "Login"), ("billing", "Billing")]:
        d = Document.objects.create(project=p, section=sec, title=title, slug=slug, owner=admin_user,
                                    draft_content=f"# {title} one")
        services.publish(d, admin_user)
        d.draft_content = f"# {title} two"
        d.save()
        services.publish(d, admin_user)
    Document.objects.create(project=p, title="Secret draft", slug="secret", owner=admin_user, draft_content="wip")
    return p


@pytest.fixture
def contact(project):
    return ClientContact.objects.create(client=project.client, email="cara@acme.test", name="Cara")


def share(admin_client, **data):
    r = post(admin_client, f"{P}/shares", data)
    assert r.status_code == 201, r.json()
    return r.json()


def token_of(link):
    return link.rsplit("/s/", 1)[1]


def open_link(token, c=None):
    c = c or HttpClient()
    return c, post(c, "/api/s/open", {"token": token})


# ------------------------------------------------------------ creating shares

def test_create_share_emails_link(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, message="Please review")
    assert out["status"] == "active" and out["email"] == "cara@acme.test"
    assert len(mail.outbox) == 1
    msg = mail.outbox[0]
    assert msg.to == ["cara@acme.test"] and "Portal" in msg.subject
    assert out["link"] in msg.body and "Please review" in msg.body
    s = ClientShare.objects.get()
    assert token_of(out["link"]) not in (s.token_hash, s.nonce)  # raw token never stored


def test_share_with_new_email_creates_contact(admin_client, project):
    share(admin_client, email="New@Acme.test", name="Nia", send_email=False)
    assert ClientContact.objects.get(client=project.client).email == "new@acme.test"
    assert mail.outbox == []


def test_copy_link_is_stable_and_new_link_replaces_it(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    link = admin_client.get(f"{P}/shares/{out['id']}/link").json()["link"]
    assert link == out["link"]
    r = post(admin_client, f"{P}/shares/{out['id']}/resend", {"new_link": True, "send_email": False})
    assert r.json()["link"] != link
    _, r = open_link(token_of(link))
    assert r.status_code == 404


def test_viewer_and_outsider_cannot_manage_shares(member, member_client, project, contact):
    assert member_client.get(f"{P}/shares").status_code == 404
    ProjectMember.objects.create(project=project, user=member, role="viewer")
    assert member_client.get(f"{P}/shares").status_code == 403
    assert post(member_client, f"{P}/shares", {"contact_id": contact.id}).status_code == 403


def test_contact_from_other_client_rejected(admin_client, admin_user, project):
    other = Client.objects.create(name="Other", slug="other", created_by=admin_user)
    c = ClientContact.objects.create(client=other, email="x@other.test")
    assert post(admin_client, f"{P}/shares", {"contact_id": c.id}).status_code == 400


# ------------------------------------------------------------ opening a link

def test_open_sets_cookie_and_client_reads_published_docs_only(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    c, r = open_link(token_of(out["link"]))
    assert r.status_code == 200 and r.json()["redirect"] == "/acme/portal"
    cookie = r.cookies[COOKIE]
    assert cookie["httponly"] and token_of(out["link"]) not in cookie.value

    tree = c.get(READER).json()
    assert tree["viewer"]["kind"] == "client" and tree["can_edit"] is False
    slugs = [d["slug"] for s in tree["sections"] for d in s["documents"]] + [d["slug"] for d in tree["documents"]]
    assert sorted(slugs) == ["billing", "login"]  # no drafts
    assert tree["sections"][0]["documents"][0]["versions"] == [tree["sections"][0]["documents"][0]["versions"][0]]

    r = c.get(f"{READER}/documents/login")
    assert r.status_code == 200 and r.json()["content"] == "# Login two"
    assert c.get(f"{READER}/documents/login", {"v": "v1.0"}).status_code == 404  # history off
    assert c.get(f"{READER}/documents/secret").status_code == 404
    s = ClientShare.objects.get()
    assert s.open_count == 1 and s.last_opened_at


def test_history_option_shows_old_versions(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False, can_view_history=True)
    c, _ = open_link(token_of(out["link"]))
    assert c.get(f"{READER}/documents/login", {"v": "v1.0"}).json()["content"] == "# Login one"
    tree = c.get(READER).json()
    assert len(tree["sections"][0]["documents"][0]["versions"]) == 2


def test_chosen_documents_only(admin_client, contact, project):
    login = Document.objects.get(slug="login")
    out = share(admin_client, contact_id=contact.id, send_email=False, document_ids=[login.id])
    c, r = open_link(token_of(out["link"]))
    assert r.json()["redirect"] == "/acme/portal/login"
    assert c.get(f"{READER}/documents/billing").status_code == 404
    assert c.get(f"{READER}/documents/login").status_code == 200


def test_no_access_to_other_projects_or_team_api(admin_client, contact, project):
    Project.objects.create(client=project.client, name="Other", slug="other")
    out = share(admin_client, contact_id=contact.id, send_email=False)
    c, _ = open_link(token_of(out["link"]))
    assert c.get("/api/reader/clients/acme/projects/other").status_code == 404
    assert c.get(f"{P}/documents/login").status_code in (401, 403)  # editor API needs a team login
    assert c.get(f"{P}/shares").status_code in (401, 403)


def test_revoke_and_expiry_block_next_request(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    c, _ = open_link(token_of(out["link"]))
    assert c.get(READER).status_code == 200
    post(admin_client, f"{P}/shares/{out['id']}/revoke")
    assert c.get(READER).status_code == 404
    _, r = open_link(token_of(out["link"]))
    assert r.status_code == 404


def test_expired_link_same_error(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    ClientShare.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
    _, r1 = open_link(token_of(out["link"]))
    _, r2 = open_link("not-a-real-token")
    assert r1.status_code == r2.status_code == 404
    assert r1.json() == r2.json()


def test_anonymous_without_cookie_gets_auth_error(project):
    assert HttpClient().get(READER).status_code in (401, 403)


def test_forged_cookie_ignored(project):
    c = HttpClient()
    c.cookies[COOKIE] = "garbage"
    assert c.get(READER).status_code in (401, 403)


def test_open_requires_csrf(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    c = HttpClient(enforce_csrf_checks=True)
    assert post(c, "/api/s/open", {"token": token_of(out["link"])}).status_code == 403


def test_leave_clears_access(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    c, _ = open_link(token_of(out["link"]))
    assert len(c.get("/api/s/mine").json()) == 1
    post(c, "/api/s/leave")
    assert c.get(READER).status_code in (401, 403)


def test_renamed_doc_redirect_only_for_readers(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    admin_client.patch(f"{P}/documents/login", {"slug": "sign-in"}, content_type="application/json")
    c, _ = open_link(token_of(out["link"]))
    assert c.get("/api/reader/resolve", {"path": "acme/portal/login"}).json() == {"path": "acme/portal/sign-in"}
    assert HttpClient().get("/api/reader/resolve", {"path": "acme/portal/login"}).status_code == 404


def test_share_link_headers(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    _, r = open_link(token_of(out["link"]))
    assert r["Referrer-Policy"] == "no-referrer"
    assert "noindex" in r["X-Robots-Tag"]


# ------------------------------------------------------------ email code

def test_email_verification_flow(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False, require_email_verify=True)
    token = token_of(out["link"])
    c, r = open_link(token)
    assert r.json()["verify"] is True and r.json()["email_hint"].startswith("c")
    assert COOKIE not in r.cookies
    assert c.get(READER).status_code in (401, 403)

    code = re.search(r"\b(\d{6})\b", mail.outbox[-1].subject).group(1)
    assert post(c, "/api/s/verify", {"token": token, "code": "000000" if code != "000000" else "111111"}).status_code == 400
    r = post(c, "/api/s/verify", {"token": token, "code": code})
    assert r.status_code == 200 and r.json()["redirect"] == "/acme/portal"
    assert c.get(READER).status_code == 200
    # the code can't be used twice
    assert post(HttpClient(), "/api/s/verify", {"token": token, "code": code}).status_code == 400
    # this browser doesn't need a new code
    _, r = open_link(token, c)
    assert "redirect" in r.json()


def test_code_locks_after_too_many_attempts(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False, require_email_verify=True)
    token = token_of(out["link"])
    c, _ = open_link(token)
    code = re.search(r"\b(\d{6})\b", mail.outbox[-1].subject).group(1)
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        post(c, "/api/s/verify", {"token": token, "code": wrong})
    assert post(c, "/api/s/verify", {"token": token, "code": code}).status_code == 400


def test_team_member_still_sees_drafts(admin_client, project):
    tree = admin_client.get(READER).json()
    assert tree["viewer"]["kind"] == "team"
    assert "secret" in [d["slug"] for d in tree["documents"]]


# ------------------------------------------------------------ who opened, and when

def test_opens_keep_first_time_and_count(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    open_link(token_of(out["link"]))
    first = ClientShare.objects.get().first_opened_at
    assert first
    open_link(token_of(out["link"]))
    s = ClientShare.objects.get()
    assert s.open_count == 2 and s.first_opened_at == first and s.last_opened_at >= first

    row = admin_client.get(f"{P}/shares").json()[0]
    assert row["first_opened_at"] and row["last_seen_at"] and row["open_count"] == 2


def test_reading_later_updates_last_seen_now_and_then(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    c, _ = open_link(token_of(out["link"]))
    long_ago = timezone.now() - timedelta(hours=3)
    ClientShare.objects.update(last_seen_at=long_ago)

    assert c.get(READER).status_code == 200
    seen = ClientShare.objects.get().last_seen_at
    assert seen > long_ago  # came back through the cookie

    c.get(f"{READER}/documents/login")
    assert ClientShare.objects.get().last_seen_at == seen  # not again within a few minutes
    assert ClientShare.objects.get().open_count == 1  # cookie visits aren't link opens


def test_unopened_share_has_no_times(admin_client, contact):
    out = share(admin_client, contact_id=contact.id, send_email=False)
    row = [r for r in admin_client.get(f"{P}/shares").json() if r["id"] == out["id"]][0]
    assert row["first_opened_at"] is None and row["last_seen_at"] is None and row["open_count"] == 0

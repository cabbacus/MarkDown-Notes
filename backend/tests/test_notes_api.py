import pytest
from django.core import mail
from django.test import Client as HttpClient

from apps.clients.models import Client, ClientContact, Project, ProjectMember
from apps.documents import services
from apps.documents.models import Document
from apps.notes.models import Note

pytestmark = pytest.mark.django_db

P = "/api/clients/acme/projects/portal"
DOC = "/api/reader/clients/acme/projects/portal/documents/login"
NOTES = f"{DOC}/notes"


@pytest.fixture(autouse=True)
def _run_jobs_now(monkeypatch):
    monkeypatch.setattr("django.db.transaction.on_commit", lambda func, *a, **k: func())


def post(c, url, data=None):
    return c.post(url, data or {}, content_type="application/json")


def patch(c, url, data):
    return c.patch(url, data, content_type="application/json")


@pytest.fixture
def project(admin_user, member):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    ProjectMember.objects.create(project=p, user=member, role="editor")
    d = Document.objects.create(project=p, title="Login", slug="login", owner=admin_user, draft_content="# One\n\nPay by card.")
    services.publish(d, admin_user)
    d.draft_content = "# Two\n\nPay by card or bank."
    d.save()
    services.publish(d, admin_user)
    return p


def client_reader(admin_client, project, email="cara@acme.test", **opts):
    contact = ClientContact.objects.create(client=project.client, email=email, name=email.split("@")[0].title())
    link = post(admin_client, f"{P}/shares", {"contact_id": contact.id, "send_email": False, **opts}).json()["link"]
    c = HttpClient()
    assert post(c, "/api/s/open", {"token": link.rsplit("/s/", 1)[1]}).status_code == 200
    return c


# ------------------------------------------------------------ clients

def test_client_adds_inline_note_and_editors_get_email(admin_client, project, member):
    cara = client_reader(admin_client, project)
    r = post(cara, NOTES, {"body": "Can we add PayPal?", "anchor_quote": "Pay by card", "anchor_prefix": "",
                           "anchor_suffix": " or bank.", "anchor_block": "two", "visibility": "internal"})
    assert r.status_code == 201, r.json()
    n = r.json()
    assert n["visibility"] == "client"  # clients can't make internal notes
    assert n["version"] == "v1.1" and n["anchor"]["quote"] == "Pay by card"
    assert n["author"] == {"name": "Cara", "kind": "client", "is_me": True}
    assert "unread" not in n and n["can_change_status"] is False
    assert len(mail.outbox) == 1 and mail.outbox[0].to == [member.email]
    assert "Can we add PayPal?" in mail.outbox[0].body


def test_client_cannot_note_old_version_without_history(admin_client, project):
    cara = client_reader(admin_client, project)
    assert post(cara, NOTES, {"body": "x", "version": "v1.0"}).status_code == 400
    cara2 = client_reader(admin_client, project, email="h@acme.test", can_view_history=True)
    assert post(cara2, NOTES, {"body": "x", "version": "v1.0"}).json()["version"] == "v1.0"


def test_client_never_sees_internal_notes_or_replies(admin_client, project):
    cara = client_reader(admin_client, project)
    thread = post(cara, NOTES, {"body": "Question"}).json()
    post(admin_client, NOTES, {"body": "Team only thread", "visibility": "internal"})
    post(admin_client, NOTES, {"body": "For the client", "visibility": "client"})
    post(admin_client, f"{NOTES}/{thread['id']}/replies", {"body": "internal aside", "visibility": "internal"})
    post(admin_client, f"{NOTES}/{thread['id']}/replies", {"body": "Yes, we can"})

    seen = cara.get(NOTES).json()
    bodies = [t["body"] for t in seen] + [r["body"] for t in seen for r in t["replies"]]
    assert "Team only thread" not in bodies and "internal aside" not in bodies
    assert {"Question", "For the client", "Yes, we can"} <= set(bodies)

    team = admin_client.get(NOTES).json()
    assert len(team) == 3 and any(r["body"] == "internal aside" for t in team for r in t["replies"])


def test_client_sees_other_clients_only_if_allowed(admin_client, project):
    cara = client_reader(admin_client, project)
    post(cara, NOTES, {"body": "Cara's note"})
    bob = client_reader(admin_client, project, email="bob@acme.test")
    assert bob.get(NOTES).json() == []
    eve = client_reader(admin_client, project, email="eve@acme.test", can_see_others_notes=True)
    assert [t["body"] for t in eve.get(NOTES).json()] == ["Cara's note"]
    # ...but can't reply-hijack someone else's thread they can't see
    tid = Note.objects.get().id
    assert post(bob, f"{NOTES}/{tid}/replies", {"body": "hi"}).status_code == 404


def test_team_reply_emails_client_with_private_link(admin_client, project):
    cara = client_reader(admin_client, project)
    tid = post(cara, NOTES, {"body": "Question"}).json()["id"]
    mail.outbox.clear()
    post(admin_client, f"{NOTES}/{tid}/replies", {"body": "Team-only", "visibility": "internal"})
    assert mail.outbox == []
    post(admin_client, f"{NOTES}/{tid}/replies", {"body": "Answer"})
    assert len(mail.outbox) == 1 and mail.outbox[0].to == ["cara@acme.test"]
    assert "/s/" in mail.outbox[0].body and f"next=%2Facme%2Fportal%2Flogin%3Fnote%3D{tid}" in mail.outbox[0].body


def test_open_with_next_stays_inside_project(admin_client, project):
    contact = ClientContact.objects.create(client=project.client, email="n@acme.test")
    link = post(admin_client, f"{P}/shares", {"contact_id": contact.id, "send_email": False}).json()["link"]
    token = link.rsplit("/s/", 1)[1]
    ok = post(HttpClient(), "/api/s/open", {"token": token, "next": "/acme/portal/login?note=5"}).json()
    assert ok["redirect"] == "/acme/portal/login?note=5"
    for bad in ["https://evil.test/", "//evil.test", "/acme/other", "/acme/portal-x"]:
        assert post(HttpClient(), "/api/s/open", {"token": token, "next": bad}).json()["redirect"] == "/acme/portal"


def test_client_can_edit_and_delete_only_own(admin_client, project):
    cara = client_reader(admin_client, project)
    mine = post(cara, NOTES, {"body": "typo"}).json()
    assert patch(cara, f"{NOTES}/{mine['id']}", {"body": "fixed"}).json()["body"] == "fixed"
    team = post(admin_client, NOTES, {"body": "team", "visibility": "client"}).json()
    assert patch(cara, f"{NOTES}/{team['id']}", {"body": "hack"}).status_code == 403
    assert cara.delete(f"{NOTES}/{team['id']}").status_code == 403
    assert patch(cara, f"{NOTES}/{mine['id']}", {"status": "resolved"}).status_code == 403
    assert cara.delete(f"{NOTES}/{mine['id']}").status_code == 204
    assert [t["body"] for t in cara.get(NOTES).json()] == ["team"]


def test_body_limit(admin_client, project):
    assert post(admin_client, NOTES, {"body": "x" * 5001}).status_code == 400
    assert post(admin_client, NOTES, {"body": "   "}).status_code == 400


# ------------------------------------------------------------ team

def test_resolve_links_version_and_reopen(admin_client, project):
    t = post(admin_client, NOTES, {"body": "fix wording"}).json()
    r = patch(admin_client, f"{NOTES}/{t['id']}", {"status": "resolved"}).json()
    assert r["status"] == "resolved" and r["resolved_in"] == "v1.1"
    r = patch(admin_client, f"{NOTES}/{t['id']}", {"status": "resolved", "resolved_in": "v1.0"}).json()
    assert r["resolved_in"] == "v1.0"
    r = patch(admin_client, f"{NOTES}/{t['id']}", {"status": "open"}).json()
    assert r["status"] == "open" and r["resolved_in"] is None


def test_team_viewer_can_comment_but_not_moderate(admin_client, project, django_user_model, password):
    v = django_user_model.objects.create_user("v@mintbig.com", password, role="member")
    ProjectMember.objects.create(project=project, user=v, role="viewer")
    vc = HttpClient()
    vc.force_login(v)
    other = post(admin_client, NOTES, {"body": "admin note"}).json()
    assert post(vc, NOTES, {"body": "viewer note"}).status_code == 201
    assert vc.delete(f"{NOTES}/{other['id']}").status_code == 403


def test_unread_and_inbox(admin_client, member_client, project):
    cara = client_reader(admin_client, project)
    tid = post(cara, NOTES, {"body": "Hello team"}).json()["id"]
    assert admin_client.get("/api/notes/inbox/count").json() == {"unread": 1}
    box = admin_client.get("/api/notes/inbox").json()
    assert box[0]["unread"] and box[0]["waiting_on_team"] and box[0]["document"]["path"] == "acme/portal/login"
    post(admin_client, f"{NOTES}/read", {"ids": [tid]})
    assert admin_client.get("/api/notes/inbox/count").json() == {"unread": 0}
    assert admin_client.get("/api/notes/inbox", {"unread": 1}).json() == []
    # member reply makes it unread for the admin, not for the member
    post(member_client, f"{NOTES}/{tid}/replies", {"body": "On it"})
    assert admin_client.get("/api/notes/inbox/count").json() == {"unread": 1}
    assert member_client.get("/api/notes/inbox/count").json() == {"unread": 0}
    assert admin_client.get("/api/notes/inbox", {"status": "resolved"}).json() == []


def test_inbox_only_my_projects(admin_client, project, django_user_model, password):
    post(admin_client, NOTES, {"body": "x"})
    outsider = django_user_model.objects.create_user("o@mintbig.com", password, role="member")
    oc = HttpClient()
    oc.force_login(outsider)
    assert oc.get("/api/notes/inbox").json() == []
    assert oc.get(NOTES).status_code == 404


def test_anonymous_blocked(project):
    assert HttpClient().get(NOTES).status_code in (401, 403)
    assert HttpClient().get("/api/notes/inbox").status_code in (401, 403)


def test_sidebar_counts(admin_client, project):
    cara = client_reader(admin_client, project)
    post(cara, NOTES, {"body": "a"})
    post(admin_client, NOTES, {"body": "internal"})
    tree = cara.get("/api/reader/clients/acme/projects/portal").json()
    assert tree["documents"][0]["open_notes"] == 1
    tree = admin_client.get("/api/reader/clients/acme/projects/portal").json()
    assert tree["documents"][0]["open_notes"] == 2


def test_deleted_thread_with_replies_stays_as_placeholder(admin_client, project):
    t = post(admin_client, NOTES, {"body": "root"}).json()
    post(admin_client, f"{NOTES}/{t['id']}/replies", {"body": "reply"})
    admin_client.delete(f"{NOTES}/{t['id']}")
    [thread] = admin_client.get(NOTES).json()
    assert thread["deleted"] and thread["body"] == "" and thread["replies"][0]["body"] == "reply"

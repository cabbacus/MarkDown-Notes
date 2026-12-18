import pytest
from django.core import mail
from django.test import Client as HttpClient

from apps.clients.models import Client, ClientContact, Project
from apps.documents.models import Document
from apps.notes.models import Note
from apps.notes.rematch import plain_text

pytestmark = pytest.mark.django_db

P = "/api/clients/acme/projects/portal"
DOC = f"{P}/documents/login"
NOTES = "/api/reader/clients/acme/projects/portal/documents/login/notes"

V1 = """# Login

Users sign in with **email** and a [one-time code](https://x.test).

- Customers pay by card or bank transfer.
- Staff use passwords.

| Plan | Price |
|---|---|
| Basic | 10 |
"""


@pytest.fixture(autouse=True)
def _run_jobs_now(monkeypatch):
    monkeypatch.setattr("django.db.transaction.on_commit", lambda func, *a, **k: func())


def post(c, url, data=None):
    return c.post(url, data or {}, content_type="application/json")


def patch(c, url, data):
    return c.patch(url, data, content_type="application/json")


@pytest.fixture
def doc(admin_client, admin_user):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    Document.objects.create(project=p, title="Login", slug="login", owner=admin_user, draft_content=V1)
    assert post(admin_client, f"{DOC}/publish").json()["label"] == "v1.0"
    return p


def note(c, quote, body="?"):
    r = post(c, NOTES, {"body": body, "anchor_quote": quote, "visibility": "client"})
    assert r.status_code == 201, r.json()
    return r.json()["id"]


def publish_with(c, content, **opts):
    patch(c, DOC, {"draft_content": content})
    r = post(c, f"{DOC}/publish", opts)
    assert r.status_code == 201, r.json()
    return r.json()


def test_plain_text_matches_rendered_text():
    plain = plain_text(V1)
    for rendered in ["Users sign in with email and a one-time code.", "Customers pay by card or bank transfer.",
                     "Basic 10", "Login"]:
        assert rendered in plain, rendered
    assert "**" not in plain and "https://" not in plain and "|" not in plain


def test_publish_moves_matching_notes_and_outdates_the_rest(admin_client, doc):
    keep = note(admin_client, "sign in with email and a one-time code")
    gone = note(admin_client, "Staff use passwords")
    general = post(admin_client, NOTES, {"body": "general"}).json()["id"]
    out = publish_with(admin_client, V1.replace("- Staff use passwords.\n", "- Staff use SSO.\n"))
    assert out["label"] == "v1.1"
    assert out["notes"] == {"moved": 1, "outdated": 1, "resolved": 0}

    k, g, gen = (Note.objects.get(pk=i) for i in (keep, gone, general))
    assert k.version.label == "v1.1" and k.status == "open"
    assert g.status == "outdated" and g.outdated_in.label == "v1.1" and g.version.label == "v1.0"
    assert gen.version.label == "v1.0" and gen.status == "open"  # general notes stay where they were

    threads = {t["id"]: t for t in admin_client.get(NOTES).json()}
    assert threads[gone]["outdated_in"] == "v1.1"
    # reopening clears the outdated mark
    r = patch(admin_client, f"{NOTES}/{gone}", {"status": "open"}).json()
    assert r["status"] == "open" and r["outdated_in"] is None


def test_whitespace_and_formatting_changes_still_match(admin_client, doc):
    n = note(admin_client, "pay by card or bank transfer")
    publish_with(admin_client, V1.replace("pay by card or bank transfer", "pay by *card*   or\nbank transfer"))
    assert Note.objects.get(pk=n).status == "open"


def test_resolve_notes_on_publish(admin_client, doc):
    a = note(admin_client, "Staff use passwords")
    b = post(admin_client, NOTES, {"body": "general"}).json()["id"]
    out = publish_with(admin_client, V1 + "\nMore.\n", resolve_note_ids=[b])
    assert out["notes"]["resolved"] == 1
    nb = Note.objects.get(pk=b)
    assert nb.status == "resolved" and nb.resolved_in.label == "v1.1"
    assert Note.objects.get(pk=a).status == "open"


def test_resolving_a_rematched_note_counts_once(admin_client, doc):
    kept = note(admin_client, "Staff use passwords")
    gone = note(admin_client, "pay by card or bank transfer")
    out = publish_with(admin_client, V1.replace("pay by card or bank transfer", "pay online"),
                       resolve_note_ids=[kept, gone])
    assert out["notes"] == {"moved": 0, "outdated": 0, "resolved": 2}
    ng = Note.objects.get(pk=gone)
    assert ng.status == "resolved" and ng.outdated_in is None


def test_resolve_ids_from_other_documents_ignored(admin_client, admin_user, doc):
    other = Document.objects.create(project=doc, title="Other", slug="other", owner=admin_user, draft_content="x")
    post(admin_client, f"{P}/documents/other/publish")
    foreign = post(admin_client, "/api/reader/clients/acme/projects/portal/documents/other/notes", {"body": "x"}).json()["id"]
    out = publish_with(admin_client, V1 + "\nMore.\n", resolve_note_ids=[foreign])
    assert out["notes"]["resolved"] == 0
    assert Note.objects.get(pk=foreign).status == "open"
    _ = other


def test_notify_clients_with_access(admin_client, doc):
    cara = ClientContact.objects.create(client=doc.client, email="cara@acme.test", name="Cara")
    bob = ClientContact.objects.create(client=doc.client, email="bob@acme.test")
    dan = ClientContact.objects.create(client=doc.client, email="dan@acme.test")
    post(admin_client, f"{P}/shares", {"contact_id": cara.id, "send_email": False})
    other = Document.objects.create(project=doc, title="Other", slug="other", owner=None, draft_content="x")
    post(admin_client, f"{P}/documents/other/publish")
    post(admin_client, f"{P}/shares", {"contact_id": bob.id, "send_email": False, "document_ids": [other.id]})
    s = post(admin_client, f"{P}/shares", {"contact_id": dan.id, "send_email": False}).json()
    post(admin_client, f"{P}/shares/{s['id']}/revoke")

    assert admin_client.get(f"{DOC}/publish-info").json() == {"clients": [{"email": "cara@acme.test", "name": "Cara"}]}
    mail.outbox.clear()
    out = publish_with(admin_client, V1 + "\nNew.\n", change_note="Added SSO", notify_clients=True)
    assert out["notified"] == ["cara@acme.test"]
    assert len(mail.outbox) == 1
    m = mail.outbox[0]
    assert m.to == ["cara@acme.test"] and m.subject == "Login v1.1 is available"
    assert "Added SSO" in m.body and "next=%2Facme%2Fportal%2Flogin" in m.body


def test_no_emails_unless_asked(admin_client, doc):
    cara = ClientContact.objects.create(client=doc.client, email="cara@acme.test")
    post(admin_client, f"{P}/shares", {"contact_id": cara.id, "send_email": False})
    mail.outbox.clear()
    out = publish_with(admin_client, V1 + "\nNew.\n")
    assert out["notified"] == [] and mail.outbox == []


def test_client_reads_old_versions_only_with_history(admin_client, doc):
    publish_with(admin_client, V1 + "\nNew.\n")
    cara = ClientContact.objects.create(client=doc.client, email="cara@acme.test")
    link = post(admin_client, f"{P}/shares", {"contact_id": cara.id, "send_email": False}).json()["link"]
    c = HttpClient()
    post(c, "/api/s/open", {"token": link.rsplit("/s/", 1)[1]})
    r = c.get("/api/reader/clients/acme/projects/portal/documents/login", {"v": "v1.0"})
    assert r.status_code == 404

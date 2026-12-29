"""Note emails say where the note is: the section heading, the section text, or the image."""
from datetime import timedelta

import pytest
from django.core import mail
from django.test import Client as HttpClient
from django.utils import timezone

from apps.clients.models import Client, ClientContact, Project, ProjectMember
from apps.documents import services
from apps.documents.models import Document
from apps.jobs.registry import get_handler
from apps.notes.anchors import section_titles

pytestmark = pytest.mark.django_db

P = "/api/clients/acme/projects/portal"
NOTES = "/api/reader/clients/acme/projects/portal/documents/login/notes"
IMG = "https://res.cloudinary.com/demo/image/upload/flow.png"
DOC = f"""# Login

## 1. Goals

- Users sign in with **email** and a code.

```md
# Not a heading
```

## Intro

## Intro

![Login flow]({IMG})
"""


@pytest.fixture(autouse=True)
def _run_jobs_now(monkeypatch):
    monkeypatch.setattr("django.db.transaction.on_commit", lambda func, *a, **k: func())


def post(c, url, data):
    return c.post(url, data, content_type="application/json")


@pytest.fixture
def cara(admin_user, member, admin_client):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    ProjectMember.objects.create(project=p, user=member, role="editor")
    d = Document.objects.create(project=p, title="Login", slug="login", owner=admin_user, draft_content=DOC)
    services.publish(d, admin_user)
    contact = ClientContact.objects.create(client=client, email="cara@acme.test", name="Cara")
    link = post(admin_client, f"{P}/shares", {"contact_id": contact.id, "send_email": False}).json()["link"]
    c = HttpClient()
    assert post(c, "/api/s/open", {"token": link.rsplit("/s/", 1)[1]}).status_code == 200
    mail.outbox.clear()
    return c


def test_section_titles_match_reader_ids():
    assert section_titles(DOC) == {"login": "Login", "1-goals": "1. Goals", "intro": "Intro", "intro-1": "Intro"}
    assert section_titles("## **Bold** `code` [link](https://x.test)") == {"bold-code-link": "Bold code link"}


def test_block_note_email_names_the_section(cara, member):
    r = post(cara, NOTES, {"body": "Codes by SMS?", "anchor_kind": "block", "anchor_block": "1-goals",
                           "anchor_quote": "Users sign in with email and a code."})
    assert r.status_code == 201
    m = mail.outbox[0]
    assert m.to == [member.email]
    assert m.subject == "Cara added a note on Login · 1. Goals"
    assert "Section: 1. Goals" in m.body and "Users sign in with email and a code." in m.body
    html = m.alternatives[0][0]
    assert "In section <strong" in html and "1. Goals</strong>" in html


def test_note_on_a_heading_does_not_repeat_it(cara):
    post(cara, NOTES, {"body": "Rename?", "anchor_kind": "block", "anchor_block": "intro-1", "anchor_quote": "Intro"})
    body = mail.outbox[0].body
    assert "Section: Intro" in body and body.count("Intro") == 1


def test_image_note_email_shows_the_image(cara):
    post(cara, NOTES, {"body": "Arrow is wrong", "anchor_kind": "image", "anchor_src": IMG,
                       "anchor_quote": "Login flow", "anchor_block": "intro-1"})
    m = mail.outbox[0]
    assert "Section: Intro" in m.body and "Image: Login flow" in m.body
    html = m.alternatives[0][0]
    assert f'<img src="{IMG}" alt="Login flow"' in html and "Image in section" in html


def test_text_note_and_general_note(cara):
    post(cara, NOTES, {"body": "x", "anchor_quote": "a code", "anchor_block": "1-goals"})
    assert '"a code"' in mail.outbox[0].body and "Section: 1. Goals" in mail.outbox[0].body
    mail.outbox.clear()
    post(cara, NOTES, {"body": "General thought"})
    m = mail.outbox[0]
    assert m.subject == "Cara added a note on Login" and "Section:" not in m.body


def test_client_reply_email_and_daily_summary_name_the_section(cara, admin_client, member, member_client):
    t = post(cara, NOTES, {"body": "Codes by SMS?", "anchor_kind": "block", "anchor_block": "1-goals",
                           "anchor_quote": "Users sign in with email and a code."}).json()
    mail.outbox.clear()
    post(admin_client, f"{NOTES}/{t['id']}/replies", {"body": "Yes, both.", "visibility": "client"})
    m = mail.outbox[0]
    assert m.to == ["cara@acme.test"] and m.subject == "New reply on Login · 1. Goals"
    assert "Section: 1. Goals" in m.body

    member_client.patch("/api/auth/me", {"note_emails": "daily"}, content_type="application/json")
    mail.outbox.clear()
    get_handler("notes.daily_summary")({"due": (timezone.now() + timedelta(minutes=1)).isoformat()})
    s = mail.outbox[0]
    assert s.to == [member.email] and "Section: 1. Goals" in s.body and "1. Goals</strong>" in s.alternatives[0][0]


# ------------------------------------------------------------ CSV export

def test_team_exports_notes_as_csv(cara, admin_client):
    import csv, io
    t = post(cara, NOTES, {"body": "=HYPERLINK(\"x\")", "anchor_kind": "block", "anchor_block": "1-goals",
                           "anchor_quote": "Users sign in with email and a code."}).json()
    post(admin_client, f"{NOTES}/{t['id']}/replies", {"body": "Yes, both.", "visibility": "client"})
    post(admin_client, NOTES, {"body": "Team aside", "visibility": "internal"})
    post(cara, NOTES, {"body": "Arrow?", "anchor_kind": "image", "anchor_src": IMG, "anchor_block": "intro-1"})
    r = admin_client.get(f"{NOTES}/export")
    assert r.status_code == 200 and r["Content-Type"].startswith("text/csv")
    assert r["Content-Disposition"].startswith('attachment; filename="login-notes-')
    text = r.content.decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(text)))
    assert [x["Note text"] for x in rows] == ["'=HYPERLINK(\"x\")", "Team aside", "Arrow?"]  # formula defused
    first, aside, image = rows
    assert first["Section"] == "1. Goals" and first["On"] == "Section" and first["From"] == "Client"
    assert first["Replies"].endswith(": Yes, both.") and first["Link"].endswith(f"?note={t['id']}")
    assert aside["Who can see"] == "Team only" and aside["On"] == "General"
    assert image["On"] == "Image" and image["Quote or image"] == IMG and image["Section"] == "Intro"


def test_clients_cannot_export(cara):
    assert cara.get(f"{NOTES}/export").status_code == 403

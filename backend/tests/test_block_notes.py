"""Notes pinned to a whole block (heading, paragraph, list item…) or to an image."""
import pytest

from apps.documents import services
from apps.documents.models import Document
from apps.notes.models import Note
from apps.notes.rematch import rematch_notes
from apps.clients.models import Client, Project

pytestmark = pytest.mark.django_db

NOTES = "/api/reader/clients/acme/projects/portal/documents/login/notes"
IMG = "https://res.cloudinary.com/demo/image/upload/flow.png"


def post(c, url, data):
    return c.post(url, data, content_type="application/json")


@pytest.fixture
def doc(admin_user):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    d = Document.objects.create(project=p, title="Login", slug="login", owner=admin_user,
                                draft_content=f"# Login\n\nUsers sign in with email.\n\n![Login flow]({IMG})")
    services.publish(d, admin_user)
    d.refresh_from_db()
    return d


def republish(d, user, content):
    d.refresh_from_db()
    d.draft_content = content
    d.save()
    services.publish(d, user)
    d.refresh_from_db()
    return d.latest_version


def test_block_note_round_trip(admin_client, doc):
    r = post(admin_client, NOTES, {"body": "Rename this", "anchor_kind": "block", "anchor_quote": "Login",
                                   "anchor_block": "login"})
    assert r.status_code == 201, r.json()
    assert r.json()["anchor"] == {"block": "login", "quote": "Login", "prefix": "", "suffix": "",
                                  "kind": "block", "src": ""}


def test_image_note_needs_src_and_keeps_it(admin_client, doc):
    assert post(admin_client, NOTES, {"body": "x", "anchor_kind": "image"}).status_code == 400
    r = post(admin_client, NOTES, {"body": "Arrow is wrong", "anchor_kind": "image", "anchor_src": IMG})
    assert r.status_code == 201, r.json()
    a = r.json()["anchor"]
    assert a["kind"] == "image" and a["src"] == IMG and a["quote"] == ""  # anchored even without alt text
    inbox = admin_client.get("/api/notes/inbox").json()[0]
    assert inbox["quote"] == "Image" and inbox["anchor_kind"] == "image"


def test_src_is_ignored_for_text_notes(admin_client, doc):
    r = post(admin_client, NOTES, {"body": "x", "anchor_quote": "sign in", "anchor_src": IMG}).json()
    assert r["anchor"]["kind"] == "text" and r["anchor"]["src"] == ""


def test_image_notes_follow_the_image_across_versions(admin_client, admin_user, doc):
    keep = post(admin_client, NOTES, {"body": "a", "anchor_kind": "image", "anchor_src": IMG}).json()["id"]
    block = post(admin_client, NOTES, {"body": "b", "anchor_kind": "block",
                                       "anchor_quote": "Users sign in with email."}).json()["id"]
    v2 = republish(doc, admin_user, f"# Login\n\nUsers sign in with a code.\n\n![New alt]({IMG})")
    assert Note.objects.get(pk=keep).version == v2  # same image, new alt text: still attached
    assert Note.objects.get(pk=block).status == Note.Status.OUTDATED  # the paragraph changed

    republish(doc, admin_user, "# Login\n\nUsers sign in with a code.")
    k = Note.objects.get(pk=keep)
    assert k.status == Note.Status.OUTDATED  # image removed
    assert rematch_notes(doc, doc.latest_version) == {"moved": [], "outdated": []}


def test_inbox_shows_image_and_section(admin_client, admin_user, doc):
    post(admin_client, NOTES, {"body": "img", "anchor_kind": "image", "anchor_src": IMG,
                               "anchor_quote": "Login flow", "anchor_block": "login"})
    post(admin_client, NOTES, {"body": "local", "anchor_kind": "image", "anchor_src": "images/local.png"})
    post(admin_client, NOTES, {"body": "general"})
    items = {i["body"]: i for i in admin_client.get("/api/notes/inbox").json()}
    assert items["img"]["image"] == IMG and items["img"]["section"] == "Login" and items["img"]["quote"] == "Login flow"
    assert items["local"]["image"] == ""  # only web images are shown
    assert items["general"]["section"] == "" and items["general"]["anchor_kind"] is None

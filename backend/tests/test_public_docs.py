"""Public documents: readable by anyone with the URL, read-only, latest published version only."""

import pytest
from django.test import Client as HttpClient

from apps.clients.models import Client, Project, Section
from apps.documents import services
from apps.documents.models import Document

pytestmark = pytest.mark.django_db

P = "/api/clients/acme/projects/portal"
READER = "/api/reader/clients/acme/projects/portal"


@pytest.fixture(autouse=True)
def _run_jobs_now(monkeypatch):
    monkeypatch.setattr("django.db.transaction.on_commit", lambda func, *a, **k: func())


@pytest.fixture
def project(admin_user):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    sec = Section.objects.create(project=p, name="Guides", slug="guides")
    for slug, title in [("faq", "FAQ"), ("pricing", "Pricing")]:
        d = Document.objects.create(project=p, section=sec, title=title, slug=slug, owner=admin_user,
                                    draft_content=f"# {title} one")
        services.publish(d, admin_user)
        d.refresh_from_db()
        d.draft_content = f"# {title} two"
        d.save()
        services.publish(d, admin_user)
        d.refresh_from_db()
        d.draft_content = f"# {title} unpublished edit"
        d.save()
    Document.objects.create(project=p, title="Draft", slug="draft", owner=admin_user, draft_content="wip")
    return p


def make_public(admin_client, slug, value=True):
    r = admin_client.patch(f"{P}/documents/{slug}", {"is_public": value}, content_type="application/json")
    assert r.status_code == 200, r.json()
    assert r.json()["is_public"] is value


def test_private_by_default(project):
    anon = HttpClient()
    assert anon.get(f"{READER}/documents/faq").status_code in (401, 403)
    assert anon.get(READER).status_code in (401, 403)


def test_public_doc_readable_without_login(admin_client, project):
    make_public(admin_client, "faq")
    anon = HttpClient()

    r = anon.get(f"{READER}/documents/faq")
    assert r.status_code == 200
    body = r.json()
    assert body["label"] == "v1.1" and body["content"] == "# FAQ two"  # published, never the draft
    assert body["viewer"] == {"kind": "public"}
    assert body["can_edit"] is False
    assert body["published_by"] is None  # no team names or emails for anonymous visitors

    tree = anon.get(READER).json()
    slugs = [d["slug"] for s in tree["sections"] for d in s["documents"]] + [d["slug"] for d in tree["documents"]]
    assert slugs == ["faq"]  # other docs and drafts stay hidden
    assert tree["sections"][0]["documents"][0]["versions"] == [tree["sections"][0]["documents"][0]["versions"][0]]

    # other documents, older versions and search stay limited
    assert anon.get(f"{READER}/documents/pricing").status_code == 404
    assert anon.get(f"{READER}/documents/faq?v=v1.0").status_code == 404
    hits = anon.get(f"{READER}/search?q=two").json()["results"]
    assert [h["slug"] for h in hits] == ["faq"]


def test_public_visitor_cannot_use_notes(admin_client, project):
    make_public(admin_client, "faq")
    anon = HttpClient()
    notes = f"{READER}/documents/faq/notes"
    assert anon.get(notes).status_code in (401, 403)
    r = anon.post(notes, {"body": "hi", "version": "v1.1"}, content_type="application/json")
    assert r.status_code in (401, 403)


def test_unpublished_or_turned_off_is_not_public(admin_client, project):
    make_public(admin_client, "draft")  # never published: nothing to show
    anon = HttpClient()
    assert anon.get(f"{READER}/documents/draft").status_code in (401, 403)

    make_public(admin_client, "faq")
    assert anon.get(f"{READER}/documents/faq").status_code == 200
    make_public(admin_client, "faq", False)
    assert anon.get(f"{READER}/documents/faq").status_code in (401, 403)


def test_archived_project_is_not_public(admin_client, project):
    make_public(admin_client, "faq")
    Project.objects.filter(pk=project.pk).update(status="archived")
    assert HttpClient().get(f"{READER}/documents/faq").status_code in (401, 403)


def test_team_still_sees_everything(admin_client, project):
    make_public(admin_client, "faq")
    tree = admin_client.get(READER).json()
    assert tree["viewer"] == {"kind": "team"}
    assert len(tree["sections"][0]["documents"]) == 2


def test_only_editors_can_change_public(member_client, project):
    r = member_client.patch(f"{P}/documents/faq", {"is_public": True}, content_type="application/json")
    assert r.status_code in (403, 404)
    assert not Document.objects.get(slug="faq").is_public

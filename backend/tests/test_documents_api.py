import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client as HttpClient

from apps.clients.models import Client, Project, ProjectMember, Section
from apps.documents.models import Document, DocumentVersion

pytestmark = pytest.mark.django_db

BASE = "/api/clients/acme/projects/portal/documents"


def post(c, url, data=None):
    return c.post(url, data or {}, content_type="application/json")


def patch(c, url, data):
    return c.patch(url, data, content_type="application/json")


def login(user):
    c = HttpClient()
    c.force_login(user)
    return c


@pytest.fixture
def project(admin_user):
    client = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=client, name="Portal", slug="portal")
    Section.objects.create(project=p, name="Requirements", slug="requirements", order=0)
    return p


@pytest.fixture
def doc(admin_client, project):
    r = post(admin_client, BASE, {"draft_content": "# Login flow\n\nUsers sign in by email."})
    assert r.status_code == 201, r.json()
    return r.json()


# ------------------------------------------------------------ create / edit

def test_create_takes_title_from_h1_and_makes_slug(doc):
    assert doc["title"] == "Login flow"
    assert doc["slug"] == "login-flow"
    assert doc["status"] == "draft"
    assert doc["path"] == "acme/portal/login-flow"


def test_duplicate_title_gets_unique_slug(admin_client, project, doc):
    r = post(admin_client, BASE, {"title": "Login flow"})
    assert r.json()["slug"] == "login-flow-2"


def test_create_in_section(admin_client, project):
    sec = project.sections.get()
    r = post(admin_client, BASE, {"title": "Scope", "section_id": sec.id})
    assert r.json()["section_id"] == sec.id
    r = post(admin_client, BASE, {"title": "Bad", "section_id": 99999})
    assert r.status_code == 400


def test_autosave_bumps_revision_and_detects_conflict(admin_client, doc):
    url = f"{BASE}/login-flow"
    r = patch(admin_client, url, {"draft_content": "v2", "expected_revision": 0})
    assert r.status_code == 200 and r.json()["draft_revision"] == 1
    # a second tab still thinks revision is 0
    r = patch(admin_client, url, {"draft_content": "stale", "expected_revision": 0})
    assert r.status_code == 409
    assert Document.objects.get().draft_content == "v2"


def test_patch_without_changes_keeps_revision(admin_client, doc):
    r = patch(admin_client, f"{BASE}/login-flow", {"draft_content": doc["draft_content"]})
    assert r.json()["draft_revision"] == 0


def test_upload_markdown(admin_client, project):
    f = SimpleUploadedFile("api_spec.md", b"\xef\xbb\xbfSome text\r\nmore", content_type="text/markdown")
    r = admin_client.post(f"{BASE}/upload", {"file": f})
    assert r.status_code == 201, r.json()
    assert r.json()["title"] == "api spec"
    assert r.json()["draft_content"] == "Some text\nmore"


def test_upload_rejects_other_files(admin_client, project):
    f = SimpleUploadedFile("x.exe", b"MZ")
    assert admin_client.post(f"{BASE}/upload", {"file": f}).status_code == 400


def test_soft_delete_frees_slug(admin_client, doc):
    assert admin_client.delete(f"{BASE}/login-flow").status_code == 204
    assert admin_client.get(f"{BASE}/login-flow").status_code == 404
    assert admin_client.get(BASE).json() == []
    r = post(admin_client, BASE, {"title": "Login flow"})
    assert r.json()["slug"] == "login-flow"


def test_reorder(admin_client, project):
    a = post(admin_client, BASE, {"title": "A"}).json()
    b = post(admin_client, BASE, {"title": "B"}).json()
    r = post(admin_client, f"{BASE}/reorder", {"section_id": None, "ids": [b["id"], a["id"]]})
    assert [d["title"] for d in r.json()] == ["B", "A"]
    r = post(admin_client, f"{BASE}/reorder", {"section_id": None, "ids": [a["id"]]})
    assert r.status_code == 400


# ------------------------------------------------------------ publish / versions

def test_publish_cycle(admin_client, doc):
    url = f"{BASE}/login-flow"
    r = post(admin_client, f"{url}/publish", {"change_note": "first"})
    assert r.status_code == 201 and r.json()["label"] == "v1.0"
    # nothing changed
    assert post(admin_client, f"{url}/publish").status_code == 400

    patch(admin_client, url, {"draft_content": "# Login flow\n\nAdd OTP."})
    assert admin_client.get(url).json()["has_unpublished_changes"] is True
    assert post(admin_client, f"{url}/publish").json()["label"] == "v1.1"

    patch(admin_client, url, {"draft_content": "# Login flow\n\nRewrite."})
    assert post(admin_client, f"{url}/publish", {"bump": "major"}).json()["label"] == "v2.0"

    labels = [v["label"] for v in admin_client.get(f"{url}/versions").json()]
    assert labels == ["v2.0", "v1.1", "v1.0"]
    d = admin_client.get(url).json()
    assert d["latest_version"] == "v2.0" and d["status"] == "published"
    assert d["has_unpublished_changes"] is False

    v1 = admin_client.get(f"{url}/versions/v1.0").json()
    assert "Users sign in by email." in v1["content"]
    assert admin_client.get(f"{url}/versions/v9.9").status_code == 404
    assert admin_client.get(f"{url}/versions/nonsense").status_code == 404


def test_publish_empty_fails(admin_client, project):
    post(admin_client, BASE, {"title": "Empty"})
    assert post(admin_client, f"{BASE}/empty/publish").status_code == 400


def test_restore_puts_old_version_in_draft(admin_client, doc):
    url = f"{BASE}/login-flow"
    post(admin_client, f"{url}/publish")
    patch(admin_client, url, {"draft_content": "changed"})
    post(admin_client, f"{url}/publish")
    r = post(admin_client, f"{url}/versions/v1.0/restore")
    assert r.status_code == 200
    assert r.json()["restored_from"] == "v1.0"
    assert "Users sign in by email." in r.json()["draft_content"]
    v = post(admin_client, f"{url}/publish").json()
    assert v["label"] == "v1.2" and v["restored_from"] == "v1.0"


def test_versions_are_immutable(admin_client, doc):
    post(admin_client, f"{BASE}/login-flow/publish")
    v = DocumentVersion.objects.get()
    v.content = "tampered"
    with pytest.raises(Exception):
        v.save()


# ------------------------------------------------------------ renames

def test_renaming_published_doc_keeps_old_link(admin_client, doc):
    url = f"{BASE}/login-flow"
    post(admin_client, f"{url}/publish")
    r = patch(admin_client, url, {"slug": "sign-in"})
    assert r.status_code == 200 and r.json()["path"] == "acme/portal/sign-in"
    r = admin_client.get("/api/reader/resolve", {"path": "acme/portal/login-flow/v1.0"})
    assert r.json() == {"path": "acme/portal/sign-in/v1.0"}
    # the old slug is now reserved for the redirect
    r = post(admin_client, BASE, {"title": "x", "slug": "login-flow"})
    assert r.status_code == 400


def test_renaming_draft_doc_leaves_no_redirect(admin_client, doc):
    patch(admin_client, f"{BASE}/login-flow", {"slug": "sign-in"})
    assert admin_client.get("/api/reader/resolve", {"path": "acme/portal/login-flow"}).status_code == 404


def test_bad_slug_rejected(admin_client, doc):
    assert patch(admin_client, f"{BASE}/login-flow", {"slug": "Bad Slug!"}).status_code == 400


# ------------------------------------------------------------ permissions

def test_member_without_access_gets_404(member_client, doc):
    assert member_client.get(f"{BASE}/login-flow").status_code == 404
    assert member_client.get(BASE).status_code == 404


def test_project_viewer_reads_but_cannot_edit(member, project, doc):
    ProjectMember.objects.create(project=project, user=member, role="viewer")
    c = login(member)
    r = c.get(f"{BASE}/login-flow")
    assert r.status_code == 200 and r.json()["can_edit"] is False
    assert patch(c, f"{BASE}/login-flow", {"draft_content": "x"}).status_code == 403
    assert post(c, f"{BASE}/login-flow/publish").status_code == 403
    assert post(c, BASE, {"title": "x"}).status_code == 403


def test_project_editor_can_publish(member, project, doc):
    ProjectMember.objects.create(project=project, user=member, role="editor")
    c = login(member)
    assert post(c, f"{BASE}/login-flow/publish").status_code == 201


def test_anonymous_blocked(client, doc):
    assert client.get(f"{BASE}/login-flow").status_code in (401, 403)


# ------------------------------------------------------------ reader

def test_reader_tree_and_document(admin_client, project, doc):
    sec = project.sections.get()
    r = post(admin_client, BASE, {"title": "Scope", "section_id": sec.id, "draft_content": "scope"})
    post(admin_client, f"{BASE}/scope/publish")
    patch(admin_client, f"{BASE}/scope", {"draft_content": "scope 2"})
    post(admin_client, f"{BASE}/scope/publish")

    tree = admin_client.get("/api/reader/clients/acme/projects/portal").json()
    assert tree["project"]["name"] == "Portal"
    s = tree["sections"][0]
    assert s["name"] == "Requirements"
    assert s["documents"][0]["latest_version"] == "v1.1"
    assert [v["label"] for v in s["documents"][0]["versions"]] == ["v1.1", "v1.0"]
    assert tree["documents"][0]["slug"] == "login-flow"  # unsectioned draft

    r = admin_client.get(f"/api/reader/clients/acme/projects/portal/documents/scope")
    assert r.json()["content"] == "scope 2" and r.json()["is_latest"] is True
    r = admin_client.get(f"/api/reader/clients/acme/projects/portal/documents/scope", {"v": "v1.0"})
    assert r.json()["content"] == "scope" and r.json()["is_latest"] is False
    # unpublished doc has nothing to read yet
    r = admin_client.get(f"/api/reader/clients/acme/projects/portal/documents/login-flow")
    assert r.status_code == 404


def test_untitled_doc_slug_follows_title_until_published(admin_client, project):
    post(admin_client, BASE, {"title": "Untitled"})
    r = patch(admin_client, f"{BASE}/untitled", {"title": "Payment rules"})
    assert r.json()["slug"] == "payment-rules"
    patch(admin_client, f"{BASE}/payment-rules", {"draft_content": "x"})
    post(admin_client, f"{BASE}/payment-rules/publish")
    # a chosen slug is never changed by a title edit
    r = patch(admin_client, f"{BASE}/payment-rules", {"title": "Other"})
    assert r.json()["slug"] == "payment-rules"


# ------------------------------------------------------------ quick create

def test_quick_create_new_client_project_and_publish(admin_client):
    md = "# Kickoff notes\n\nFirst draft.\n"
    r = admin_client.post("/api/documents/quick", {"new_client_name": "Northwind", "new_project_name": "Website",
                                                   "draft_content": md, "publish": True},
                          content_type="application/json")
    assert r.status_code == 201, r.json()
    out = r.json()
    assert out == {"client_slug": "northwind", "project_slug": "website", "slug": "kickoff-notes",
                   "path": "northwind/website/kickoff-notes", "published": "v1.0"}
    from apps.documents.models import Document
    d = Document.objects.get(slug="kickoff-notes")
    assert d.title == "Kickoff notes" and d.status == "published"


def test_quick_create_into_existing_project_and_validation(admin_client, member_client, admin_user, member):
    from apps.clients.models import Client, Project, ProjectMember
    c = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    p = Project.objects.create(client=c, name="Portal", slug="portal")
    url = "/api/documents/quick"
    ok = admin_client.post(url, {"client_slug": "acme", "project_slug": "portal", "title": "Plan"},
                           content_type="application/json")
    assert ok.status_code == 201 and ok.json()["slug"] == "plan" and ok.json()["published"] is None
    # neither / both / new client without a project / publish with no text
    for body in [{}, {"client_slug": "acme", "new_client_name": "X", "project_slug": "portal"},
                 {"new_client_name": "Y"}, {"client_slug": "acme", "project_slug": "portal", "publish": True}]:
        assert admin_client.post(url, body, content_type="application/json").status_code == 400
    # members can't create clients or projects, nor write where they only view
    assert member_client.post(url, {"new_client_name": "Z", "new_project_name": "P"},
                              content_type="application/json").status_code == 403
    ProjectMember.objects.create(project=p, user=member, role="viewer")
    assert member_client.post(url, {"client_slug": "acme", "project_slug": "portal"},
                              content_type="application/json").status_code == 403
    ProjectMember.objects.filter(project=p, user=member).update(role="editor")
    assert member_client.post(url, {"client_slug": "acme", "project_slug": "portal", "draft_content": "# Hi"},
                              content_type="application/json").status_code == 201

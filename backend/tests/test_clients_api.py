import pytest
from django.test import Client as HttpClient

from apps.clients.models import Client, ClientContact, Project, ProjectMember, Section, SlugRedirect

pytestmark = pytest.mark.django_db


def post(c, url, data=None):
    return c.post(url, data or {}, content_type="application/json")


def patch(c, url, data):
    return c.patch(url, data, content_type="application/json")


@pytest.fixture
def viewer(django_user_model, password):
    return django_user_model.objects.create_user("viewer@mintbig.com", password, role="viewer", name="Vic")


def login(user):
    c = HttpClient()
    c.force_login(user)
    return c


@pytest.fixture
def acme(admin_user):
    client = Client.objects.create(name="Acme Corp", slug="acme", created_by=admin_user)
    project = Project.objects.create(client=client, name="Payment Portal", slug="payment-portal")
    return client, project


# ------------------------------------------------------------ clients

def test_admin_creates_client_with_generated_slug(admin_client):
    r = post(admin_client, "/api/clients", {"name": "Acme Corp"})
    assert r.status_code == 201, r.json()
    assert r.json()["slug"] == "acme-corp"
    r = post(admin_client, "/api/clients", {"name": "Acme Corp"})
    assert r.json()["slug"] == "acme-corp-2"


def test_client_slug_rules(admin_client):
    assert post(admin_client, "/api/clients", {"name": "X", "slug": "Bad Slug!"}).status_code == 400
    for reserved in ["app", "api", "admin", "login", "static", "backend", "team", "account"]:
        r = post(admin_client, "/api/clients", {"name": "X", "slug": reserved})
        assert r.status_code == 400, reserved
        assert "reserved" in r.json()["slug"][0]
    # a reserved name gets a safe generated slug
    assert post(admin_client, "/api/clients", {"name": "Admin"}).json()["slug"] == "admin-2"


def test_member_cannot_create_client(member_client):
    assert post(member_client, "/api/clients", {"name": "Nope"}).status_code == 403


def test_visibility_by_membership(member_client, member, acme):
    _, project = acme
    Client.objects.create(name="Hidden", slug="hidden")
    assert member_client.get("/api/clients").json() == []
    assert member_client.get("/api/clients/acme").status_code == 404

    ProjectMember.objects.create(project=project, user=member, role="editor")
    clients = member_client.get("/api/clients").json()
    assert [c["slug"] for c in clients] == ["acme"]
    assert clients[0]["project_count"] == 1
    assert member_client.get("/api/clients/hidden").status_code == 404
    assert [p["slug"] for p in member_client.get("/api/projects").json()] == ["payment-portal"]


def test_archive_hides_client(admin_client, acme):
    assert patch(admin_client, "/api/clients/acme", {"archived": True}).json()["archived"] is True
    assert admin_client.get("/api/clients").json() == []
    assert len(admin_client.get("/api/clients?archived=1").json()) == 1
    assert patch(admin_client, "/api/clients/acme", {"archived": False}).json()["archived"] is False


def test_rename_client_slug_records_redirects(admin_client, acme):
    client, project = acme
    r = patch(admin_client, "/api/clients/acme", {"slug": "acme-corp"})
    assert r.status_code == 200
    assert SlugRedirect.objects.get(old_path="acme").target == client
    assert SlugRedirect.objects.get(old_path="acme/payment-portal").target == project

    # old slug can't be taken by another client while it still redirects
    r = post(admin_client, "/api/clients", {"name": "New", "slug": "acme"})
    assert r.status_code == 400 and "redirects" in r.json()["slug"][0]

    # renaming back removes the redirect for the live path
    assert patch(admin_client, "/api/clients/acme-corp", {"slug": "acme"}).status_code == 200
    assert not SlugRedirect.objects.filter(old_path="acme").exists()
    assert SlugRedirect.objects.get(old_path="acme-corp").target == client


# ------------------------------------------------------------ projects

def test_create_project_with_default_sections(admin_client, acme):
    r = post(admin_client, "/api/clients/acme/projects", {"name": "Mobile App", "default_sections": True})
    assert r.status_code == 201
    assert r.json()["slug"] == "mobile-app"
    assert r.json()["my_role"] == "admin"
    names = list(Section.objects.filter(project__slug="mobile-app").values_list("name", flat=True))
    assert names == ["Requirements", "Design", "Meeting notes"]


def test_project_slug_unique_per_client(admin_client, acme):
    other = Client.objects.create(name="Beta", slug="beta")
    assert post(admin_client, "/api/clients/acme/projects", {"name": "X", "slug": "payment-portal"}).status_code == 400
    r = post(admin_client, "/api/clients/beta/projects", {"name": "X", "slug": "payment-portal"})
    assert r.status_code == 201
    assert Project.objects.filter(client=other, slug="payment-portal").exists()


def test_rename_project_records_redirect(admin_client, acme):
    _, project = acme
    r = patch(admin_client, "/api/clients/acme/projects/payment-portal", {"slug": "payments", "name": "Payments"})
    assert r.status_code == 200
    assert SlugRedirect.objects.get(old_path="acme/payment-portal").target == project


def test_project_archive_and_member_cannot_edit(admin_user, member, acme):
    _, project = acme
    ProjectMember.objects.create(project=project, user=member, role="editor")
    admin_client, member_client = login(admin_user), login(member)
    assert patch(member_client, "/api/clients/acme/projects/payment-portal", {"name": "X"}).status_code == 403
    assert patch(admin_client, "/api/clients/acme/projects/payment-portal", {"status": "archived"}).status_code == 200
    assert member_client.get("/api/projects").json() == []
    assert len(member_client.get("/api/projects?archived=1").json()) == 1


# ------------------------------------------------------------ sections

def test_editor_manages_sections_viewer_cannot(member, viewer, acme):
    _, project = acme
    ProjectMember.objects.create(project=project, user=member, role="editor")
    ProjectMember.objects.create(project=project, user=viewer, role="viewer")
    base = "/api/clients/acme/projects/payment-portal/sections"
    ed, vw = login(member), login(viewer)

    a = post(ed, base, {"name": "Requirements"}).json()
    b = post(ed, base, {"name": "Design"}).json()
    c = post(ed, base, {"name": "Requirements"}).json()
    assert (a["slug"], b["slug"], c["slug"]) == ("requirements", "design", "requirements-2")
    assert [x["order"] for x in (a, b, c)] == [0, 1, 2]

    assert post(vw, base, {"name": "Nope"}).status_code == 403
    assert vw.get(base).status_code == 200

    r = post(ed, f"{base}/reorder", {"ids": [c["id"], a["id"], b["id"]]})
    assert [x["name"] for x in r.json()] == ["Requirements", "Requirements", "Design"]
    assert r.json()[0]["id"] == c["id"]
    assert post(ed, f"{base}/reorder", {"ids": [a["id"]]}).status_code == 400

    r = patch(ed, f"{base}/{c['id']}", {"name": "Meeting notes"})
    assert r.json()["slug"] == "meeting-notes"
    assert ed.delete(f"{base}/{c['id']}").status_code == 204
    assert vw.delete(f"{base}/{a['id']}").status_code == 403


def test_site_viewer_is_read_only_even_as_editor_member(viewer, acme, django_user_model):
    _, project = acme
    ProjectMember.objects.create(project=project, user=viewer, role="editor")  # e.g. role changed later
    r = post(login(viewer), "/api/clients/acme/projects/payment-portal/sections", {"name": "X"})
    assert r.status_code == 403


# ------------------------------------------------------------ members

def test_admin_manages_members(admin_client, admin_user, member, viewer, acme):
    base = "/api/clients/acme/projects/payment-portal/members"
    r = post(admin_client, base, {"user_id": member.pk, "role": "editor"})
    assert r.status_code == 201 and r.json()["email"] == member.email
    assert post(admin_client, base, {"user_id": member.pk}).status_code == 400  # duplicate
    assert post(admin_client, base, {"user_id": admin_user.pk}).status_code == 400  # admins see all anyway
    r = post(admin_client, base, {"user_id": viewer.pk, "role": "editor"})
    assert r.status_code == 400 and "role" in r.json()
    vid = post(admin_client, base, {"user_id": viewer.pk, "role": "viewer"}).json()["id"]

    mid = admin_client.get(base).json()[0]["id"]
    assert patch(admin_client, f"{base}/{mid}", {"role": "viewer"}).json()["role"] == "viewer"
    assert patch(admin_client, f"{base}/{vid}", {"role": "editor"}).status_code == 400
    assert admin_client.delete(f"{base}/{mid}").status_code == 204


def test_member_cannot_manage_members(member_client, member, viewer, acme):
    _, project = acme
    ProjectMember.objects.create(project=project, user=member, role="editor")
    base = "/api/clients/acme/projects/payment-portal/members"
    assert member_client.get(base).status_code == 200
    assert post(member_client, base, {"user_id": viewer.pk, "role": "viewer"}).status_code == 403


def test_disabled_user_cannot_be_added(admin_client, member, acme):
    member.is_active = False
    member.save()
    r = post(admin_client, "/api/clients/acme/projects/payment-portal/members", {"user_id": member.pk})
    assert r.status_code == 400


# ------------------------------------------------------------ contacts

def test_contacts_permissions(admin_client, member, viewer, acme):
    _, project = acme
    base = "/api/clients/acme/contacts"
    ProjectMember.objects.create(project=project, user=member, role="editor")
    ProjectMember.objects.create(project=project, user=viewer, role="viewer")
    ed, vw = login(member), login(viewer)

    r = post(ed, base, {"name": "Jane", "email": "Jane@Acme.com", "title": "CTO"})
    assert r.status_code == 201 and r.json()["email"] == "jane@acme.com"
    assert post(ed, base, {"email": "JANE@acme.com"}).status_code == 400  # duplicate
    assert post(vw, base, {"email": "x@acme.com"}).status_code == 403
    assert vw.get(base).status_code == 200

    cid = r.json()["id"]
    assert patch(ed, f"{base}/{cid}", {"title": "CEO"}).json()["title"] == "CEO"
    assert vw.delete(f"{base}/{cid}").status_code == 403
    assert admin_client.delete(f"{base}/{cid}").status_code == 204
    assert not ClientContact.objects.exists()

    # project viewer who isn't an editor anywhere can't manage contacts
    assert vw.get("/api/clients/acme").json()["can_manage_contacts"] is False
    assert ed.get("/api/clients/acme").json()["can_manage_contacts"] is True

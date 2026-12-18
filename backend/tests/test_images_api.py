from unittest import mock

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.clients.models import Client, Project, ProjectMember
from apps.documents import images
from apps.documents.models import Document, Image

pytestmark = pytest.mark.django_db

URL = "/api/clients/acme/projects/portal/images"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
FAKE = {"public_id": "inkwell/acme/portal/abc123", "width": 800, "height": 600, "bytes": 72,
        "secure_url": "https://res.cloudinary.com/demo/image/upload/v1/inkwell/acme/portal/abc123.png"}


@pytest.fixture(autouse=True)
def cloudinary_settings(settings):
    settings.CLOUDINARY_URL = "cloudinary://key:secret@demo"
    settings.CLOUDINARY_FOLDER = "inkwell"


@pytest.fixture
def project(admin_user):
    c = Client.objects.create(name="Acme", slug="acme", created_by=admin_user)
    return Project.objects.create(client=c, name="Portal", slug="portal")


def png(name="shot.png", data=PNG):
    return SimpleUploadedFile(name, data, content_type="image/png")


def test_upload_stores_image_and_returns_optimized_url(admin_client, project, admin_user):
    Document.objects.create(project=project, title="Login", slug="login", owner=admin_user)
    with mock.patch("cloudinary.uploader.upload", return_value=FAKE) as up:
        r = admin_client.post(URL, {"file": png(), "document": "login"})
    assert r.status_code == 201, r.json()
    assert r.json()["url"] == "https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1/inkwell/acme/portal/abc123.png"
    assert up.call_args.kwargs["folder"] == "inkwell/acme/portal"
    img = Image.objects.get()
    assert img.document.slug == "login" and img.width == 800 and img.content_type == "image/png"


@pytest.mark.parametrize("data", [b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>", b"MZ\x90\x00", b""])
def test_rejects_non_images_by_content(admin_client, project, data):
    with mock.patch("cloudinary.uploader.upload") as up:
        r = admin_client.post(URL, {"file": png("evil.png", data)})
    assert r.status_code == 400
    up.assert_not_called()


def test_detects_webp_and_jpeg():
    assert images.sniff(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert images.sniff(b"\xff\xd8\xff\xe0") == "image/jpeg"


def test_too_large(admin_client, project, settings):
    settings.IMAGE_MAX_BYTES = 10
    r = admin_client.post(URL, {"file": png()})
    assert r.status_code == 400


def test_not_configured(admin_client, project, settings):
    settings.CLOUDINARY_URL = ""
    assert admin_client.post(URL, {"file": png()}).status_code == 503


def test_cloudinary_error_is_502(admin_client, project):
    with mock.patch("cloudinary.uploader.upload", side_effect=RuntimeError("down")):
        assert admin_client.post(URL, {"file": png()}).status_code == 502
    assert not Image.objects.exists()


def test_viewer_and_outsider_cannot_upload(member, member_client, project):
    assert member_client.post(URL, {"file": png()}).status_code == 404
    ProjectMember.objects.create(project=project, user=member, role="viewer")
    assert member_client.post(URL, {"file": png()}).status_code == 403


def test_editor_can_upload(member, member_client, project):
    ProjectMember.objects.create(project=project, user=member, role="editor")
    with mock.patch("cloudinary.uploader.upload", return_value=FAKE):
        assert member_client.post(URL, {"file": png()}).status_code == 201

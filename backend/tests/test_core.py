import pytest
from django.conf import settings


@pytest.mark.django_db
def test_health_ok(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert r.json()["database"] is True


@pytest.mark.django_db
@pytest.mark.parametrize("path", ["/", "/app", "/login", "/acme/payment-portal/initial-requirements/v1.1"])
def test_spa_routes_serve_index(client, path, tmp_path, monkeypatch):
    (tmp_path / "index.html").write_text("<div id=root></div>")
    monkeypatch.setattr(settings, "FRONTEND_DIST", tmp_path)
    r = client.get(path)
    assert r.status_code == 200
    assert b"<div id=root>" in r.content


@pytest.mark.django_db
def test_spa_missing_build_explains(client, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "FRONTEND_DIST", tmp_path)
    r = client.get("/app")
    assert r.status_code == 503
    assert b"npm run build" in r.content


@pytest.mark.django_db
def test_unknown_api_route_is_404_not_spa(client):
    assert client.get("/api/does-not-exist").status_code == 404

import threading

from django.core.management import call_command


def test_collectstatic_compresses_without_threads(settings, tmp_path, monkeypatch):
    """cPanel caps threads: collectstatic must not start any."""
    settings.STATIC_ROOT = tmp_path / "static"
    src = tmp_path / "dist" / "assets"
    src.mkdir(parents=True)
    (src / "app-abc12345.js").write_text("console.log('x');" * 200)
    settings.STATICFILES_DIRS = [tmp_path / "dist"]

    def no_threads(self, *a, **kw):
        raise RuntimeError("can't start new thread")

    monkeypatch.setattr(threading.Thread, "start", no_threads)
    call_command("collectstatic", "--noinput", "-v0")

    out = settings.STATIC_ROOT / "assets"
    assert (out / "app-abc12345.js").exists()
    assert (out / "app-abc12345.js.gz").exists()

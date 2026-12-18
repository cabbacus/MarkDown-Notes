from django.conf import settings
from django.db import connection
from django.http import HttpResponse
from django.views.decorators.http import require_safe
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    """Liveness + database check. Used after each deploy and by uptime monitors."""
    db_ok = True
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        db_ok = False
    return Response(
        {"status": "ok" if db_ok else "degraded", "database": db_ok, "version": settings.APP_VERSION},
        status=200 if db_ok else 503,
    )


_SPA_MISSING = """<!doctype html><meta charset="utf-8"><title>Inkwell</title>
<p style="font-family:sans-serif">The React build was not found (<code>frontend/dist/index.html</code>).
In development open <a href="http://localhost:5173">http://localhost:5173</a>;
for production run <code>npm run build</code> in <code>frontend/</code>.</p>"""


@require_safe
def spa(request):
    """Serve the React app's index.html for every non-API route."""
    index = settings.FRONTEND_DIST / "index.html"
    try:
        html = index.read_text(encoding="utf-8")
    except FileNotFoundError:
        return HttpResponse(_SPA_MISSING, status=503)
    response = HttpResponse(html)
    response["Cache-Control"] = "no-cache"
    return response

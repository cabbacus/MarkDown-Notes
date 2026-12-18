from django.contrib import admin
from django.urls import include, path, re_path

from apps.core.views import spa

admin.site.site_header = "Inkwell admin"
admin.site.site_title = "Inkwell admin"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("apps.core.urls")),
    # Everything else is a React route (/app/..., /login, /{client}/{project}/...).
    re_path(r"^(?!api/|admin/|static/).*$", spa, name="spa"),
]

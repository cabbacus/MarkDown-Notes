from django.urls import include, path

from . import views

urlpatterns = [
    path("health", views.health, name="health"),
    path("", include("apps.accounts.urls")),
    path("", include("apps.clients.urls")),
    path("", include("apps.documents.urls")),
    path("", include("apps.shares.urls")),
    path("", include("apps.notes.urls")),
]

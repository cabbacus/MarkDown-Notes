from django.urls import path

from . import views

P = "clients/<str:client_slug>/projects/<str:project_slug>"
D = f"{P}/documents/<str:doc_slug>"

urlpatterns = [
    path(f"{P}/documents", views.DocumentListView.as_view()),
    path(f"{P}/documents/upload", views.DocumentUploadView.as_view()),
    path(f"{P}/documents/reorder", views.DocumentReorderView.as_view()),
    path(f"{P}/images", views.ImageUploadView.as_view()),
    path(D, views.DocumentDetailView.as_view()),
    path(f"{D}/publish", views.PublishView.as_view()),
    path(f"{D}/publish-info", views.PublishInfoView.as_view()),
    path(f"{D}/versions", views.VersionListView.as_view()),
    path(f"{D}/versions/<str:label>", views.VersionDetailView.as_view()),
    path(f"{D}/versions/<str:label>/restore", views.RestoreView.as_view()),
    path(f"reader/{P}", views.ReaderTreeView.as_view()),
    path(f"reader/{D}", views.ReaderDocumentView.as_view()),
    path("reader/resolve", views.ResolvePathView.as_view()),
    path(f"reader/{P}/search", views.ReaderSearchView.as_view()),
    path("search", views.SearchView.as_view()),
    path("documents/quick", views.QuickCreateView.as_view()),
]

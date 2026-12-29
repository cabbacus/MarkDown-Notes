from django.urls import path

from . import views

R = "reader/clients/<str:client_slug>/projects/<str:project_slug>/documents/<str:doc_slug>/notes"

urlpatterns = [
    path(R, views.NoteListView.as_view()),
    path(f"{R}/read", views.NoteReadView.as_view()),
    path(f"{R}/export", views.NoteExportView.as_view()),
    path(f"{R}/<int:pk>", views.NoteDetailView.as_view()),
    path(f"{R}/<int:pk>/replies", views.NoteReplyView.as_view()),
    path("notes/inbox", views.InboxView.as_view()),
    path("notes/inbox/count", views.InboxCountView.as_view()),
]

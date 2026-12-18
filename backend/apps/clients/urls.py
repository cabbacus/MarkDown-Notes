from django.urls import path

from . import views as v

C = "clients/<str:client_slug>"
P = f"{C}/projects/<str:project_slug>"

urlpatterns = [
    path("projects", v.MyProjectsView.as_view()),
    path("clients", v.ClientListView.as_view()),
    path(C, v.ClientDetailView.as_view()),
    path(f"{C}/contacts", v.ContactListView.as_view()),
    path(f"{C}/contacts/<int:pk>", v.ContactDetailView.as_view()),
    path(f"{C}/projects", v.ProjectListView.as_view()),
    path(P, v.ProjectDetailView.as_view()),
    path(f"{P}/sections", v.SectionListView.as_view()),
    path(f"{P}/sections/reorder", v.SectionReorderView.as_view()),
    path(f"{P}/sections/<int:pk>", v.SectionDetailView.as_view()),
    path(f"{P}/members", v.MemberListView.as_view()),
    path(f"{P}/members/<int:pk>", v.MemberDetailView.as_view()),
]

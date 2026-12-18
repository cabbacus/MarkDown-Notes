from django.urls import path

from . import views

P = "clients/<str:client_slug>/projects/<str:project_slug>/shares"

urlpatterns = [
    path(P, views.ShareListView.as_view()),
    path(f"{P}/<int:pk>", views.ShareDetailView.as_view()),
    path(f"{P}/<int:pk>/link", views.ShareLinkView.as_view()),
    path(f"{P}/<int:pk>/resend", views.ShareResendView.as_view()),
    path(f"{P}/<int:pk>/revoke", views.ShareRevokeView.as_view()),
    path("s/open", views.OpenShareView.as_view()),
    path("s/verify", views.VerifyShareView.as_view()),
    path("s/resend-code", views.ResendCodeView.as_view()),
    path("s/leave", views.LeaveView.as_view()),
    path("s/mine", views.SharedWithMeView.as_view()),
]

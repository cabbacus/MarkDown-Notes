from django.urls import path

from . import views as v

urlpatterns = [
    # session
    path("auth/csrf", v.CsrfView.as_view()),
    path("auth/me", v.MeView.as_view()),
    path("auth/login", v.LoginView.as_view()),
    path("auth/logout", v.LogoutView.as_view()),
    path("auth/login/2fa", v.LoginTwoFactorView.as_view()),
    path("auth/2fa/setup", v.TwoFactorSetupView.as_view()),
    path("auth/2fa/enable", v.TwoFactorEnableView.as_view()),
    path("auth/2fa/disable", v.TwoFactorDisableView.as_view()),
    path("auth/2fa/recovery-codes", v.RecoveryCodesView.as_view()),
    # passwords
    path("auth/password/change", v.PasswordChangeView.as_view()),
    path("auth/password/reset", v.PasswordResetRequestView.as_view()),
    path("auth/password/reset/confirm", v.PasswordResetConfirmView.as_view()),
    # invite links (public)
    path("auth/invites/<str:token>", v.InviteAcceptView.as_view()),
    # admin
    path("invites", v.InviteListCreateView.as_view()),
    path("invites/<int:pk>/resend", v.InviteResendView.as_view()),
    path("invites/<int:pk>/revoke", v.InviteRevokeView.as_view()),
    path("users", v.UserListCreateView.as_view()),
    path("users/<int:pk>", v.UserDetailView.as_view()),
    path("users/<int:pk>/reset-2fa", v.UserResetTwoFactorView.as_view()),
]

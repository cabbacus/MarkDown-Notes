from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.tokens import default_token_generator
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.utils.encoding import force_str
from django.utils.http import urlsafe_base64_decode
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.tokens import hash_token, new_token
from apps.jobs.registry import enqueue

from . import serializers as s
from .models import Invite, User
from .permissions import IsAdminRole


def enforce_csrf(request):
    """DRF only checks CSRF for signed-in session users. The anonymous
    endpoints (login, invite accept, reset) check it explicitly too."""
    SessionAuthentication().enforce_csrf(request)


def me_response(user, code=status.HTTP_200_OK):
    return Response(s.MeSerializer(user).data, status=code)


# ---------------------------------------------------------------- session

@method_decorator(ensure_csrf_cookie, name="dispatch")
class CsrfView(APIView):
    """GET once at app start so the browser has a csrftoken cookie."""

    permission_classes = [AllowAny]

    def get(self, request):
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    permission_classes = [IsAuthenticated]  # allowed even when a password change is pending

    def get(self, request):
        return me_response(request.user)


class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "login"

    def post(self, request):
        enforce_csrf(request)
        data = s.LoginSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = authenticate(request, username=data.validated_data["email"],
                            password=data.validated_data["password"])
        if user is None:
            raise ValidationError({"detail": "Email or password is incorrect."})
        login(request, user)
        return me_response(user)


class LogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- passwords

class PasswordChangeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = s.PasswordChangeSerializer(data=request.data, context={"request": request})
        data.is_valid(raise_exception=True)
        user = request.user
        user.set_password(data.validated_data["new_password"])
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password"])
        update_session_auth_hash(request, user)  # stay signed in here, sign out other sessions
        return me_response(user)


class PasswordResetRequestView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "password_reset"

    def post(self, request):
        enforce_csrf(request)
        data = s.PasswordResetRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = User.objects.filter(email__iexact=data.validated_data["email"], is_active=True).first()
        if user is not None:
            enqueue("accounts.send_password_reset", {"user_id": user.pk}, run_now=True)
        # Same answer whether or not the email exists.
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordResetConfirmView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "token"

    def post(self, request):
        enforce_csrf(request)
        data = s.PasswordResetConfirmSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        user = None
        try:
            uid = force_str(urlsafe_base64_decode(data.validated_data["uid"]))
            user = User.objects.get(pk=uid, is_active=True)
        except (ValueError, TypeError, OverflowError, User.DoesNotExist):
            pass
        if user is None or not default_token_generator.check_token(user, data.validated_data["token"]):
            raise ValidationError({"detail": "This reset link is invalid or has expired. Request a new one."})
        try:
            s._check_password(data.validated_data["new_password"], user)
        except ValidationError as e:
            raise ValidationError({"new_password": e.detail})
        user.set_password(data.validated_data["new_password"])
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password"])
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- invites (public side)

INVALID_INVITE = "This invite link is not valid. It may have expired or been replaced by a newer one."


def _usable_invite(token: str) -> Invite:
    invite = Invite.objects.usable().select_related("invited_by").filter(token_hash=hash_token(token)).first()
    if invite is None:
        raise NotFound(INVALID_INVITE)
    return invite


class InviteAcceptView(APIView):
    permission_classes = [AllowAny]
    throttle_scope = "token"

    def get(self, request, token):
        return Response(s.InvitePublicSerializer(_usable_invite(token)).data)

    def post(self, request, token):
        enforce_csrf(request)
        with transaction.atomic():
            invite = _usable_invite(token)
            invite = Invite.objects.select_for_update().get(pk=invite.pk)
            if invite.status != "pending":
                raise NotFound(INVALID_INVITE)
            if User.objects.filter(email__iexact=invite.email).exists():
                raise ValidationError({"detail": "An account with this email already exists. Sign in instead."})
            data = s.InviteAcceptSerializer(data=request.data, context={"invite": invite})
            data.is_valid(raise_exception=True)
            user = User.objects.create_user(
                email=invite.email, password=data.validated_data["password"],
                name=data.validated_data["name"].strip(), role=invite.role,
            )
            invite.accepted_at = timezone.now()
            invite.accepted_user = user
            invite.save(update_fields=["accepted_at", "accepted_user"])
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        return me_response(user, status.HTTP_201_CREATED)


# ---------------------------------------------------------------- admin: invites

def _invite_expiry():
    return timezone.now() + timedelta(days=settings.INVITE_TTL_DAYS)


class InviteListCreateView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        qs = Invite.objects.select_related("invited_by").filter(accepted_at__isnull=True, revoked_at__isnull=True)
        return Response(s.InviteSerializer(qs, many=True).data)

    def post(self, request):
        data = s.InviteSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            # one open invite per email: re-inviting replaces the old one
            Invite.objects.pending().filter(email=data.validated_data["email"]).update(revoked_at=timezone.now())
            # Placeholder hash of a random token nobody knows; the real link is
            # generated by the send job (apps/accounts/tasks.py).
            invite = data.save(invited_by=request.user, expires_at=_invite_expiry(),
                               token_hash=new_token()[1])
            enqueue("accounts.send_invite", {"invite_id": invite.pk}, run_now=True)
        return Response(s.InviteSerializer(invite).data, status=status.HTTP_201_CREATED)


class InviteResendView(APIView):
    permission_classes = [IsAdminRole]

    def post(self, request, pk):
        invite = get_object_or_404(Invite.objects.pending(), pk=pk)
        if User.objects.filter(email__iexact=invite.email).exists():
            raise ValidationError({"detail": "This person already has an account."})
        invite.expires_at = _invite_expiry()
        invite.save(update_fields=["expires_at"])
        enqueue("accounts.send_invite", {"invite_id": invite.pk}, run_now=True)
        return Response(s.InviteSerializer(invite).data)


class InviteRevokeView(APIView):
    permission_classes = [IsAdminRole]

    def post(self, request, pk):
        invite = get_object_or_404(Invite.objects.pending(), pk=pk)
        invite.revoked_at = timezone.now()
        invite.save(update_fields=["revoked_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- admin: users

class UserListCreateView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request):
        return Response(s.UserSerializer(User.objects.order_by("email"), many=True).data)

    def post(self, request):
        """Create an account directly with a temporary password (must be changed at first sign-in)."""
        data = s.UserCreateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            user = data.save()
            Invite.objects.pending().filter(email=user.email).update(revoked_at=timezone.now())
        return Response(s.UserSerializer(user).data, status=status.HTTP_201_CREATED)


class UserDetailView(APIView):
    permission_classes = [IsAdminRole]

    def patch(self, request, pk):
        user = get_object_or_404(User, pk=pk)
        data = s.UserSerializer(user, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        new_role = data.validated_data.get("role", user.role)
        new_active = data.validated_data.get("is_active", user.is_active)

        if user.pk == request.user.pk and (new_role != user.role or not new_active):
            raise ValidationError({"detail": "You can't change your own role or disable your own account."})
        losing_admin = user.role == User.Role.ADMIN and user.is_active and (
            new_role != User.Role.ADMIN or not new_active)
        if losing_admin and not User.objects.filter(role=User.Role.ADMIN, is_active=True).exclude(pk=user.pk).exists():
            raise ValidationError({"detail": "There must be at least one active admin."})

        data.save()
        return Response(data.data)

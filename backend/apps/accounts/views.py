import time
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
from . import totp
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

    def patch(self, request):
        """Your own name and note-email setting."""
        data = s.MeSerializer(request.user, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        data.save()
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
        if user.two_factor_enabled:
            # Password is right; the session holds who is half signed in until the code arrives.
            request.session[PENDING_KEY] = {"user": user.pk, "at": int(time.time()), "tries": 0}
            return Response({"two_factor_required": True})
        login(request, user)
        return me_response(user)


PENDING_KEY = "inkwell_2fa_pending"
PENDING_SECONDS = 300
PENDING_TRIES = 5
WRONG_CODE = "That code didn't work. Check the time on your phone, or use a recovery code."


def _check_second_factor(user, code: str) -> bool:
    """A current authenticator code, or an unused recovery code (used up on success)."""
    step = totp.verify(user.totp_secret, code, last_step=user.totp_last_step)
    if step is not None:
        user.totp_last_step = step
        user.save(update_fields=["totp_last_step"])
        return True
    h = totp.hash_recovery(code)
    if h in (user.recovery_codes or []):
        user.recovery_codes = [x for x in user.recovery_codes if x != h]
        user.save(update_fields=["recovery_codes"])
        return True
    return False


def _restart_sign_in():
    return Response({"detail": "Sign-in timed out. Enter your email and password again.", "restart": True},
                    status=status.HTTP_400_BAD_REQUEST)


class LoginTwoFactorView(APIView):
    """Second step of sign-in for people with two-step sign-in on."""

    permission_classes = [AllowAny]
    throttle_scope = "login"

    def post(self, request):
        enforce_csrf(request)
        data = s.TwoFactorCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        pending = request.session.get(PENDING_KEY)
        if not pending or time.time() - pending["at"] > PENDING_SECONDS or pending["tries"] >= PENDING_TRIES:
            request.session.pop(PENDING_KEY, None)
            return _restart_sign_in()
        user = User.objects.filter(pk=pending["user"], is_active=True).first()
        if user is None or not user.two_factor_enabled:
            request.session.pop(PENDING_KEY, None)
            return _restart_sign_in()
        with transaction.atomic():
            user = User.objects.select_for_update().get(pk=user.pk)
            ok = _check_second_factor(user, data.validated_data["code"])
        if not ok:
            pending["tries"] += 1
            request.session[PENDING_KEY] = pending
            raise ValidationError({"code": [WRONG_CODE]})
        request.session.pop(PENDING_KEY, None)
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        return me_response(user)


# ---------------------------------------------------------------- two-step sign-in settings

SETUP_KEY = "inkwell_2fa_setup"


class TwoFactorSetupView(APIView):
    """Start: a new secret kept in the session (not saved) + a QR code for the authenticator app."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        if request.user.two_factor_enabled:
            raise ValidationError({"detail": "Two-step sign-in is already on."})
        secret = totp.new_secret()
        request.session[SETUP_KEY] = secret
        uri = totp.otpauth_uri(secret, request.user.email)
        return Response({"secret": secret, "otpauth_uri": uri, "qr_image": totp.qr_image(uri)})


class TwoFactorEnableView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = s.TwoFactorCodeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        secret = request.session.get(SETUP_KEY)
        if not secret:
            raise ValidationError({"detail": "Start the setup again."})
        step = totp.verify(secret, data.validated_data["code"])
        if step is None:
            raise ValidationError({"code": ["That code didn't match. Check the time on your phone and try again."]})
        user = request.user
        codes, hashes = totp.new_recovery_codes()
        user.totp_secret, user.totp_last_step, user.recovery_codes = secret, step, hashes
        user.totp_enabled_at = timezone.now()
        user.save(update_fields=["totp_secret", "totp_last_step", "recovery_codes", "totp_enabled_at"])
        request.session.pop(SETUP_KEY, None)
        return Response({"recovery_codes": codes, "me": s.MeSerializer(user).data})


class TwoFactorDisableView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        s.PasswordConfirmSerializer(data=request.data, context={"request": request}).is_valid(raise_exception=True)
        user = request.user
        user.clear_two_factor()
        user.save(update_fields=["totp_secret", "totp_enabled_at", "totp_last_step", "recovery_codes"])
        return me_response(user)


class RecoveryCodesView(APIView):
    """New recovery codes; the old ones stop working."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        s.PasswordConfirmSerializer(data=request.data, context={"request": request}).is_valid(raise_exception=True)
        user = request.user
        if not user.two_factor_enabled:
            raise ValidationError({"detail": "Two-step sign-in is off."})
        codes, hashes = totp.new_recovery_codes()
        user.recovery_codes = hashes
        user.save(update_fields=["recovery_codes"])
        return Response({"recovery_codes": codes})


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


class UserResetTwoFactorView(APIView):
    """Admin: turn off someone's two-step sign-in (lost phone and recovery codes)."""

    permission_classes = [IsAdminRole]

    def post(self, request, pk):
        user = get_object_or_404(User, pk=pk)
        user.clear_two_factor()
        user.save(update_fields=["totp_secret", "totp_enabled_at", "totp_last_step", "recovery_codes"])
        return Response(s.UserSerializer(user).data)

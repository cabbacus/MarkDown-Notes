"""Background jobs for accounts. Tokens are generated here, at send time,
so raw tokens never sit in the jobs table."""

from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.utils import timezone
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode

from apps.core.email import send_templated_email
from apps.core.tokens import new_token
from apps.jobs.registry import job

from .models import Invite, User


@job("accounts.send_invite")
def send_invite(payload):
    invite = Invite.objects.select_related("invited_by").filter(pk=payload["invite_id"]).first()
    if invite is None or invite.status != "pending":
        return  # revoked/accepted/expired meanwhile: nothing to send

    raw, token_hash = new_token()  # a fresh token on every send: older links stop working
    invite.token_hash = token_hash
    invite.sent_at = timezone.now()
    invite.save(update_fields=["token_hash", "sent_at"])

    inviter = invite.invited_by.get_full_name() if invite.invited_by else "The Inkwell admin"
    send_templated_email(
        invite.email,
        f"{inviter} invited you to Inkwell",
        "invite",
        {
            "inviter": inviter,
            "role": invite.get_role_display(),
            "message": invite.message,
            "accept_url": f"{settings.SITE_URL}/invite/{raw}",
            "expires_at": invite.expires_at,
        },
    )


@job("accounts.send_password_reset")
def send_password_reset(payload):
    user = User.objects.filter(pk=payload["user_id"], is_active=True).first()
    if user is None:
        return
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    token = default_token_generator.make_token(user)
    send_templated_email(
        user.email,
        "Reset your Inkwell password",
        "password_reset",
        {
            "name": user.get_short_name(),
            "reset_url": f"{settings.SITE_URL}/reset/{uid}/{token}",
            "valid_hours": settings.PASSWORD_RESET_TIMEOUT // 3600,
        },
    )

from django.db import transaction
from django.db.models import F, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.views import enforce_csrf
from apps.clients.views import get_project, require_project_edit
from apps.core.tokens import hash_token
from apps.jobs.registry import enqueue

from . import access
from .models import ClientShare
from .serializers import OpenSerializer, ShareCreateSerializer, ShareOptionsSerializer, ShareSerializer, VerifySerializer
from .tasks import code_hash

INVALID = "This link isn't valid. It may have expired or been turned off. Ask the sender for a new one."
CODE_RESEND_SECONDS = 60
MAX_CODE_ATTEMPTS = 5


def _shares(project):
    return (ClientShare.objects.filter(project=project)
            .select_related("created_by").prefetch_related("documents"))


def _get_share(request, client_slug, project_slug, pk) -> ClientShare:
    project = get_project(request, client_slug, project_slug)
    require_project_edit(request, project)
    share = _shares(project).filter(pk=pk).first()
    if share is None:
        raise NotFound("Share not found.")
    return share


def _apply_options(share: ClientShare, v: dict):
    for f in ("can_view_history", "can_see_others_notes", "require_email_verify", "message"):
        if f in v:
            setattr(share, f, v[f])
    if "expires_in_days" in v:
        share.expires_at = ClientShare.default_expiry(v["expires_in_days"])


# ------------------------------------------------------------ team side

class ShareListView(APIView):
    def get(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        return Response(ShareSerializer(_shares(project), many=True).data)

    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        data = ShareCreateSerializer(data=request.data, context={"project": project})
        data.is_valid(raise_exception=True)
        v = data.validated_data
        contact = v["contact"]
        with transaction.atomic():
            if contact.pk is None:
                contact.save()
            share = ClientShare(project=project, contact=contact, email=contact.email, name=contact.name,
                                created_by=request.user, expires_at=ClientShare.default_expiry(),
                                token_hash=hash_token(ClientShare().nonce))  # placeholder until we have a pk
            _apply_options(share, v)
            share.save()
            share.refresh_token_hash()
            share.save(update_fields=["token_hash"])
            if v.get("document_ids"):
                share.documents.set(v["document_ids"])
            if v["send_email"]:
                enqueue("shares.send_link", {"share_id": share.pk}, run_now=True)
        out = ShareSerializer(share).data
        out["link"] = share.link
        return Response(out, status=status.HTTP_201_CREATED)


class ShareDetailView(APIView):
    def patch(self, request, client_slug, project_slug, pk):
        share = _get_share(request, client_slug, project_slug, pk)
        data = ShareOptionsSerializer(data=request.data, context={"project": share.project})
        data.is_valid(raise_exception=True)
        v = data.validated_data
        _apply_options(share, v)
        share.save()
        if "document_ids" in v:
            share.documents.set(v["document_ids"])
        return Response(ShareSerializer(share).data)


class ShareLinkView(APIView):
    def get(self, request, client_slug, project_slug, pk):
        share = _get_share(request, client_slug, project_slug, pk)
        if not share.is_active:
            raise ValidationError({"detail": "This share is no longer active."})
        return Response({"link": share.link})


class ShareResendView(APIView):
    """Email the link again. With new_link=true the old link (and browsers using it) stop working."""

    def post(self, request, client_slug, project_slug, pk):
        share = _get_share(request, client_slug, project_slug, pk)
        if share.revoked_at:
            raise ValidationError({"detail": "This share was turned off. Create a new one."})
        if request.data.get("new_link"):
            share.new_link()
        if share.expires_at <= timezone.now():
            share.expires_at = ClientShare.default_expiry(int(request.data.get("expires_in_days") or 30))
        share.save()
        if request.data.get("send_email", True):
            enqueue("shares.send_link", {"share_id": share.pk}, run_now=True)
        out = ShareSerializer(share).data
        out["link"] = share.link
        return Response(out)


class ShareRevokeView(APIView):
    def post(self, request, client_slug, project_slug, pk):
        share = _get_share(request, client_slug, project_slug, pk)
        if not share.revoked_at:
            share.revoked_at = timezone.now()
            share.save(update_fields=["revoked_at"])
        return Response(ShareSerializer(share).data)


# ------------------------------------------------------------ client side (no login)

def _share_for_token(token: str) -> ClientShare:
    share = (ClientShare.objects.active().select_related("project__client")
             .filter(token_hash=hash_token(token.strip())).first())
    if share is None:
        raise NotFound(INVALID)
    return share


def _landing(share: ClientShare) -> str:
    docs = list(share.documents.all()[:2])
    base = f"/{share.project.client.slug}/{share.project.slug}"
    return f"{base}/{docs[0].slug}" if len(docs) == 1 else base


def _email_hint(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{local[:1]}{'•' * max(len(local) - 1, 2)}@{domain}"


def _safe_next(share: ClientShare, nxt) -> str | None:
    """Only pages inside the shared project (e.g. from a 'new reply' email)."""
    base = f"/{share.project.client.slug}/{share.project.slug}"
    if isinstance(nxt, str) and (nxt == base or nxt.startswith(base + "/") or nxt.startswith(base + "?")) \
            and "//" not in nxt and "\\" not in nxt:
        return nxt
    return None


def _opened(request, share: ClientShare, verified: bool) -> Response:
    now = timezone.now()
    ClientShare.objects.filter(pk=share.pk).update(
        first_opened_at=Coalesce("first_opened_at", Value(now)), last_opened_at=now, last_seen_at=now,
        open_count=F("open_count") + 1)
    resp = Response({"redirect": _safe_next(share, request.data.get("next")) or _landing(share)})
    access.add_to_cookie(request, resp, share, verified)
    return resp


def _send_code_if_due(share: ClientShare):
    now = timezone.now()
    if share.code_sent_at and (now - share.code_sent_at).total_seconds() < CODE_RESEND_SECONDS:
        return
    ClientShare.objects.filter(pk=share.pk).update(code_sent_at=now)
    enqueue("shares.send_code", {"share_id": share.pk}, run_now=True)


class PublicView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []  # no session needed; CSRF checked explicitly
    throttle_scope = "token"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if request.method == "POST":
            enforce_csrf(request)


class OpenShareView(PublicView):
    def post(self, request):
        data = OpenSerializer(data=request.data)
        if not data.is_valid():
            raise NotFound(INVALID)
        share = _share_for_token(data.validated_data["token"])
        if share.require_email_verify:
            entry = next((e for e in access.read_cookie(request) if e["s"] == share.pk), None)
            if not (entry and entry.get("v") and share.token_hash.startswith(entry["h"])):
                _send_code_if_due(share)
                return Response({"verify": True, "email_hint": _email_hint(share.email),
                                 "project": share.project.name, "client": share.project.client.name})
        return _opened(request, share, verified=share.require_email_verify)


class VerifyShareView(PublicView):
    def post(self, request):
        data = VerifySerializer(data=request.data)
        data.is_valid(raise_exception=True)
        share = _share_for_token(data.validated_data["token"])
        code = data.validated_data["code"].strip()
        now = timezone.now()
        if share.code_attempts >= MAX_CODE_ATTEMPTS or not share.code_expires_at or share.code_expires_at <= now:
            raise ValidationError({"code": ["This code has expired. Send a new one."]})
        if share.code_hash != code_hash(share, code):
            ClientShare.objects.filter(pk=share.pk).update(code_attempts=share.code_attempts + 1)
            raise ValidationError({"code": ["That code isn't right."]})
        share.code_hash, share.code_expires_at, share.verified_at = "", None, now
        share.save(update_fields=["code_hash", "code_expires_at", "verified_at"])
        return _opened(request, share, verified=True)


class ResendCodeView(PublicView):
    def post(self, request):
        data = OpenSerializer(data=request.data)
        if not data.is_valid():
            raise NotFound(INVALID)
        share = _share_for_token(data.validated_data["token"])
        if share.require_email_verify:
            _send_code_if_due(share)
        return Response({"email_hint": _email_hint(share.email)})


class LeaveView(PublicView):
    """Forget shared links in this browser (all, or one project)."""

    def post(self, request):
        keep = []
        if request.data.get("share_id"):
            keep = [e for e in access.read_cookie(request) if e["s"] != int(request.data["share_id"])]
        resp = Response(status=status.HTTP_204_NO_CONTENT)
        access.write_cookie(resp, keep, list(ClientShare.objects.filter(pk__in=[e["s"] for e in keep])))
        return resp


class SharedWithMeView(PublicView):
    """Projects this browser can read through share links (for the client home page)."""

    throttle_scope = None

    def get(self, request):
        return Response([
            {"client": {"name": s.project.client.name, "slug": s.project.client.slug},
             "project": {"name": s.project.name, "slug": s.project.slug},
             "share_id": s.pk, "email": s.email, "expires_at": s.expires_at, "path": _landing(s)}
            for s in access.cookie_shares(request)
        ])



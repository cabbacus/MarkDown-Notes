"""Who is reading: a team member (session), a client (share cookie), or anyone (public documents).

The share cookie is signed and holds [{"s": share_id, "h": token_hash prefix, "v": verified}].
Every request re-checks the share in the database, so revoking, expiry and
"new link" take effect on the next request.
"""

from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.utils import timezone
from rest_framework.exceptions import NotAuthenticated, NotFound

from apps.clients import access as team_access
from apps.clients.models import Project
from apps.documents.models import Document

from .models import ClientShare

COOKIE = "inkwell_share"
SALT = "inkwell.share.cookie"
MAX_SHARES_IN_COOKIE = 20
SEEN_EVERY = timedelta(minutes=5)  # how often a client's reading updates "last seen"


def read_cookie(request) -> list[dict]:
    raw = request.COOKIES.get(COOKIE)
    if not raw:
        return []
    try:
        data = signing.loads(raw, salt=SALT)
    except signing.BadSignature:
        return []
    return [e for e in data if isinstance(e, dict) and "s" in e and "h" in e][:MAX_SHARES_IN_COOKIE]


def write_cookie(response, entries: list[dict], shares: list[ClientShare]):
    if not entries:
        response.delete_cookie(COOKIE, path="/", samesite="Lax")
        return
    latest = max(s.expires_at for s in shares)
    response.set_cookie(
        COOKIE, signing.dumps(entries[-MAX_SHARES_IN_COOKIE:], salt=SALT, compress=True),
        expires=latest, path="/", httponly=True, samesite="Lax", secure=not settings.DEBUG,
    )


def cookie_shares(request) -> list[ClientShare]:
    """Active shares from the cookie that still match their link (and verification)."""
    entries = read_cookie(request)
    if not entries:
        return []
    by_id = {e["s"]: e for e in entries}
    out = []
    for share in ClientShare.objects.active().select_related("project__client").filter(pk__in=by_id):
        e = by_id[share.pk]
        if not share.token_hash.startswith(e["h"]):
            continue  # a new link was made: old cookies stop working
        if share.require_email_verify and not e.get("v"):
            continue
        out.append(share)
    return out


def add_to_cookie(request, response, share: ClientShare, verified: bool):
    entries = [e for e in read_cookie(request) if e["s"] != share.pk]
    entries.append({"s": share.pk, "h": share.token_hash[:16], "v": verified})
    shares = list(ClientShare.objects.filter(pk__in=[e["s"] for e in entries]))
    write_cookie(response, entries, shares)


@dataclass
class Reader:
    project: Project
    share: ClientShare | None = None  # None = team member or public visitor
    user: object | None = None  # the team user (when share is None)
    public: bool = False  # anonymous visitor: public, published documents only

    @property
    def is_team(self) -> bool:
        return self.share is None and not self.public

    @property
    def is_public(self) -> bool:
        return self.public

    @property
    def can_view_history(self) -> bool:
        if self.public:
            return False
        return self.is_team or self.share.can_view_history

    def documents(self):
        """Documents this reader may see (team: all alive; client: shared + published; public: public + published)."""
        if self.public:
            return public_documents(self.project)
        if self.is_team:
            return Document.objects.alive().filter(project=self.project)
        return self.share.allowed_documents()


def public_documents(project):
    return (Document.objects.alive()
            .filter(project=project, is_public=True, latest_version__isnull=False)
            .exclude(status=Document.Status.ARCHIVED))


def _team_user(request):
    u = request.user
    return u if (u and u.is_authenticated and not u.must_change_password) else None


def reader_for(request, client_slug: str, project_slug: str, allow_public: bool = False) -> Reader:
    """Team first, then a client share, then (only where the caller allows it) public documents.

    Notes and other interactive endpoints never pass allow_public, so public visitors can only read.
    """
    user = _team_user(request)
    if user:
        project = (Project.objects.visible_to(user).select_related("client")
                   .filter(client__slug=client_slug, slug=project_slug).first())
        if project:
            return Reader(project=project, user=user)
    for share in cookie_shares(request):
        p = share.project
        if p.client.slug == client_slug and p.slug == project_slug:
            _seen(share)
            return Reader(project=p, share=share)
    if allow_public:
        project = (Project.objects.select_related("client")
                   .filter(client__slug=client_slug, slug=project_slug, status="active", client__archived_at__isnull=True).first())
        if project and public_documents(project).exists():
            return Reader(project=project, public=True)
    if user or read_cookie(request):
        raise NotFound("Project not found.")
    raise NotAuthenticated("Sign in, or open the link from your email.")


def _seen(share: ClientShare):
    """Note that the client came back (one write per few minutes, not per request)."""
    now = timezone.now()
    if share.last_seen_at and now - share.last_seen_at < SEEN_EVERY:
        return
    ClientShare.objects.filter(pk=share.pk).update(last_seen_at=now)
    share.last_seen_at = now


def can_edit(request, reader: Reader) -> bool:
    user = _team_user(request)
    return bool(reader.is_team and user and team_access.can_edit_project(user, reader.project))

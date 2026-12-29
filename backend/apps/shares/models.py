import base64
import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.clients.models import ClientContact, Project
from apps.core.tokens import hash_token
from apps.documents.models import Document


def _nonce() -> str:
    return secrets.token_hex(16)


class ClientShareQuerySet(models.QuerySet):
    def active(self):
        now = timezone.now()
        return self.filter(revoked_at__isnull=True, expires_at__gt=now)


class ClientShare(models.Model):
    """A project shared with one client contact through a private link (no login).

    The link token is HMAC(SECRET_KEY, id + nonce): only its SHA-256 is stored, so the
    database alone can't produce a working link, yet the team can copy or re-send the
    same link. "New link" changes the nonce, which stops the old link (and its cookies).
    """

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="shares")
    contact = models.ForeignKey(ClientContact, null=True, blank=True, on_delete=models.SET_NULL, related_name="shares")
    email = models.EmailField()  # kept even if the contact is deleted
    name = models.CharField(max_length=150, blank=True)
    documents = models.ManyToManyField(Document, blank=True, related_name="shares")  # empty = all published
    message = models.TextField(blank=True, max_length=2000)

    nonce = models.CharField(max_length=32, default=_nonce)
    token_hash = models.CharField(max_length=64, unique=True)

    can_view_history = models.BooleanField(default=False)
    can_see_others_notes = models.BooleanField(default=False)
    require_email_verify = models.BooleanField(default=False)

    code_hash = models.CharField(max_length=64, blank=True)
    code_expires_at = models.DateTimeField(null=True, blank=True)
    code_attempts = models.PositiveSmallIntegerField(default=0)
    code_sent_at = models.DateTimeField(null=True, blank=True)
    verified_at = models.DateTimeField(null=True, blank=True)

    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    first_opened_at = models.DateTimeField(null=True, blank=True)
    last_opened_at = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)  # any reader request, at most every few minutes
    open_count = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    objects = ClientShareQuerySet.as_manager()

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.project} → {self.email}"

    # ---- token
    def raw_token(self) -> str:
        mac = hmac.new(settings.SECRET_KEY.encode(), f"share:{self.pk}:{self.nonce}".encode(), hashlib.sha256)
        return base64.urlsafe_b64encode(mac.digest()).decode().rstrip("=")

    def refresh_token_hash(self):
        """Needs a pk (the token includes it)."""
        self.token_hash = hash_token(self.raw_token())

    def new_link(self):
        self.nonce = _nonce()
        self.refresh_token_hash()

    @property
    def link(self) -> str:
        return f"{settings.SITE_URL}/s/{self.raw_token()}"

    # ---- state
    @property
    def status(self) -> str:
        if self.revoked_at:
            return "revoked"
        if self.expires_at <= timezone.now():
            return "expired"
        return "active"

    @property
    def is_active(self) -> bool:
        return self.status == "active"

    def allowed_documents(self):
        """Published, not deleted documents this share covers."""
        qs = (Document.objects.alive().filter(project=self.project, latest_version__isnull=False)
              .exclude(status=Document.Status.ARCHIVED))
        if self.documents.exists():
            qs = qs.filter(pk__in=self.documents.values("pk"))
        return qs

    @staticmethod
    def default_expiry(days: int = 30):
        return timezone.now() + timedelta(days=days)


def clients_for(document) -> list[ClientShare]:
    """Active shares that can read this (published) document, one per email."""
    out, seen = [], set()
    for share in (ClientShare.objects.active().filter(project_id=document.project_id)
                  .prefetch_related("documents").order_by("-created_at")):
        docs = list(share.documents.all())
        if (not docs or any(d.pk == document.pk for d in docs)) and share.email not in seen:
            seen.add(share.email)
            out.append(share)
    return out

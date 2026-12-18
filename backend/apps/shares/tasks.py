import hashlib
import secrets
from datetime import timedelta
from urllib.parse import urlencode

from django.utils import timezone

from apps.core.email import send_templated_email
from apps.jobs.registry import job

from .models import ClientShare

CODE_MINUTES = 10


def code_hash(share: ClientShare, code: str) -> str:
    return hashlib.sha256(f"{share.pk}:{share.nonce}:{code}".encode()).hexdigest()


@job("shares.send_link")
def send_link(payload):
    share = ClientShare.objects.select_related("project__client", "created_by").filter(pk=payload["share_id"]).first()
    if share is None or not share.is_active:
        return
    sender = share.created_by.get_full_name() if share.created_by else "The team"
    project = share.project
    send_templated_email(
        share.email,
        f"{sender} shared {project.name} ({project.client.name}) with you",
        "share",
        {
            "sender": sender, "name": share.name, "project": project.name, "client": project.client.name,
            "message": share.message, "link": share.link, "expires_at": share.expires_at,
            "documents": list(share.documents.values_list("title", flat=True)),
        },
    )
    ClientShare.objects.filter(pk=share.pk).update(sent_at=timezone.now())


@job("shares.send_code")
def send_code(payload):
    """The code is made here, at send time, so it never sits in the jobs table."""
    share = ClientShare.objects.select_related("project__client").filter(pk=payload["share_id"]).first()
    if share is None or not share.is_active:
        return
    code = f"{secrets.randbelow(1_000_000):06d}"
    share.code_hash = code_hash(share, code)
    share.code_expires_at = timezone.now() + timedelta(minutes=CODE_MINUTES)
    share.code_attempts = 0
    share.save(update_fields=["code_hash", "code_expires_at", "code_attempts"])
    send_templated_email(
        share.email, f"Your Inkwell code: {code}", "share_code",
        {"code": code, "minutes": CODE_MINUTES, "project": share.project.name, "client": share.project.client.name},
    )


@job("shares.version_published")
def version_published(payload):
    from apps.documents.models import DocumentVersion

    version = (DocumentVersion.objects.select_related("document__project__client", "published_by")
               .filter(pk=payload["version_id"]).first())
    if version is None or version.document.deleted_at:
        return
    doc = version.document
    for share in ClientShare.objects.active().filter(pk__in=payload["share_ids"], project_id=doc.project_id):
        if not share.allowed_documents().filter(pk=doc.pk).exists():
            continue
        link = f"{share.link}?{urlencode({'next': f'/{doc.path}'})}"
        send_templated_email(
            share.email, f"{doc.title} {version.label} is available", "version_published",
            {"name": share.name, "document": doc.title, "version": version.label, "change_note": version.change_note,
             "project": doc.project.name, "client": doc.project.client.name, "link": link,
             "publisher": version.published_by.get_full_name() if version.published_by else ""},
        )

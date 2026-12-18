import re

from django.contrib.contenttypes.models import ContentType
from django.db import transaction
from django.db.models import Max
from rest_framework.exceptions import ValidationError

from apps.clients.models import Client, Project, SlugRedirect
from apps.core.slugs import unique_slug

from .models import Document, DocumentVersion

H1_RE = re.compile(r"^\s{0,3}#\s+(.+?)\s*#*\s*$", re.MULTILINE)


def title_from_markdown(text: str, filename: str = "") -> str:
    m = H1_RE.search(text or "")
    if m:
        return m.group(1).strip()[:200]
    stem = re.sub(r"\.(md|markdown)$", "", filename or "", flags=re.I)
    return (re.sub(r"[-_]+", " ", stem).strip() or "Untitled")[:200]


def doc_slug(project: Project, title: str, exclude_pk=None) -> str:
    qs = Document.objects.filter(project=project).exclude(pk=exclude_pk)
    return unique_slug(
        title,
        lambda s: qs.filter(slug=s).exists() or path_redirects_elsewhere(f"{project.path}/{s}", None),
        fallback="document",
    )


def next_order(project: Project, section) -> int:
    m = Document.objects.alive().filter(project=project, section=section).aggregate(m=Max("order"))["m"]
    return 0 if m is None else m + 1


def path_redirects_elsewhere(path: str, obj) -> bool:
    from apps.clients.access import path_taken_by_other

    return path_taken_by_other(path, obj)


@transaction.atomic
def publish(document: Document, user, bump: str = "minor", change_note: str = "") -> DocumentVersion:
    doc = Document.objects.select_for_update().get(pk=document.pk)
    if not doc.draft_content.strip():
        raise ValidationError({"detail": "Write something before publishing."})
    last = doc.versions.order_by("-seq").first()
    if last and last.content == doc.draft_content and last.title == doc.title:
        raise ValidationError({"detail": f"Nothing changed since {last.label}."})
    if last is None:
        major, minor = 1, 0
    elif bump == "major":
        major, minor = last.major + 1, 0
    else:
        major, minor = last.major, last.minor + 1
    version = DocumentVersion.objects.create(
        document=doc, seq=(last.seq + 1 if last else 1), major=major, minor=minor,
        title=doc.title, content=doc.draft_content, change_note=change_note.strip(),
        restored_from=doc.draft_restored_from, published_by=user,
    )
    doc.latest_version = version
    doc.status = Document.Status.PUBLISHED
    doc.draft_restored_from = None
    doc.save(update_fields=["latest_version", "status", "draft_restored_from"])
    from apps.notes.rematch import rematch_notes  # notes depend on documents, not the other way round

    version.rematch = rematch_notes(doc, version)
    return version


def restore_to_draft(document: Document, version: DocumentVersion, user) -> Document:
    document.title = version.title
    document.draft_content = version.content
    document.draft_restored_from = version
    document.draft_revision += 1
    document.draft_updated_by = user
    document.save()
    return document


def resolve_old_path(path: str) -> str | None:
    """Current path for an old (renamed) path, or None.
    Tries the longest recorded prefix: 'acme/pp/doc' → 'acme/pp' → 'acme'."""
    parts = [p for p in path.strip("/").split("/") if p]
    for i in range(len(parts), 0, -1):
        redirect = SlugRedirect.objects.filter(old_path="/".join(parts[:i])).first()
        if redirect is None:
            continue
        target = redirect.target
        if target is None or isinstance(target, Document) and target.deleted_at:
            return None
        if isinstance(target, (Client, Project, Document)):
            return "/".join([target.path, *parts[i:]])
    return None


def record_doc_redirect(old_path: str, doc: Document):
    ct = ContentType.objects.get_for_model(doc)
    SlugRedirect.objects.update_or_create(old_path=old_path, defaults={"content_type": ct, "object_id": doc.pk})

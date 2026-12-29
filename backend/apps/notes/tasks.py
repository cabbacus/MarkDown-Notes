from datetime import datetime, timedelta
from urllib.parse import urlencode

from django.conf import settings
from django.utils import timezone

from apps.accounts.models import User
from apps.core.email import send_templated_email
from apps.jobs.registry import job, recurring

from .anchors import anchor_context
from .models import Note


def _editors(project) -> list[User]:
    """Who hears about client notes on a project: its editors, or the admins if it has none."""
    users = list(User.objects.filter(project_memberships__project=project, project_memberships__role="editor",
                                     is_active=True).exclude(role="viewer"))
    return users or list(User.objects.filter(role="admin", is_active=True))


def _editor_emails(project, preference: str = User.NoteEmails.INSTANT) -> list[str]:
    return [u.email for u in _editors(project) if u.note_emails == preference]


def _next_summary(now: datetime) -> datetime:
    local = timezone.localtime(now)
    due = local.replace(hour=settings.DAILY_SUMMARY_HOUR, minute=0, second=0, microsecond=0)
    return due if due > local else due + timedelta(days=1)


@recurring("notes.daily_summary", next_run=_next_summary)
def daily_summary(payload):
    """One email per person who chose the daily summary: client notes from the 24 hours before `due`."""
    until = datetime.fromisoformat(payload["due"])
    since = until - timedelta(days=1)
    notes = list(Note.objects.filter(author_share__isnull=False, deleted_at__isnull=True,
                                     created_at__gte=since, created_at__lt=until)
                 .select_related("document__project__client", "parent__version", "version").order_by("created_at"))
    if not notes:
        return
    per_user: dict[int, dict] = {}
    by_project: dict[int, list[Note]] = {}
    for n in notes:
        by_project.setdefault(n.document.project_id, []).append(n)
    for project_notes in by_project.values():
        project = project_notes[0].document.project
        for user in _editors(project):
            if user.note_emails != User.NoteEmails.DAILY:
                continue
            entry = per_user.setdefault(user.pk, {"user": user, "projects": []})
            entry["projects"].append({
                "name": project.name, "client": project.client.name,
                "notes": [{"author": n.author_name, "body": n.body, "document": n.document.title,
                           "version": n.version.label, "is_reply": n.parent_id is not None,
                           **anchor_context(n.parent or n),
                           "link": f"{settings.SITE_URL}/{n.document.path}?note={(n.parent or n).pk}"}
                          for n in project_notes],
            })
    for entry in per_user.values():
        count = sum(len(p["notes"]) for p in entry["projects"])
        send_templated_email(entry["user"].email,
                             f"{count} client note{'s' if count != 1 else ''} in the last day", "note_summary",
                             {"projects": entry["projects"], "count": count,
                              "settings_link": f"{settings.SITE_URL}/app/account"})


@job("notes.notify")
def notify(payload):
    note = (Note.objects.select_related("document__project__client", "parent__version", "author_share", "version")
            .filter(pk=payload["note_id"], deleted_at__isnull=True).first())
    if note is None:
        return
    thread = note.parent or note
    doc = note.document
    project = doc.project
    ctx = {
        "author": note.author_name, "body": note.body, "document": doc.title, "version": note.version.label,
        "project": project.name, "client": project.client.name,
        "is_reply": note.parent_id is not None, **anchor_context(thread),
    }
    where = f" · {ctx['section']}" if ctx["section"] else ""

    if note.by_client:
        # Client wrote → tell the project's editors.
        to = _editor_emails(project)
        if to:
            send_templated_email(to, f"{note.author_name} {'replied' if ctx['is_reply'] else 'added a note'} on "
                                     f"{doc.title}{where}", "note_team",
                                 {**ctx, "link": f"{settings.SITE_URL}/{doc.path}?note={thread.pk}"})
        return

    # Team replied where the client can see it → tell the client who started the thread.
    share = thread.author_share
    if note.parent_id and note.visibility == Note.Visibility.CLIENT and share and share.is_active:
        next_path = f"/{doc.path}?note={thread.pk}"
        send_templated_email(share.email, f"New reply on {doc.title}{where}", "note_client",
                             {**ctx, "link": f"{share.link}?{urlencode({'next': next_path})}"})

from urllib.parse import urlencode

from django.conf import settings

from apps.accounts.models import User
from apps.clients.models import ProjectMember
from apps.core.email import send_templated_email
from apps.jobs.registry import job

from .models import Note


def _editor_emails(project) -> list[str]:
    emails = list(ProjectMember.objects.filter(project=project, role="editor", user__is_active=True)
                  .exclude(user__role="viewer").values_list("user__email", flat=True))
    if not emails:
        emails = list(User.objects.filter(role="admin", is_active=True).values_list("email", flat=True))
    return emails


@job("notes.notify")
def notify(payload):
    note = (Note.objects.select_related("document__project__client", "parent", "author_share", "version")
            .filter(pk=payload["note_id"], deleted_at__isnull=True).first())
    if note is None:
        return
    thread = note.parent or note
    doc = note.document
    project = doc.project
    ctx = {
        "author": note.author_name, "body": note.body, "document": doc.title, "version": note.version.label,
        "project": project.name, "client": project.client.name, "quote": thread.anchor_quote,
        "is_reply": note.parent_id is not None,
    }

    if note.by_client:
        # Client wrote → tell the project's editors.
        to = _editor_emails(project)
        if to:
            send_templated_email(to, f"{note.author_name} {'replied' if ctx['is_reply'] else 'added a note'} on "
                                     f"{doc.title}", "note_team",
                                 {**ctx, "link": f"{settings.SITE_URL}/{doc.path}?note={thread.pk}"})
        return

    # Team replied where the client can see it → tell the client who started the thread.
    share = thread.author_share
    if note.parent_id and note.visibility == Note.Visibility.CLIENT and share and share.is_active:
        next_path = f"/{doc.path}?note={thread.pk}"
        send_templated_email(share.email, f"New reply on {doc.title}", "note_client",
                             {**ctx, "link": f"{share.link}?{urlencode({'next': next_path})}"})

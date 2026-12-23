from django.db.models import Count, Prefetch

from apps.shares.access import Reader

from .models import Note, NoteRead
from .visibility import visible_replies, visible_threads


def author_fields(reader: Reader) -> dict:
    if reader.is_team:
        u = reader.user
        return {"author_user": u, "author_name": u.get_full_name() or u.email}
    s = reader.share
    return {"author_share": s, "author_name": s.name or s.email}


def is_mine(note: Note, reader: Reader) -> bool:
    if reader.is_team:
        return note.author_user_id == reader.user.pk
    return note.author_share_id == reader.share.pk


def threads_for(reader: Reader, documents) -> list[Note]:
    replies = visible_replies(reader, Note.objects.select_related("version", "author_user", "author_share"))
    qs = (visible_threads(reader, Note.objects.filter(document__in=documents))
          .select_related("version", "resolved_in", "outdated_in", "document", "author_user", "author_share")
          .prefetch_related(Prefetch("replies", queryset=replies)))
    return list(qs)


def read_times(user, thread_ids) -> dict[int, object]:
    return dict(NoteRead.objects.filter(user=user, note_id__in=thread_ids).values_list("note_id", "read_at"))


def is_unread(thread: Note, user, read_at) -> bool:
    for m in [thread, *thread.replies.all()]:
        if m.deleted_at or m.author_user_id == user.pk:
            continue
        if read_at is None or m.created_at > read_at:
            return True
    return False


def message_out(n: Note, reader: Reader, can_moderate: bool) -> dict:
    mine = is_mine(n, reader)
    return {
        "id": n.id,
        "version": n.version.label,
        "author": {"name": n.author_name, "kind": "client" if n.by_client else "team", "is_me": mine},
        "body": "" if n.deleted_at else n.body,
        "deleted": bool(n.deleted_at),
        "visibility": n.visibility,
        "created_at": n.created_at,
        "edited_at": n.edited_at,
        "can_edit": mine and not n.deleted_at,
        "can_delete": (mine or can_moderate) and not n.deleted_at,
    }


def thread_out(t: Note, reader: Reader, can_moderate: bool, read_at=None) -> dict:
    replies = [message_out(r, reader, can_moderate) for r in t.replies.all() if not (r.deleted_at and not reader.is_team)]
    out = message_out(t, reader, can_moderate)
    out.update({
        "document": t.document.slug,
        "anchor": {"block": t.anchor_block, "quote": t.anchor_quote, "prefix": t.anchor_prefix,
                   "suffix": t.anchor_suffix, "kind": t.anchor_kind, "src": t.anchor_src} if t.is_anchored else None,
        "status": t.status,
        "resolved_in": t.resolved_in.label if t.resolved_in else None,
        "outdated_in": t.outdated_in.label if t.outdated_in else None,
        "status_changed_at": t.status_changed_at,
        "last_activity_at": t.last_activity_at,
        "replies": replies,
        "can_change_status": reader.is_team,
    })
    if reader.is_team:
        out["unread"] = is_unread(t, reader.user, read_at)
    return out


def open_counts(reader: Reader, documents) -> dict[int, int]:
    qs = visible_threads(reader, Note.objects.filter(document__in=documents, status=Note.Status.OPEN,
                                                     deleted_at__isnull=True))
    return dict(qs.values("document_id").annotate(n=Count("id")).values_list("document_id", "n"))

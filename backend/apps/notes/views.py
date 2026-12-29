import csv
import io

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.clients.models import Project
from apps.documents.models import parse_version
from apps.jobs.registry import enqueue
from apps.shares.access import can_edit, reader_for

from . import services
from .anchors import anchor_context
from .models import Note, NoteRead
from .serializers import NoteCreateSerializer, NoteUpdateSerializer, ReadSerializer, ReplySerializer
from .visibility import can_see_thread, visible_replies


class ReaderNotesView(APIView):
    """Notes are read and written from the reader, by team members or clients (share link)."""

    permission_classes = [AllowAny]
    throttle_scope = "notes"

    def get_throttles(self):
        return [ScopedRateThrottle()] if self.request.method != "GET" else []

    def setup_reader(self, request, client_slug, project_slug, doc_slug):
        reader = reader_for(request, client_slug, project_slug)
        doc = reader.documents().select_related("latest_version", "project").filter(slug=doc_slug).first()
        if doc is None:
            raise NotFound("Document not found.")
        return reader, doc

    def thread(self, reader, doc, pk) -> Note:
        t = Note.objects.select_related("version", "author_share", "author_user").filter(
            pk=pk, document=doc, parent__isnull=True).first()
        if t is None or not can_see_thread(reader, t):
            raise NotFound("Note not found.")
        return t


def _out(request, reader, threads):
    moderate = can_edit(request, reader)
    reads = services.read_times(reader.user, [t.id for t in threads]) if reader.is_team else {}
    return [services.thread_out(t, reader, moderate, reads.get(t.id)) for t in threads
            if not (t.deleted_at and not any(not r.deleted_at for r in t.replies.all()))]


class NoteListView(ReaderNotesView):
    def get(self, request, client_slug, project_slug, doc_slug):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        threads = services.threads_for(reader, [doc])
        return Response(_out(request, reader, threads))

    def post(self, request, client_slug, project_slug, doc_slug):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        data = NoteCreateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        version = doc.latest_version
        if v.get("version"):
            parsed = parse_version(v["version"])
            version = parsed and doc.versions.filter(major=parsed[0], minor=parsed[1]).first()
            if version is None or (version.id != doc.latest_version_id and not reader.can_view_history):
                raise ValidationError({"version": ["Version not found."]})
        if version is None:
            raise ValidationError({"detail": "Publish the document before adding notes."})
        visibility = v.get("visibility", Note.Visibility.INTERNAL) if reader.is_team else Note.Visibility.CLIENT
        note = Note.objects.create(
            document=doc, version=version, visibility=visibility, body=v["body"],
            anchor_block=v.get("anchor_block", ""), anchor_quote=v.get("anchor_quote", "").strip(),
            anchor_prefix=v.get("anchor_prefix", ""), anchor_suffix=v.get("anchor_suffix", ""),
            anchor_kind=v.get("anchor_kind", Note.AnchorKind.TEXT),
            anchor_src=v.get("anchor_src", "") if v.get("anchor_kind") == Note.AnchorKind.IMAGE else "",
            **services.author_fields(reader),
        )
        if reader.is_team:
            NoteRead.objects.update_or_create(note=note, user=reader.user, defaults={"read_at": note.created_at})
        else:
            enqueue("notes.notify", {"note_id": note.pk}, run_now=True)
        t = services.threads_for(reader, [doc])
        return Response(_out(request, reader, [x for x in t if x.id == note.id])[0], status=status.HTTP_201_CREATED)


class NoteReplyView(ReaderNotesView):
    def post(self, request, client_slug, project_slug, doc_slug, pk):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        thread = self.thread(reader, doc, pk)
        if thread.deleted_at:
            raise ValidationError({"detail": "This note was deleted."})
        data = ReplySerializer(data=request.data)
        data.is_valid(raise_exception=True)
        if not reader.is_team or thread.visibility == Note.Visibility.INTERNAL:
            visibility = thread.visibility
        else:
            visibility = data.validated_data.get("visibility", Note.Visibility.CLIENT)
        with transaction.atomic():
            reply = Note.objects.create(document=doc, version=thread.version, parent=thread, visibility=visibility,
                                        body=data.validated_data["body"], **services.author_fields(reader))
            Note.objects.filter(pk=thread.pk).update(last_activity_at=reply.created_at)
            if reader.is_team:
                NoteRead.objects.update_or_create(note=thread, user=reader.user, defaults={"read_at": reply.created_at})
        if not reader.is_team or (visibility == Note.Visibility.CLIENT and thread.author_share_id):
            enqueue("notes.notify", {"note_id": reply.pk}, run_now=True)
        t = [x for x in services.threads_for(reader, [doc]) if x.id == thread.id]
        return Response(_out(request, reader, t)[0], status=status.HTTP_201_CREATED)


class NoteDetailView(ReaderNotesView):
    def get_note(self, reader, doc, pk) -> Note:
        n = Note.objects.select_related("parent", "version").filter(pk=pk, document=doc).first()
        if n is None:
            raise NotFound("Note not found.")
        thread = n.parent or n
        if not can_see_thread(reader, thread):
            raise NotFound("Note not found.")
        if n.parent_id and not visible_replies(reader, Note.objects.filter(pk=n.pk)).exists():
            raise NotFound("Note not found.")
        return n

    def patch(self, request, client_slug, project_slug, doc_slug, pk):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        note = self.get_note(reader, doc, pk)
        data = NoteUpdateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        if note.deleted_at:
            raise ValidationError({"detail": "This note was deleted."})
        fields = []
        if "body" in v:
            if not services.is_mine(note, reader):
                raise PermissionDenied("Only the author can edit a note.")
            note.body, note.edited_at = v["body"], timezone.now()
            fields += ["body", "edited_at"]
        if "status" in v or "visibility" in v:
            if not reader.is_team or note.parent_id:
                raise PermissionDenied("Only the team can change a thread's status.")
        if "status" in v:
            note.status = v["status"]
            note.resolved_in = None
            note.outdated_in = None
            if v["status"] == Note.Status.RESOLVED:
                label = v.get("resolved_in")
                parsed = parse_version(label) if label else None
                note.resolved_in = (doc.versions.filter(major=parsed[0], minor=parsed[1]).first()
                                    if parsed else doc.latest_version)
            note.status_changed_by, note.status_changed_at = reader.user, timezone.now()
            fields += ["status", "resolved_in", "outdated_in", "status_changed_by", "status_changed_at"]
        if "visibility" in v:
            # Replies keep their own visibility: team-only replies stay team-only.
            note.visibility = v["visibility"]
            fields.append("visibility")
        if fields:
            note.save(update_fields=fields)
        thread = note.parent or note
        t = [x for x in services.threads_for(reader, [doc]) if x.id == thread.id]
        return Response(_out(request, reader, t)[0] if t else {})

    def delete(self, request, client_slug, project_slug, doc_slug, pk):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        note = self.get_note(reader, doc, pk)
        if not (services.is_mine(note, reader) or can_edit(request, reader)):
            raise PermissionDenied("You can only delete your own notes.")
        note.deleted_at = timezone.now()
        note.save(update_fields=["deleted_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


def _cell(value) -> str:
    """A CSV cell that spreadsheets won't run as a formula (=, +, -, @ at the start)."""
    text = "" if value is None else str(value)
    return f"'{text}" if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


_KIND = {Note.AnchorKind.TEXT: "Text", Note.AnchorKind.BLOCK: "Section", Note.AnchorKind.IMAGE: "Image"}


class NoteExportView(ReaderNotesView):
    """Team: every note on a document as a CSV file, one row per thread, replies in one column."""

    def get(self, request, client_slug, project_slug, doc_slug):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        if not reader.is_team:
            raise PermissionDenied("Only the team can export notes.")
        threads = [t for t in services.threads_for(reader, [doc])
                   if not (t.deleted_at and all(r.deleted_at for r in t.replies.all()))]
        threads.sort(key=lambda t: t.created_at)
        titles: dict[int, dict[str, str]] = {}
        when = lambda d: timezone.localtime(d).strftime("%Y-%m-%d %H:%M")  # noqa: E731
        buf = io.StringIO()
        out = csv.writer(buf)
        out.writerow(["Note", "Status", "Who can see", "Version", "Section", "On", "Quote or image", "Author",
                      "From", "Written", "Note text", "Replies", "Last activity", "Resolved in", "Link"])
        for t in threads:
            where = anchor_context(t, titles)
            replies = "\n\n".join(f"{r.author_name} ({when(r.created_at)}): {r.body}"
                                   for r in t.replies.all() if not r.deleted_at)
            out.writerow([_cell(x) for x in [
                t.id, t.get_status_display(), t.get_visibility_display(), t.version.label, where["section"],
                _KIND.get(t.anchor_kind, "") if t.is_anchored else "General",
                t.anchor_src if t.anchor_kind == Note.AnchorKind.IMAGE and not t.anchor_quote else t.anchor_quote,
                t.author_name, "Client" if t.by_client else "Team", when(t.created_at),
                "(deleted)" if t.deleted_at else t.body, replies, when(t.last_activity_at),
                t.resolved_in.label if t.resolved_in else "", f"{settings.SITE_URL}/{doc.path}?note={t.pk}",
            ]])
        resp = HttpResponse("\ufeff" + buf.getvalue(), content_type="text/csv; charset=utf-8")  # BOM: Excel reads UTF-8
        stamp = timezone.localdate().isoformat()
        resp["Content-Disposition"] = f'attachment; filename="{doc.slug}-notes-{stamp}.csv"'
        resp["Cache-Control"] = "no-store"
        return resp


class NoteReadView(ReaderNotesView):
    """Team: mark threads as read."""

    def get_throttles(self):
        return []

    def post(self, request, client_slug, project_slug, doc_slug):
        reader, doc = self.setup_reader(request, client_slug, project_slug, doc_slug)
        if not reader.is_team:
            return Response(status=status.HTTP_204_NO_CONTENT)
        data = ReadSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        now = timezone.now()
        for pk in Note.objects.filter(document=doc, parent__isnull=True, pk__in=data.validated_data["ids"]) \
                .values_list("pk", flat=True):
            NoteRead.objects.update_or_create(note_id=pk, user=reader.user, defaults={"read_at": now})
        return Response(status=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------ team inbox

class InboxView(APIView):
    """Threads across my projects, newest activity first."""

    def get(self, request):
        user = request.user
        projects = Project.objects.visible_to(user)
        qs = (Note.objects.filter(parent__isnull=True, document__project__in=projects,
                                  document__deleted_at__isnull=True)
              .select_related("version", "resolved_in", "author_share", "author_user",
                              "document__project__client")
              .prefetch_related("replies")
              .order_by("-last_activity_at"))
        p = request.query_params
        st = p.get("status", "open")
        if st != "all":
            qs = qs.filter(status=st)
        if p.get("client"):
            qs = qs.filter(document__project__client__slug=p["client"])
        if p.get("project"):
            qs = qs.filter(document__project__slug=p["project"])
        if p.get("from") == "client":
            qs = qs.filter(Q(author_share__isnull=False) | Q(replies__author_share__isnull=False)).distinct()
        threads = list(qs[:300])
        reads = services.read_times(user, [t.id for t in threads])
        titles: dict[int, dict[str, str]] = {}  # parsed headings, shared by threads on the same version
        out = []
        for t in threads:
            if t.deleted_at and all(r.deleted_at for r in t.replies.all()):
                continue
            where = anchor_context(t, titles)
            unread = services.is_unread(t, user, reads.get(t.id))
            if p.get("unread") and not unread:
                continue
            msgs = [m for m in [t, *t.replies.all()] if not m.deleted_at]
            last = msgs[-1] if msgs else t
            proj = t.document.project
            out.append({
                "id": t.id, "status": t.status, "visibility": t.visibility, "unread": unread,
                "body": "" if t.deleted_at else t.body[:300],
                "quote": t.anchor_quote or ("Image" if t.anchor_kind == Note.AnchorKind.IMAGE else ""),
                "anchor_kind": t.anchor_kind if t.is_anchored else None,
                "section": where["section"], "image": where["image_src"],
                "author": {"name": t.author_name, "kind": "client" if t.by_client else "team"},
                "last": {"name": last.author_name, "kind": "client" if last.by_client else "team",
                         "body": last.body[:200], "at": last.created_at},
                "waiting_on_team": last.by_client and t.status == Note.Status.OPEN,
                "reply_count": sum(1 for r in t.replies.all() if not r.deleted_at),
                "version": t.version.label,
                "document": {"title": t.document.title, "slug": t.document.slug, "path": t.document.path},
                "project": {"name": proj.name, "slug": proj.slug},
                "client": {"name": proj.client.name, "slug": proj.client.slug},
                "last_activity_at": t.last_activity_at,
            })
        return Response(out)


class InboxCountView(APIView):
    def get(self, request):
        user = request.user
        threads = (Note.objects.filter(parent__isnull=True, status=Note.Status.OPEN, deleted_at__isnull=True,
                                       document__project__in=Project.objects.visible_to(user),
                                       document__deleted_at__isnull=True)
                   .prefetch_related("replies")[:500])
        threads = list(threads)
        reads = services.read_times(user, [t.id for t in threads])
        return Response({"unread": sum(1 for t in threads if services.is_unread(t, user, reads.get(t.id)))})

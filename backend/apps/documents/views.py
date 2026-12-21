import re

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotAuthenticated, NotFound, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.clients import access
from apps.clients import serializers as cs
from apps.clients.models import Project, Section
from apps.clients.views import get_client, get_project, require_admin, require_project_edit
from apps.jobs.registry import enqueue
from apps.notes.rematch import resolve_in
from apps.notes.services import open_counts
from apps.shares.models import clients_for
from apps.shares.access import can_edit, reader_for

from . import images, search
from . import serializers as s
from . import services
from .models import Document, DocumentVersion, Image, parse_version

MAX_UPLOAD_BYTES = 1024 * 1024
AUTO_SLUG_RE = re.compile(r"^untitled(-\d+)?$")


def _docs(project):
    return (Document.objects.alive().filter(project=project)
            .select_related("latest_version", "owner", "draft_updated_by", "draft_restored_from"))


def get_document(project, doc_slug) -> Document:
    doc = _docs(project).filter(slug=doc_slug).first()
    if doc is None:
        raise NotFound("Document not found.")
    return doc


def get_version(doc, label) -> DocumentVersion:
    parsed = parse_version(label)
    v = parsed and doc.versions.select_related("published_by", "restored_from").filter(
        major=parsed[0], minor=parsed[1]).first()
    if not v:
        raise NotFound("Version not found.")
    return v


def _section(project, section_id):
    return None if section_id is None else Section.objects.get(project=project, pk=section_id)


# ------------------------------------------------------------ list / create / upload

class DocumentListView(APIView):
    def get(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        return Response(s.DocumentListSerializer(_docs(project), many=True).data)

    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        data = s.DocumentWriteSerializer(data=request.data, context={"project": project})
        data.is_valid(raise_exception=True)
        v = data.validated_data
        title = v.get("title") or services.title_from_markdown(v.get("draft_content", "")) or "Untitled"
        doc = _create(project, request.user, title, v.get("slug"), v.get("section_id"), v.get("draft_content", ""))
        return Response(s.DocumentDetailSerializer(doc).data, status=status.HTTP_201_CREATED)


def _create(project, user, title, slug, section_id, content) -> Document:
    section = _section(project, section_id)
    with transaction.atomic():
        doc = Document.objects.create(
            project=project, section=section, owner=user, draft_updated_by=user,
            title=title, slug=slug or services.doc_slug(project, title),
            order=services.next_order(project, section), draft_content=content,
        )
        access.clear_redirect(doc.path)
    return doc


class QuickCreateView(APIView):
    """New document in one step, creating its client and project on the way if asked (admins only for those)."""

    def post(self, request):
        data = s.QuickCreateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        with transaction.atomic():
            if v.get("new_client_name", "").strip():
                require_admin(request)
                cdata = cs.ClientSerializer(data={"name": v["new_client_name"].strip()}, context={"request": request})
                cdata.is_valid(raise_exception=True)
                client = cdata.save(created_by=request.user)
                access.clear_redirect(client.slug)
            else:
                client = get_client(request, v["client_slug"])
            if v.get("new_project_name", "").strip():
                require_admin(request)
                pdata = cs.ProjectSerializer(data={"name": v["new_project_name"].strip()},
                                             context={"request": request, "client": client})
                pdata.is_valid(raise_exception=True)
                pdata.validated_data.pop("default_sections", None)
                project = pdata.save(client=client, created_by=request.user)
                access.clear_redirect(project.path)
            else:
                project = get_project(request, client.slug, v["project_slug"])
                require_project_edit(request, project)
            content = v.get("draft_content", "")
            title = (v.get("title") or "").strip() or services.title_from_markdown(content) or "Untitled"
            doc = _create(project, request.user, title, None, None, content)
            version = services.publish(doc, request.user) if v.get("publish") else None
        return Response({
            "client_slug": client.slug, "project_slug": project.slug, "slug": doc.slug, "path": doc.path,
            "published": version.label if version else None,
        }, status=status.HTTP_201_CREATED)


class DocumentUploadView(APIView):
    parser_classes = [MultiPartParser]

    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        f = request.FILES.get("file")
        if f is None:
            raise ValidationError({"file": ["Choose a .md file."]})
        if not f.name.lower().endswith((".md", ".markdown")):
            raise ValidationError({"file": ["Only .md and .markdown files can be uploaded."]})
        if f.size > MAX_UPLOAD_BYTES:
            raise ValidationError({"file": ["The file is larger than 1 MB."]})
        try:
            text = f.read().decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValidationError({"file": ["The file isn't UTF-8 text."]})
        text = text.replace("\r\n", "\n")
        section_id = request.data.get("section_id") or None
        if section_id is not None:
            if not project.sections.filter(pk=section_id).exists():
                raise ValidationError({"section_id": ["Section not found in this project."]})
            section_id = int(section_id)
        title = (request.data.get("title") or "").strip()[:200] or services.title_from_markdown(text, f.name)
        doc = _create(project, request.user, title, None, section_id, text)
        return Response(s.DocumentDetailSerializer(doc).data, status=status.HTTP_201_CREATED)


class DocumentReorderView(APIView):
    """Order the documents of one section (or the project root)."""

    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        section_id = request.data.get("section_id")
        ids = request.data.get("ids")
        current = list(Document.objects.alive().filter(project=project, section_id=section_id)
                       .values_list("id", flat=True))
        if not isinstance(ids, list) or sorted(ids) != sorted(current):
            raise ValidationError({"ids": ["Send every document id of this section exactly once."]})
        with transaction.atomic():
            for order, pk in enumerate(ids):
                Document.objects.filter(pk=pk, project=project).update(order=order)
        return Response(s.DocumentListSerializer(_docs(project), many=True).data)


# ------------------------------------------------------------ one document

class DocumentDetailView(APIView):
    def get(self, request, client_slug, project_slug, doc_slug):
        project = get_project(request, client_slug, project_slug)
        doc = get_document(project, doc_slug)
        data = s.DocumentDetailSerializer(doc).data
        data["can_edit"] = access.can_edit_project(request.user, project)
        return Response(data)

    def patch(self, request, client_slug, project_slug, doc_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        doc = get_document(project, doc_slug)
        data = s.DocumentWriteSerializer(data=request.data, partial=True, context={"project": project, "document": doc})
        data.is_valid(raise_exception=True)
        v = data.validated_data

        with transaction.atomic():
            doc = Document.objects.select_for_update().get(pk=doc.pk)
            expected = v.get("expected_revision")
            if expected is not None and expected != doc.draft_revision:
                return Response({"detail": "This document was changed somewhere else (another tab or person). "
                                           "Reload to get the latest draft.", "draft_revision": doc.draft_revision},
                                status=status.HTTP_409_CONFLICT)
            old_path = doc.path
            draft_changed = False
            if "title" in v and v["title"] != doc.title:
                doc.title, draft_changed = v["title"], True
            if "draft_content" in v and v["draft_content"] != doc.draft_content:
                doc.draft_content, draft_changed = v["draft_content"], True
            if v.get("slug") and v["slug"] != doc.slug:
                doc.slug = v["slug"]
            elif ("title" in v and not doc.latest_version_id and AUTO_SLUG_RE.match(doc.slug)
                  and v["title"].lower() != "untitled"):
                # A new doc keeps following its title until it is first published.
                doc.slug = services.doc_slug(project, doc.title, exclude_pk=doc.pk)
            if "is_public" in v:
                doc.is_public = v["is_public"]
            if "section_id" in v and v["section_id"] != doc.section_id:
                doc.section = _section(project, v["section_id"])
                doc.order = services.next_order(project, doc.section)
            if draft_changed:
                doc.draft_revision += 1
                doc.draft_updated_at = timezone.now()
                doc.draft_updated_by = request.user
            doc.save()
            if doc.path != old_path:
                if doc.latest_version_id:  # only published docs have links worth keeping
                    services.record_doc_redirect(old_path, doc)
                access.clear_redirect(doc.path)
        doc = get_document(project, doc.slug)
        out = s.DocumentDetailSerializer(doc).data
        out["can_edit"] = True
        return Response(out)

    def delete(self, request, client_slug, project_slug, doc_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        doc = get_document(project, doc_slug)
        doc.deleted_at = timezone.now()
        # free the address: a deleted doc keeps a unique "-deleted-<id>" slug
        doc.slug = f"{doc.slug[:60]}-deleted-{doc.pk}"
        doc.save(update_fields=["deleted_at", "slug"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class PublishView(APIView):
    def post(self, request, client_slug, project_slug, doc_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        doc = get_document(project, doc_slug)
        data = s.PublishSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        with transaction.atomic():
            version = services.publish(doc, request.user, bump=v["bump"], change_note=v["change_note"])
            resolved = resolve_in(doc, version, v["resolve_note_ids"], request.user)
            recipients = clients_for(doc) if v["notify_clients"] else []
            if recipients:
                enqueue("shares.version_published", {"version_id": version.pk, "share_ids": [x.pk for x in recipients]},
                        run_now=True)
        out = s.VersionListSerializer(version).data
        moved, outdated = (set(version.rematch[k]) - set(resolved) for k in ("moved", "outdated"))
        out["notes"] = {"moved": len(moved), "outdated": len(outdated), "resolved": len(resolved)}
        out["notified"] = [x.email for x in recipients]
        return Response(out, status=status.HTTP_201_CREATED)


class PublishInfoView(APIView):
    """What the publish dialog needs: who would be emailed."""

    def get(self, request, client_slug, project_slug, doc_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        doc = get_document(project, doc_slug)
        return Response({"clients": [{"email": x.email, "name": x.name} for x in clients_for(doc)]})


class VersionListView(APIView):
    def get(self, request, client_slug, project_slug, doc_slug):
        project = get_project(request, client_slug, project_slug)
        doc = get_document(project, doc_slug)
        qs = doc.versions.select_related("published_by", "restored_from")
        return Response(s.VersionListSerializer(qs, many=True).data)


class VersionDetailView(APIView):
    def get(self, request, client_slug, project_slug, doc_slug, label):
        project = get_project(request, client_slug, project_slug)
        doc = get_document(project, doc_slug)
        return Response(s.VersionDetailSerializer(get_version(doc, label)).data)


class RestoreView(APIView):
    def post(self, request, client_slug, project_slug, doc_slug, label):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        doc = get_document(project, doc_slug)
        version = get_version(doc, label)
        with transaction.atomic():
            doc = Document.objects.select_for_update().get(pk=doc.pk)
            services.restore_to_draft(doc, version, request.user)
        out = s.DocumentDetailSerializer(get_document(project, doc.slug)).data
        out["can_edit"] = True
        return Response(out)


# ------------------------------------------------------------ reader (team session or client share link)

class ReaderView(APIView):
    permission_classes = [AllowAny]  # access is decided by shares.access.reader_for

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"
        return response


def _viewer(reader):
    if reader.is_team:
        return {"kind": "team"}
    if reader.is_public:
        return {"kind": "public"}
    return {"kind": "client", "email": reader.share.email, "share_id": reader.share.pk,
            "expires_at": reader.share.expires_at, "can_view_history": reader.share.can_view_history}


class ReaderTreeView(ReaderView):
    """Sidebar: sections → documents → versions. Team sees drafts (flagged); clients only what's shared."""

    def get(self, request, client_slug, project_slug):
        reader = reader_for(request, client_slug, project_slug, allow_public=True)
        project = reader.project
        docs = list(reader.documents().exclude(status=Document.Status.ARCHIVED)
                    .select_related("latest_version", "section"))
        versions: dict[int, list] = {}
        for v in (DocumentVersion.objects.filter(document__in=docs)
                  .values("document_id", "major", "minor", "created_at").order_by("-seq")):
            versions.setdefault(v["document_id"], []).append(
                {"label": f"v{v['major']}.{v['minor']}", "created_at": v["created_at"]})

        counts = {} if reader.is_public else open_counts(reader, docs)

        def doc_node(d):
            vs = versions.get(d.id, [])
            return {"title": d.title, "slug": d.slug, "status": d.status,
                    "latest_version": d.latest_version.label if d.latest_version else None,
                    "has_unpublished_changes": d.has_unpublished_changes if reader.is_team else False,
                    "open_notes": counts.get(d.id, 0),
                    "versions": vs if reader.can_view_history else vs[:1]}

        sections = [{"id": sec.id, "name": sec.name, "slug": sec.slug,
                     "documents": [doc_node(d) for d in docs if d.section_id == sec.id]}
                    for sec in project.sections.all()]
        if not reader.is_team:
            sections = [x for x in sections if x["documents"]]
        return Response({
            "client": {"name": project.client.name, "slug": project.client.slug},
            "project": {"name": project.name, "slug": project.slug, "description": project.description},
            "can_edit": can_edit(request, reader),
            "viewer": _viewer(reader),
            "sections": sections,
            "documents": [doc_node(d) for d in docs if d.section_id is None],
        })


class ReaderDocumentView(ReaderView):
    def get(self, request, client_slug, project_slug, doc_slug):
        reader = reader_for(request, client_slug, project_slug, allow_public=True)
        doc = reader.documents().select_related("latest_version", "section").filter(slug=doc_slug).first()
        if doc is None:
            raise NotFound("Document not found.")
        label = request.query_params.get("v")
        version = get_version(doc, label) if label else doc.latest_version
        if version is None:
            raise NotFound("This document hasn't been published yet.")
        if version.id != doc.latest_version_id and not reader.can_view_history:
            raise NotFound("Version not found.")
        data = s.VersionDetailSerializer(version).data
        data.update({
            "document": {"title": doc.title, "slug": doc.slug, "path": doc.path,
                         "latest_version": doc.latest_version.label if doc.latest_version else None,
                         "section": doc.section.name if doc.section else None},
            "is_latest": doc.latest_version_id == version.id,
            "can_edit": can_edit(request, reader),
            "viewer": _viewer(reader),
        })
        if reader.is_public:
            data["published_by"] = None  # don't show team names or emails to anonymous visitors
        return Response(data)


class ReaderSearchView(ReaderView):
    """Search inside one project, limited to what this reader can see."""

    throttle_scope = "search"

    def get(self, request, client_slug, project_slug):
        reader = reader_for(request, client_slug, project_slug, allow_public=True)
        results = search.search(reader.documents(), request.query_params.get("q", ""), include_drafts=reader.is_team)
        return Response({"results": results})


class SearchView(APIView):
    """Team: search every project you can see."""

    throttle_scope = "search"

    def get(self, request):
        docs = Document.objects.alive().filter(project__in=Project.objects.visible_to(request.user))
        return Response({"results": search.search(docs, request.query_params.get("q", ""), include_drafts=True)})


class ResolvePathView(ReaderView):
    """Old (renamed) path → current path, so shared and bookmarked links keep working."""

    def get(self, request):
        path = (request.query_params.get("path") or "").strip("/")
        target = services.resolve_old_path(path) if path else None
        if target is None:
            raise NotFound("No redirect for this path.")
        parts = target.split("/")
        if len(parts) < 2:
            raise NotFound("No redirect for this path.")
        try:
            reader_for(request, parts[0], parts[1], allow_public=True)  # only reveal paths the reader can open
        except (NotFound, NotAuthenticated):
            raise NotFound("No redirect for this path.")
        return Response({"path": target})


class ImageUploadView(APIView):
    """Paste/drop/image-slot uploads → Cloudinary. Returns the URL to put in the Markdown."""

    parser_classes = [MultiPartParser]
    throttle_scope = "image_upload"

    throttle_classes = [ScopedRateThrottle]

    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        f = request.FILES.get("file")
        kind = images.validate(f)
        doc = None
        if request.data.get("document"):
            doc = Document.objects.alive().filter(project=project, slug=request.data["document"]).first()
        folder = f"{settings.CLOUDINARY_FOLDER}/{project.client.slug}/{project.slug}"
        r = images.upload(f, folder)
        img = Image.objects.create(
            project=project, document=doc, uploaded_by=request.user, public_id=r["public_id"],
            url=images.optimized_url(r["secure_url"]), original_name=(f.name or "")[:255], content_type=kind,
            width=r.get("width"), height=r.get("height"), bytes=r.get("bytes") or f.size,
        )
        return Response({"url": img.url, "width": img.width, "height": img.height}, status=status.HTTP_201_CREATED)

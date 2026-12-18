from django.db import transaction
from django.db.models import Count, Max, Q
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminRole
from apps.core.slugs import unique_slug
from apps.documents.models import Document

from . import access
from . import serializers as s
from .models import Client, ClientContact, Project, ProjectMember, Section

DEFAULT_SECTIONS = ["Requirements", "Design", "Meeting notes"]

STARTER_REQUIREMENTS = """# Requirements

## Background
Why this project exists and what problem it solves.

## Goals
- 
- 

## Out of scope
- 

## Users and roles
| Role | What they need to do |
|---|---|
|  |  |

## Features
### 1. Feature name
**What:** 

**Acceptance criteria**
- [ ] 
- [ ] 

## Open questions
- 
"""


# ------------------------------------------------------------ lookups (404 when not visible)

def get_client(request, client_slug) -> Client:
    client = Client.objects.visible_to(request.user).filter(slug=client_slug).first()
    if client is None:
        raise NotFound("Client not found.")
    return client


def get_project(request, client_slug, project_slug) -> Project:
    project = (Project.objects.visible_to(request.user).select_related("client")
               .filter(client__slug=client_slug, slug=project_slug).first())
    if project is None:
        raise NotFound("Project not found.")
    return project


def require_admin(request):
    if not request.user.is_admin:
        raise PermissionDenied("Only admins can do this.")


def require_project_edit(request, project):
    if not access.can_edit_project(request.user, project):
        raise PermissionDenied("You can view this project but not change it.")


def _section_name_slug(project, name, exclude_pk=None):
    qs = Section.objects.filter(project=project).exclude(pk=exclude_pk)
    return unique_slug(name, lambda x: qs.filter(slug=x).exists(), fallback="section")


# ------------------------------------------------------------ clients

class ClientListView(APIView):
    def get(self, request):
        projects = Project.objects.visible_to(request.user)
        qs = (Client.objects.visible_to(request.user)
              .annotate(project_count=Count("projects", filter=Q(projects__in=projects), distinct=True)))
        if request.query_params.get("archived") != "1":
            qs = qs.filter(archived_at__isnull=True)
        return Response(s.ClientSerializer(qs, many=True, context={"request": request}).data)

    def post(self, request):
        require_admin(request)
        data = s.ClientSerializer(data=request.data, context={"request": request})
        data.is_valid(raise_exception=True)
        client = data.save(created_by=request.user)
        access.clear_redirect(client.slug)
        return Response(s.ClientSerializer(client, context={"request": request}).data, status=status.HTTP_201_CREATED)


class ClientDetailView(APIView):
    def get(self, request, client_slug):
        client = get_client(request, client_slug)
        return Response(s.ClientSerializer(client, context={"request": request}).data)

    def patch(self, request, client_slug):
        require_admin(request)
        client = get_client(request, client_slug)
        old_slug = client.slug
        data = s.ClientSerializer(client, data=request.data, partial=True, context={"request": request})
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            client = data.save()
            if client.slug != old_slug:
                # keep shared links working: /old and /old/<project>
                access.record_redirect(old_slug, client)
                for project in client.projects.all():
                    access.record_redirect(f"{old_slug}/{project.slug}", project)
                    access.clear_redirect(project.path)
                access.clear_redirect(client.slug)
        return Response(s.ClientSerializer(client, context={"request": request}).data)


# ------------------------------------------------------------ contacts

class ContactListView(APIView):
    def get(self, request, client_slug):
        client = get_client(request, client_slug)
        return Response(s.ContactSerializer(client.contacts.all(), many=True).data)

    def post(self, request, client_slug):
        client = get_client(request, client_slug)
        if not access.can_manage_contacts(request.user, client):
            raise PermissionDenied("Only admins and project editors can add contacts.")
        data = s.ContactSerializer(data=request.data, context={"client": client})
        data.is_valid(raise_exception=True)
        contact = data.save(client=client)
        return Response(s.ContactSerializer(contact).data, status=status.HTTP_201_CREATED)


class ContactDetailView(APIView):
    def _get(self, request, client_slug, pk):
        client = get_client(request, client_slug)
        if not access.can_manage_contacts(request.user, client):
            raise PermissionDenied("Only admins and project editors can change contacts.")
        return client, get_object_or_404(ClientContact, client=client, pk=pk)

    def patch(self, request, client_slug, pk):
        client, contact = self._get(request, client_slug, pk)
        data = s.ContactSerializer(contact, data=request.data, partial=True, context={"client": client})
        data.is_valid(raise_exception=True)
        return Response(s.ContactSerializer(data.save()).data)

    def delete(self, request, client_slug, pk):
        _, contact = self._get(request, client_slug, pk)
        contact.delete()  # step 7: block if the contact has active shares
        return Response(status=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------ projects

class MyProjectsView(APIView):
    """Dashboard: every project I can see, across clients."""

    def get(self, request):
        qs = (Project.objects.visible_to(request.user).select_related("client")
              .filter(client__archived_at__isnull=True))
        if request.query_params.get("archived") != "1":
            qs = qs.filter(status=Project.Status.ACTIVE)
        return Response(s.ProjectSerializer(qs.order_by("client__name", "name"), many=True,
                                            context={"request": request}).data)


class ProjectListView(APIView):
    def get(self, request, client_slug):
        client = get_client(request, client_slug)
        qs = Project.objects.visible_to(request.user).filter(client=client).select_related("client")
        if request.query_params.get("archived") != "1":
            qs = qs.filter(status=Project.Status.ACTIVE)
        return Response(s.ProjectSerializer(qs.order_by("name"), many=True, context={"request": request}).data)

    def post(self, request, client_slug):
        require_admin(request)
        client = get_client(request, client_slug)
        data = s.ProjectSerializer(data=request.data, context={"request": request, "client": client})
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            add_defaults = data.validated_data.pop("default_sections", False)
            project = data.save(client=client, created_by=request.user)
            if add_defaults:
                Section.objects.bulk_create([
                    Section(project=project, name=name, slug=_section_name_slug(project, name), order=i)
                    for i, name in enumerate(DEFAULT_SECTIONS)
                ])
                # A starter draft in Requirements, so the first document isn't a blank page.
                Document.objects.create(project=project, section=project.sections.get(name=DEFAULT_SECTIONS[0]),
                                        owner=request.user, title="Requirements", slug="requirements",
                                        draft_content=STARTER_REQUIREMENTS, draft_updated_by=request.user)
            access.clear_redirect(project.path)
        return Response(s.ProjectSerializer(project, context={"request": request}).data, status=status.HTTP_201_CREATED)


class ProjectDetailView(APIView):
    def get(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        return Response(s.ProjectSerializer(project, context={"request": request}).data)

    def patch(self, request, client_slug, project_slug):
        require_admin(request)
        project = get_project(request, client_slug, project_slug)
        old_path = project.path
        data = s.ProjectSerializer(project, data=request.data, partial=True, context={"request": request})
        data.is_valid(raise_exception=True)
        data.validated_data.pop("default_sections", None)
        with transaction.atomic():
            project = data.save()
            if project.path != old_path:
                access.record_redirect(old_path, project)
                access.clear_redirect(project.path)
        return Response(s.ProjectSerializer(project, context={"request": request}).data)


# ------------------------------------------------------------ sections

class SectionListView(APIView):
    def get(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        return Response(s.SectionSerializer(project.sections.all(), many=True).data)

    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        data = s.SectionSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        name = data.validated_data["name"]
        current_max = project.sections.aggregate(m=Max("order"))["m"]
        next_order = 0 if current_max is None else current_max + 1
        section = Section.objects.create(project=project, name=name, order=next_order,
                                         slug=_section_name_slug(project, name))
        return Response(s.SectionSerializer(section).data, status=status.HTTP_201_CREATED)


class SectionDetailView(APIView):
    def _get(self, request, client_slug, project_slug, pk):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        return project, get_object_or_404(Section, project=project, pk=pk)

    def patch(self, request, client_slug, project_slug, pk):
        project, section = self._get(request, client_slug, project_slug, pk)
        data = s.SectionSerializer(section, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        if "name" in data.validated_data and data.validated_data["name"] != section.name:
            # section slugs aren't part of reader URLs, so they simply follow the name
            section.slug = _section_name_slug(project, data.validated_data["name"], exclude_pk=section.pk)
        section = data.save(slug=section.slug)
        return Response(s.SectionSerializer(section).data)

    def delete(self, request, client_slug, project_slug, pk):
        _, section = self._get(request, client_slug, project_slug, pk)
        section.delete()  # step 4: documents in it move to the project root
        return Response(status=status.HTTP_204_NO_CONTENT)


class SectionReorderView(APIView):
    def post(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        require_project_edit(request, project)
        ids = request.data.get("ids")
        current = list(project.sections.values_list("id", flat=True))
        if not isinstance(ids, list) or sorted(ids) != sorted(current):
            raise ValidationError({"ids": ["Send every section id of this project exactly once."]})
        with transaction.atomic():
            for order, pk in enumerate(ids):
                Section.objects.filter(pk=pk, project=project).update(order=order)
        return Response(s.SectionSerializer(project.sections.all(), many=True).data)


# ------------------------------------------------------------ members (admin)

class MemberListView(APIView):
    def get(self, request, client_slug, project_slug):
        project = get_project(request, client_slug, project_slug)
        qs = project.members.select_related("user")
        return Response(s.MemberSerializer(qs, many=True).data)

    def post(self, request, client_slug, project_slug):
        require_admin(request)
        project = get_project(request, client_slug, project_slug)
        data = s.MemberSerializer(data=request.data, context={"project": project})
        data.is_valid(raise_exception=True)
        member = data.save(project=project, added_by=request.user)
        return Response(s.MemberSerializer(member).data, status=status.HTTP_201_CREATED)


class MemberDetailView(APIView):
    permission_classes = [IsAdminRole]

    def _get(self, request, client_slug, project_slug, pk):
        project = get_project(request, client_slug, project_slug)
        return project, get_object_or_404(ProjectMember.objects.select_related("user"), project=project, pk=pk)

    def patch(self, request, client_slug, project_slug, pk):
        project, member = self._get(request, client_slug, project_slug, pk)
        data = s.MemberSerializer(member, data={"role": request.data.get("role")}, partial=True,
                                  context={"project": project})
        data.is_valid(raise_exception=True)
        return Response(s.MemberSerializer(data.save()).data)

    def delete(self, request, client_slug, project_slug, pk):
        _, member = self._get(request, client_slug, project_slug, pk)
        member.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

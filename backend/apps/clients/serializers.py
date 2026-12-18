from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from rest_framework import serializers

from apps.accounts.models import User
from apps.core.slugs import RESERVED_CLIENT_SLUGS, unique_slug, validate_client_slug, validate_slug

from . import access
from .models import Client, ClientContact, Project, ProjectMember, Section


def _run(validator, value):
    try:
        validator(value)
    except DjangoValidationError as e:
        raise serializers.ValidationError(list(e.messages))


# ------------------------------------------------------------ clients

class ClientSerializer(serializers.ModelSerializer):
    slug = serializers.CharField(max_length=80, required=False, allow_blank=True)
    archived = serializers.BooleanField(required=False)
    project_count = serializers.IntegerField(read_only=True, default=0)
    can_manage_contacts = serializers.SerializerMethodField()

    class Meta:
        model = Client
        fields = ["id", "name", "slug", "logo_url", "notes", "archived", "project_count",
                  "can_manage_contacts", "created_at"]
        read_only_fields = ["created_at"]

    def get_can_manage_contacts(self, obj):
        return access.can_manage_contacts(self.context["request"].user, obj)

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data["archived"] = obj.archived_at is not None
        return data

    def validate_slug(self, value):
        value = (value or "").strip().lower()
        if not value:
            return value  # generated in validate()
        _run(validate_client_slug, value)
        others = Client.objects.exclude(pk=getattr(self.instance, "pk", None))
        if others.filter(slug=value).exists():
            raise serializers.ValidationError("Another client already uses this address.")
        if access.path_taken_by_other(value, self.instance):
            raise serializers.ValidationError("This address was used before and still redirects to another client.")
        return value

    def validate(self, attrs):
        if not attrs.get("slug") and self.instance is None:
            attrs["slug"] = unique_slug(
                attrs.get("name", ""),
                lambda s: s in RESERVED_CLIENT_SLUGS or Client.objects.filter(slug=s).exists()
                or access.path_taken_by_other(s, None),
                fallback="client",
            )
        elif "slug" in attrs and not attrs["slug"]:
            attrs.pop("slug")  # blank on update = keep current
        if "archived" in attrs:
            archived = attrs.pop("archived")
            attrs["archived_at"] = (self.instance and self.instance.archived_at or timezone.now()) if archived else None
        return attrs


class ContactSerializer(serializers.ModelSerializer):
    class Meta:
        model = ClientContact
        fields = ["id", "name", "email", "title", "notes", "created_at"]
        read_only_fields = ["created_at"]

    def validate_email(self, value):
        value = value.strip().lower()
        client = self.context["client"]
        qs = ClientContact.objects.filter(client=client, email__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("This client already has a contact with this email.")
        return value


# ------------------------------------------------------------ projects

class ProjectSerializer(serializers.ModelSerializer):
    slug = serializers.CharField(max_length=80, required=False, allow_blank=True)
    client_slug = serializers.CharField(source="client.slug", read_only=True)
    client_name = serializers.CharField(source="client.name", read_only=True)
    my_role = serializers.SerializerMethodField()
    default_sections = serializers.BooleanField(write_only=True, required=False, default=False)

    class Meta:
        model = Project
        fields = ["id", "name", "slug", "description", "status", "client_slug", "client_name",
                  "my_role", "default_sections", "created_at", "updated_at"]
        read_only_fields = ["created_at", "updated_at"]

    def get_my_role(self, obj):
        return access.project_role(self.context["request"].user, obj)

    def _client(self):
        return self.instance.client if self.instance else self.context["client"]

    def validate_slug(self, value):
        value = (value or "").strip().lower()
        if not value:
            return value
        _run(validate_slug, value)
        client = self._client()
        others = Project.objects.filter(client=client).exclude(pk=getattr(self.instance, "pk", None))
        if others.filter(slug=value).exists():
            raise serializers.ValidationError("Another project of this client already uses this address.")
        if access.path_taken_by_other(f"{client.slug}/{value}", self.instance):
            raise serializers.ValidationError("This address was used before and still redirects to another project.")
        return value

    def validate(self, attrs):
        client = self._client()
        if not attrs.get("slug") and self.instance is None:
            attrs["slug"] = unique_slug(
                attrs.get("name", ""),
                lambda s: Project.objects.filter(client=client, slug=s).exists()
                or access.path_taken_by_other(f"{client.slug}/{s}", None),
                fallback="project",
            )
        elif "slug" in attrs and not attrs["slug"]:
            attrs.pop("slug")
        return attrs


class SectionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Section
        fields = ["id", "name", "slug", "order"]
        read_only_fields = ["slug", "order"]

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value


class MemberSerializer(serializers.ModelSerializer):
    user_id = serializers.PrimaryKeyRelatedField(source="user", queryset=User.objects.filter(is_active=True))
    email = serializers.EmailField(source="user.email", read_only=True)
    name = serializers.CharField(source="user.name", read_only=True)
    site_role = serializers.CharField(source="user.role", read_only=True)

    class Meta:
        model = ProjectMember
        fields = ["id", "user_id", "email", "name", "site_role", "role", "created_at"]
        read_only_fields = ["created_at"]

    def validate(self, attrs):
        user = attrs.get("user") or self.instance.user
        role = attrs.get("role", getattr(self.instance, "role", ProjectMember.Role.EDITOR))
        if self.instance is None:
            if user.is_admin:
                raise serializers.ValidationError({"user_id": ["Admins already have access to every project."]})
            if ProjectMember.objects.filter(project=self.context["project"], user=user).exists():
                raise serializers.ValidationError({"user_id": ["Already a member of this project."]})
        if user.role == User.Role.VIEWER and role == ProjectMember.Role.EDITOR:
            raise serializers.ValidationError({"role": ["This person is a Viewer on the team, so they can only view projects."]})
        return attrs

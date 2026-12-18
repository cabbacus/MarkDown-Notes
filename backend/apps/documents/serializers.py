from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from apps.core.slugs import validate_slug

from .models import MAX_CONTENT_CHARS, Document, DocumentVersion
from .services import path_redirects_elsewhere


def _user_name(user):
    return user.get_full_name() if user else None


class VersionListSerializer(serializers.ModelSerializer):
    label = serializers.CharField(read_only=True)
    published_by = serializers.SerializerMethodField()
    restored_from = serializers.SerializerMethodField()

    class Meta:
        model = DocumentVersion
        fields = ["id", "label", "seq", "major", "minor", "title", "change_note", "restored_from",
                  "published_by", "created_at"]

    def get_published_by(self, obj):
        return _user_name(obj.published_by)

    def get_restored_from(self, obj):
        return obj.restored_from.label if obj.restored_from else None


class VersionDetailSerializer(VersionListSerializer):
    class Meta(VersionListSerializer.Meta):
        fields = [*VersionListSerializer.Meta.fields, "content"]


class DocumentListSerializer(serializers.ModelSerializer):
    section_id = serializers.IntegerField(allow_null=True, read_only=True)
    latest_version = serializers.SerializerMethodField()
    published_at = serializers.SerializerMethodField()
    has_unpublished_changes = serializers.BooleanField(read_only=True)
    owner = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields = ["id", "title", "slug", "section_id", "order", "status", "latest_version", "published_at",
                  "has_unpublished_changes", "owner", "draft_updated_at", "created_at"]

    def get_latest_version(self, obj):
        return obj.latest_version.label if obj.latest_version else None

    def get_published_at(self, obj):
        return obj.latest_version.created_at if obj.latest_version else None

    def get_owner(self, obj):
        return _user_name(obj.owner)


class DocumentDetailSerializer(DocumentListSerializer):
    draft_updated_by = serializers.SerializerMethodField()
    restored_from = serializers.SerializerMethodField()
    path = serializers.CharField(read_only=True)

    class Meta(DocumentListSerializer.Meta):
        fields = [*DocumentListSerializer.Meta.fields, "draft_content", "draft_revision",
                  "draft_updated_by", "restored_from", "path"]

    def get_draft_updated_by(self, obj):
        return _user_name(obj.draft_updated_by)

    def get_restored_from(self, obj):
        return obj.draft_restored_from.label if obj.draft_restored_from else None


class DocumentWriteSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200, required=False)
    slug = serializers.CharField(max_length=80, required=False, allow_blank=True)
    section_id = serializers.IntegerField(required=False, allow_null=True)
    draft_content = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False,
                                          max_length=MAX_CONTENT_CHARS)
    expected_revision = serializers.IntegerField(required=False)

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Title is required.")
        return value

    def validate_slug(self, value):
        value = (value or "").strip().lower()
        if not value:
            return value
        try:
            validate_slug(value)
        except DjangoValidationError as e:
            raise serializers.ValidationError(list(e.messages))
        project, doc = self.context["project"], self.context.get("document")
        others = Document.objects.filter(project=project).exclude(pk=getattr(doc, "pk", None))
        if others.filter(slug=value).exists():
            raise serializers.ValidationError("Another document in this project uses this address.")
        if path_redirects_elsewhere(f"{project.path}/{value}", doc):
            raise serializers.ValidationError("This address was used before and still redirects to another document.")
        return value

    def validate_section_id(self, value):
        if value is not None and not self.context["project"].sections.filter(pk=value).exists():
            raise serializers.ValidationError("Section not found in this project.")
        return value


class PublishSerializer(serializers.Serializer):
    bump = serializers.ChoiceField(choices=["minor", "major"], default="minor")
    change_note = serializers.CharField(required=False, allow_blank=True, max_length=2000, default="")
    resolve_note_ids = serializers.ListField(child=serializers.IntegerField(), required=False, default=list,
                                             max_length=500)
    notify_clients = serializers.BooleanField(required=False, default=False)

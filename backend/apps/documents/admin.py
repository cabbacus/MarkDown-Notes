from django.contrib import admin

from .models import Document, DocumentVersion


class VersionInline(admin.TabularInline):
    model = DocumentVersion
    extra = 0
    can_delete = False
    fields = ["seq", "major", "minor", "title", "change_note", "published_by", "created_at"]
    readonly_fields = fields


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ["title", "project", "section", "status", "latest_version", "deleted_at"]
    list_filter = ["status", "project__client"]
    search_fields = ["title", "slug"]
    raw_id_fields = ["project", "section", "owner", "draft_updated_by", "latest_version", "draft_restored_from"]
    inlines = [VersionInline]

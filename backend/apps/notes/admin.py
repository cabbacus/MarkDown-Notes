from django.contrib import admin

from .models import Note


@admin.register(Note)
class NoteAdmin(admin.ModelAdmin):
    list_display = ["author_name", "document", "version", "visibility", "status", "parent", "created_at", "deleted_at"]
    list_filter = ["status", "visibility"]
    search_fields = ["body", "author_name"]
    raw_id_fields = ["document", "version", "parent", "author_user", "author_share", "resolved_in", "status_changed_by"]

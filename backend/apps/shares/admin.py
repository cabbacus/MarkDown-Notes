from django.contrib import admin

from .models import ClientShare


@admin.register(ClientShare)
class ClientShareAdmin(admin.ModelAdmin):
    list_display = ["email", "project", "expires_at", "revoked_at", "last_opened_at", "open_count"]
    list_filter = ["project__client"]
    search_fields = ["email", "name"]
    exclude = ["nonce", "token_hash", "code_hash"]
    readonly_fields = ["sent_at", "last_opened_at", "open_count", "verified_at", "created_by", "created_at"]
    raw_id_fields = ["project", "contact"]
    filter_horizontal = ["documents"]

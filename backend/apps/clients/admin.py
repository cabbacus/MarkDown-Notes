from django.contrib import admin

from .models import Client, ClientContact, Project, ProjectMember, Section, SlugRedirect


class ContactInline(admin.TabularInline):
    model = ClientContact
    extra = 0


@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ["name", "slug", "archived_at", "created_at"]
    search_fields = ["name", "slug"]
    inlines = [ContactInline]


class MemberInline(admin.TabularInline):
    model = ProjectMember
    extra = 0
    autocomplete_fields = ["user"]
    exclude = ["added_by"]


class SectionInline(admin.TabularInline):
    model = Section
    extra = 0


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    list_display = ["name", "client", "slug", "status", "created_at"]
    list_filter = ["status", "client"]
    search_fields = ["name", "slug", "client__name"]
    inlines = [SectionInline, MemberInline]


@admin.register(SlugRedirect)
class SlugRedirectAdmin(admin.ModelAdmin):
    list_display = ["old_path", "content_type", "object_id", "created_at"]
    search_fields = ["old_path"]

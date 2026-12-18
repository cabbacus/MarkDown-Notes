from django.contrib import admin
from django.utils import timezone

from .models import Job


@admin.register(Job)
class JobAdmin(admin.ModelAdmin):
    list_display = ["id", "kind", "status", "attempts", "run_after", "created_at", "finished_at"]
    list_filter = ["status", "kind"]
    search_fields = ["kind"]
    readonly_fields = ["created_at", "started_at", "finished_at", "last_error"]
    actions = ["retry"]

    @admin.action(description="Retry selected jobs now")
    def retry(self, request, queryset):
        n = queryset.exclude(status=Job.Status.RUNNING).update(
            status=Job.Status.QUEUED, run_after=timezone.now(), attempts=0
        )
        self.message_user(request, f"{n} job(s) queued again.")

import re

from django.conf import settings
from django.db import models

from apps.clients.models import Project, Section
from apps.core.slugs import validate_slug

MAX_CONTENT_CHARS = 1_000_000  # ~1 MB of Markdown
VERSION_RE = re.compile(r"^v?(\d{1,4})\.(\d{1,4})$")


def parse_version(label: str) -> tuple[int, int] | None:
    """'v1.2' / '1.2' → (1, 2)."""
    m = VERSION_RE.match(label or "")
    return (int(m.group(1)), int(m.group(2))) if m else None


class DocumentQuerySet(models.QuerySet):
    def alive(self):
        return self.filter(deleted_at__isnull=True)


class Document(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"            # never published
        PUBLISHED = "published", "Published"
        ARCHIVED = "archived", "Archived"

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="documents")
    section = models.ForeignKey(Section, null=True, blank=True, on_delete=models.SET_NULL, related_name="documents")
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    title = models.CharField(max_length=200)
    slug = models.CharField(max_length=80, validators=[validate_slug])
    order = models.PositiveIntegerField(default=0)
    draft_content = models.TextField(blank=True)
    draft_revision = models.PositiveIntegerField(default=0)  # bumps on every save; detects edits from two tabs
    draft_restored_from = models.ForeignKey("DocumentVersion", null=True, blank=True,
                                            on_delete=models.SET_NULL, related_name="+")
    draft_updated_at = models.DateTimeField(auto_now_add=True)
    draft_updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    # Public: anyone with the URL can read the latest published version (no sign-in, no notes, no history).
    is_public = models.BooleanField(default=False)
    latest_version = models.ForeignKey("DocumentVersion", null=True, blank=True,
                                       on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    objects = DocumentQuerySet.as_manager()

    class Meta:
        ordering = ["order", "id"]
        constraints = [models.UniqueConstraint(fields=["project", "slug"], name="documents_unique_slug")]

    def __str__(self):
        return self.title

    @property
    def path(self):
        return f"{self.project.path}/{self.slug}"

    @property
    def has_unpublished_changes(self) -> bool:
        v = self.latest_version
        if v is None:
            return bool(self.draft_content.strip())
        return v.content != self.draft_content or v.title != self.title


class DocumentVersion(models.Model):
    """A published snapshot. Never changed after it is created."""

    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="versions")
    seq = models.PositiveIntegerField()
    major = models.PositiveIntegerField()
    minor = models.PositiveIntegerField()
    title = models.CharField(max_length=200)
    content = models.TextField()
    change_note = models.TextField(blank=True, max_length=2000)
    restored_from = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    published_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-seq"]
        constraints = [
            models.UniqueConstraint(fields=["document", "seq"], name="documents_version_unique_seq"),
            models.UniqueConstraint(fields=["document", "major", "minor"], name="documents_version_unique_label"),
        ]

    @property
    def label(self) -> str:
        return f"v{self.major}.{self.minor}"

    def __str__(self):
        return f"{self.document} {self.label}"

    def save(self, *args, **kwargs):
        if self.pk and not kwargs.pop("force_update_allowed", False):
            raise ValueError("Published versions can't be changed.")
        super().save(*args, **kwargs)


class Image(models.Model):
    """An image uploaded to Cloudinary from the editor (paste, drop or image slot)."""

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="images")
    document = models.ForeignKey(Document, null=True, blank=True, on_delete=models.SET_NULL, related_name="images")
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    public_id = models.CharField(max_length=255, unique=True)
    url = models.URLField(max_length=500)
    original_name = models.CharField(max_length=255, blank=True)
    content_type = models.CharField(max_length=40)
    width = models.PositiveIntegerField(null=True)
    height = models.PositiveIntegerField(null=True)
    bytes = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.url

from django.conf import settings
from django.db import models

from apps.documents.models import Document, DocumentVersion
from apps.shares.models import ClientShare

MAX_BODY = 5000


class Note(models.Model):
    """A thread (parent is None) or a reply. Status and anchor live on the thread."""

    class AnchorKind(models.TextChoices):
        TEXT = "text", "Selected text"
        BLOCK = "block", "Whole block (heading, paragraph, list item…)"
        IMAGE = "image", "Image"

    class Visibility(models.TextChoices):
        CLIENT = "client", "Team and client"
        INTERNAL = "internal", "Team only"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        RESOLVED = "resolved", "Resolved"
        WONT_FIX = "wont_fix", "Won't fix"
        OUTDATED = "outdated", "Outdated"

    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="notes")
    version = models.ForeignKey(DocumentVersion, on_delete=models.CASCADE, related_name="notes")
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="replies")
    author_user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    author_share = models.ForeignKey(ClientShare, null=True, blank=True, on_delete=models.SET_NULL, related_name="notes")
    author_name = models.CharField(max_length=150, blank=True)  # kept if the user/share goes away
    visibility = models.CharField(max_length=10, choices=Visibility.choices, default=Visibility.CLIENT)
    body = models.TextField(max_length=MAX_BODY)

    # Inline notes: the selected text plus a little context, and the nearest heading id.
    anchor_block = models.CharField(max_length=120, blank=True)
    anchor_quote = models.CharField(max_length=500, blank=True)
    anchor_prefix = models.CharField(max_length=64, blank=True)
    anchor_suffix = models.CharField(max_length=64, blank=True)
    # Block notes quote the start of the block; image notes keep the image URL (quote = alt text).
    anchor_kind = models.CharField(max_length=5, choices=AnchorKind.choices, default=AnchorKind.TEXT)
    anchor_src = models.CharField(max_length=500, blank=True)

    @property
    def is_anchored(self) -> bool:
        return bool(self.anchor_quote) or (self.anchor_kind == self.AnchorKind.IMAGE and bool(self.anchor_src))

    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    resolved_in = models.ForeignKey(DocumentVersion, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    outdated_in = models.ForeignKey(DocumentVersion, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    status_changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    status_changed_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    edited_at = models.DateTimeField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    last_activity_at = models.DateTimeField(auto_now_add=True, db_index=True)  # threads: latest message

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["document", "parent", "status"])]

    def __str__(self):
        return f"{self.author_name}: {self.body[:40]}"

    @property
    def is_thread(self) -> bool:
        return self.parent_id is None

    @property
    def by_client(self) -> bool:
        return self.author_share_id is not None


class NoteRead(models.Model):
    """When a team member last read a thread."""

    note = models.ForeignKey(Note, on_delete=models.CASCADE, related_name="reads")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    read_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["note", "user"], name="notes_read_unique")]

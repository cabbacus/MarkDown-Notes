from django.conf import settings
from django.contrib.contenttypes.fields import GenericForeignKey
from django.contrib.contenttypes.models import ContentType
from django.db import models

from apps.core.slugs import validate_client_slug, validate_slug


class ClientQuerySet(models.QuerySet):
    def visible_to(self, user):
        if user.is_admin:
            return self
        return self.filter(projects__members__user=user).distinct()


class Client(models.Model):
    name = models.CharField(max_length=120)
    slug = models.CharField(max_length=80, unique=True, validators=[validate_client_slug])
    logo_url = models.URLField(blank=True)
    notes = models.TextField(blank=True, max_length=5000)
    archived_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ClientQuerySet.as_manager()

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name

    @property
    def path(self):
        return self.slug


class ClientContact(models.Model):
    """A person at the client. Documents are shared with contacts (step 7)."""

    client = models.ForeignKey(Client, on_delete=models.CASCADE, related_name="contacts")
    name = models.CharField(max_length=150, blank=True)
    email = models.EmailField()
    title = models.CharField(max_length=120, blank=True)
    notes = models.TextField(blank=True, max_length=2000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "email"]
        constraints = [models.UniqueConstraint(fields=["client", "email"], name="clients_contact_unique_email")]

    def save(self, *args, **kwargs):
        self.email = self.email.strip().lower()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name or self.email} ({self.client})"


class ProjectQuerySet(models.QuerySet):
    def visible_to(self, user):
        if user.is_admin:
            return self
        return self.filter(members__user=user)


class Project(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        ARCHIVED = "archived", "Archived"

    client = models.ForeignKey(Client, on_delete=models.PROTECT, related_name="projects")
    name = models.CharField(max_length=120)
    slug = models.CharField(max_length=80, validators=[validate_slug])
    description = models.TextField(blank=True, max_length=5000)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ProjectQuerySet.as_manager()

    class Meta:
        ordering = ["client__name", "name"]
        constraints = [models.UniqueConstraint(fields=["client", "slug"], name="clients_project_unique_slug")]

    def __str__(self):
        return f"{self.client.name} / {self.name}"

    @property
    def path(self):
        return f"{self.client.slug}/{self.slug}"


class ProjectMember(models.Model):
    class Role(models.TextChoices):
        EDITOR = "editor", "Editor"
        VIEWER = "viewer", "Viewer"

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="project_memberships")
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.EDITOR)
    added_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["user__name", "user__email"]
        constraints = [models.UniqueConstraint(fields=["project", "user"], name="clients_member_unique")]

    def __str__(self):
        return f"{self.user} → {self.project} ({self.role})"


class Section(models.Model):
    """Top-level sidebar group inside a project ("Requirements", "Design", …)."""

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="sections")
    name = models.CharField(max_length=120)
    slug = models.CharField(max_length=80, validators=[validate_slug])
    order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["order", "id"]
        constraints = [models.UniqueConstraint(fields=["project", "slug"], name="clients_section_unique_slug")]

    def __str__(self):
        return f"{self.project} / {self.name}"


class SlugRedirect(models.Model):
    """An old URL path that now belongs to a renamed client/project/document.
    The reader (step 6) answers old links with a 301 to the object's current path."""

    old_path = models.CharField(max_length=255, unique=True)
    content_type = models.ForeignKey(ContentType, on_delete=models.CASCADE)
    object_id = models.PositiveBigIntegerField()
    target = GenericForeignKey("content_type", "object_id")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["content_type", "object_id"], name="clients_redirect_target_idx")]

    def __str__(self):
        return f"/{self.old_path} → {self.target}"

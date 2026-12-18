"""Who can see/edit what (spec §3, §11). One place, used by views and later steps."""

from django.contrib.contenttypes.models import ContentType

from .models import Client, Project, ProjectMember, SlugRedirect

ADMIN = "admin"
EDITOR = ProjectMember.Role.EDITOR
VIEWER = ProjectMember.Role.VIEWER


def project_role(user, project: Project) -> str | None:
    """'admin' | 'editor' | 'viewer' | None (no access)."""
    if not user.is_authenticated:
        return None
    if user.is_admin:
        return ADMIN
    member = ProjectMember.objects.filter(project=project, user=user).only("role").first()
    if member is None:
        return None
    # A site-wide Viewer is read-only everywhere, whatever the project role says.
    if user.role == user.Role.VIEWER:
        return VIEWER
    return member.role


def can_edit_project(user, project: Project) -> bool:
    return project_role(user, project) in (ADMIN, EDITOR)


def can_manage_contacts(user, client: Client) -> bool:
    if user.is_admin:
        return True
    if user.role == user.Role.VIEWER:
        return False
    return ProjectMember.objects.filter(project__client=client, user=user, role=EDITOR).exists()


# ------------------------------------------------------------ slug history

def path_taken_by_other(path: str, obj) -> bool:
    """True if `path` is an old URL that still redirects to a different object."""
    redirect = SlugRedirect.objects.filter(old_path=path).first()
    if redirect is None:
        return False
    same = (obj is not None and obj.pk is not None
            and redirect.content_type_id == ContentType.objects.get_for_model(obj).pk
            and redirect.object_id == obj.pk)
    return not same


def record_redirect(old_path: str, obj):
    ct = ContentType.objects.get_for_model(obj)
    SlugRedirect.objects.update_or_create(old_path=old_path, defaults={"content_type": ct, "object_id": obj.pk})


def clear_redirect(path: str):
    """A path that is live again (renamed back) must not redirect anywhere."""
    SlugRedirect.objects.filter(old_path=path).delete()

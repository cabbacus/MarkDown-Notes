from rest_framework.permissions import BasePermission


class IsAuthenticatedPasswordOk(BasePermission):
    """Default for the API: signed in, and not waiting on a forced password change.

    Users created by an admin with a temporary password can only reach
    `me`, `password/change` and `logout` until they pick their own password.
    """

    message = "Please change your password first."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            self.message = "Authentication credentials were not provided."
            return False
        return not user.must_change_password


class IsAdminRole(IsAuthenticatedPasswordOk):
    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if not request.user.is_admin:
            self.message = "Only admins can do this."
            return False
        return True

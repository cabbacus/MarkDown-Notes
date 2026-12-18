from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from .models import Invite, User


def _check_password(password: str, user=None):
    try:
        validate_password(password, user=user)
    except DjangoValidationError as e:
        raise serializers.ValidationError(list(e.messages))
    return password


class MeSerializer(serializers.ModelSerializer):
    is_admin = serializers.BooleanField(read_only=True)
    two_factor_enabled = serializers.BooleanField(read_only=True)
    recovery_codes_left = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "email", "name", "role", "is_admin", "must_change_password", "note_emails",
                  "two_factor_enabled", "recovery_codes_left"]
        read_only_fields = ["id", "email", "role", "must_change_password"]

    def get_recovery_codes_left(self, obj):
        return len(obj.recovery_codes or []) if obj.two_factor_enabled else 0


class TwoFactorCodeSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=20)


class PasswordConfirmSerializer(serializers.Serializer):
    password = serializers.CharField(trim_whitespace=False)

    def validate_password(self, value):
        if not self.context["request"].user.check_password(value):
            raise serializers.ValidationError("Password is incorrect.")
        return value


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(trim_whitespace=False)


class PasswordChangeSerializer(serializers.Serializer):
    current_password = serializers.CharField(trim_whitespace=False)
    new_password = serializers.CharField(trim_whitespace=False)

    def validate_current_password(self, value):
        if not self.context["request"].user.check_password(value):
            raise serializers.ValidationError("Current password is incorrect.")
        return value

    def validate(self, attrs):
        user = self.context["request"].user
        if attrs["new_password"] == attrs["current_password"]:
            raise serializers.ValidationError({"new_password": ["Choose a password different from the current one."]})
        try:
            _check_password(attrs["new_password"], user)
        except serializers.ValidationError as e:
            raise serializers.ValidationError({"new_password": e.detail})
        return attrs


class PasswordResetRequestSerializer(serializers.Serializer):
    email = serializers.EmailField()


class PasswordResetConfirmSerializer(serializers.Serializer):
    uid = serializers.CharField()
    token = serializers.CharField()
    new_password = serializers.CharField(trim_whitespace=False)


class InvitePublicSerializer(serializers.ModelSerializer):
    """What the invitee sees before accepting."""

    invited_by = serializers.SerializerMethodField()

    class Meta:
        model = Invite
        fields = ["email", "role", "invited_by", "expires_at"]

    def get_invited_by(self, obj):
        return obj.invited_by.get_full_name() if obj.invited_by else None


class InviteAcceptSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    password = serializers.CharField(trim_whitespace=False)

    def validate(self, attrs):
        invite = self.context["invite"]
        probe = User(email=invite.email, name=attrs["name"])
        try:
            _check_password(attrs["password"], probe)
        except serializers.ValidationError as e:
            raise serializers.ValidationError({"password": e.detail})
        return attrs


class InviteSerializer(serializers.ModelSerializer):
    status = serializers.CharField(read_only=True)
    invited_by = serializers.SerializerMethodField()

    class Meta:
        model = Invite
        fields = ["id", "email", "role", "message", "status", "invited_by",
                  "expires_at", "sent_at", "created_at", "accepted_at"]
        read_only_fields = ["status", "invited_by", "expires_at", "sent_at", "created_at", "accepted_at"]

    def get_invited_by(self, obj):
        return obj.invited_by.get_full_name() if obj.invited_by else None

    def validate_email(self, value):
        value = value.strip().lower()
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("A user with this email already exists.")
        return value


class UserSerializer(serializers.ModelSerializer):
    two_factor_enabled = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = ["id", "email", "name", "role", "is_active", "must_change_password", "last_login", "date_joined",
                  "two_factor_enabled"]
        read_only_fields = ["email", "must_change_password", "last_login", "date_joined", "two_factor_enabled"]


class UserCreateSerializer(serializers.ModelSerializer):
    temporary_password = serializers.CharField(write_only=True, trim_whitespace=False)

    class Meta:
        model = User
        fields = ["email", "name", "role", "temporary_password"]

    def validate_email(self, value):
        value = value.strip().lower()
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("A user with this email already exists.")
        return value

    def validate(self, attrs):
        probe = User(email=attrs["email"], name=attrs.get("name", ""))
        try:
            _check_password(attrs["temporary_password"], probe)
        except serializers.ValidationError as e:
            raise serializers.ValidationError({"temporary_password": e.detail})
        return attrs

    def create(self, validated):
        password = validated.pop("temporary_password")
        return User.objects.create_user(password=password, must_change_password=True, **validated)

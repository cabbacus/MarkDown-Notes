from rest_framework import serializers

from apps.clients.models import ClientContact
from apps.documents.models import Document

from .models import ClientShare


class ShareSerializer(serializers.ModelSerializer):
    status = serializers.CharField(read_only=True)
    contact_id = serializers.IntegerField(read_only=True)
    documents = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()

    class Meta:
        model = ClientShare
        fields = ["id", "email", "name", "contact_id", "documents", "message", "can_view_history",
                  "can_see_others_notes", "require_email_verify", "expires_at", "revoked_at", "status",
                  "sent_at", "first_opened_at", "last_opened_at", "last_seen_at", "open_count", "created_by", "created_at"]

    def get_documents(self, obj):
        return [{"id": d.id, "title": d.title, "slug": d.slug} for d in obj.documents.all()]

    def get_created_by(self, obj):
        return obj.created_by.get_full_name() if obj.created_by else None


class ShareOptionsSerializer(serializers.Serializer):
    document_ids = serializers.ListField(child=serializers.IntegerField(), required=False)
    expires_in_days = serializers.IntegerField(min_value=1, max_value=365, required=False)
    can_view_history = serializers.BooleanField(required=False)
    can_see_others_notes = serializers.BooleanField(required=False)
    require_email_verify = serializers.BooleanField(required=False)
    message = serializers.CharField(required=False, allow_blank=True, max_length=2000)

    def validate_document_ids(self, ids):
        project = self.context["project"]
        ids = list(dict.fromkeys(ids))
        found = set(Document.objects.alive().filter(project=project, pk__in=ids).values_list("pk", flat=True))
        if len(found) != len(ids):
            raise serializers.ValidationError("Some documents aren't in this project.")
        return ids


class ShareCreateSerializer(ShareOptionsSerializer):
    contact_id = serializers.IntegerField(required=False)
    email = serializers.EmailField(required=False)
    name = serializers.CharField(required=False, allow_blank=True, max_length=150)
    send_email = serializers.BooleanField(default=True)

    def validate(self, data):
        project = self.context["project"]
        if data.get("contact_id"):
            contact = ClientContact.objects.filter(client=project.client, pk=data["contact_id"]).first()
            if contact is None:
                raise serializers.ValidationError({"contact_id": ["Contact not found for this client."]})
            data["contact"] = contact
        elif data.get("email"):
            email = data["email"].strip().lower()
            contact = ClientContact.objects.filter(client=project.client, email=email).first()
            data["contact"] = contact or ClientContact(client=project.client, email=email, name=data.get("name", "").strip())
        else:
            raise serializers.ValidationError({"email": ["Choose a contact or type an email."]})
        return data


class OpenSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=100)


class VerifySerializer(OpenSerializer):
    code = serializers.RegexField(r"^\s*\d{6}\s*$", error_messages={"invalid": "Enter the 6-digit code."})

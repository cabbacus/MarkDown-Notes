from rest_framework import serializers

from .models import MAX_BODY, Note


class NoteCreateSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=MAX_BODY, trim_whitespace=True)
    version = serializers.CharField(max_length=20, required=False, allow_blank=True)
    visibility = serializers.ChoiceField(choices=Note.Visibility.choices, required=False)
    anchor_block = serializers.CharField(max_length=120, required=False, allow_blank=True)
    anchor_quote = serializers.CharField(max_length=500, required=False, allow_blank=True, trim_whitespace=False)
    anchor_prefix = serializers.CharField(max_length=64, required=False, allow_blank=True, trim_whitespace=False)
    anchor_suffix = serializers.CharField(max_length=64, required=False, allow_blank=True, trim_whitespace=False)


class ReplySerializer(serializers.Serializer):
    body = serializers.CharField(max_length=MAX_BODY, trim_whitespace=True)
    visibility = serializers.ChoiceField(choices=Note.Visibility.choices, required=False)


class NoteUpdateSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=MAX_BODY, required=False, trim_whitespace=True)
    status = serializers.ChoiceField(choices=Note.Status.choices, required=False)
    resolved_in = serializers.CharField(max_length=20, required=False, allow_blank=True)
    visibility = serializers.ChoiceField(choices=Note.Visibility.choices, required=False)


class ReadSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.IntegerField(), max_length=500)

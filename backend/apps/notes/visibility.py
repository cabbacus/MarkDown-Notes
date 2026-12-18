"""Which notes a reader may see. Clients never see internal notes."""

from django.db.models import Q, QuerySet

from apps.shares.access import Reader

from .models import Note


def visible_threads(reader: Reader, qs: QuerySet) -> QuerySet:
    qs = qs.filter(parent__isnull=True)
    if reader.is_team:
        return qs
    share = reader.share
    rule = Q(author_share=share) | Q(author_user__isnull=False)  # own threads, and team threads to clients
    if share.can_see_others_notes:
        rule |= Q(author_share__isnull=False)
    return qs.filter(rule, visibility=Note.Visibility.CLIENT)


def visible_replies(reader: Reader, qs: QuerySet) -> QuerySet:
    return qs if reader.is_team else qs.filter(visibility=Note.Visibility.CLIENT)


def can_see_thread(reader: Reader, thread: Note) -> bool:
    return visible_threads(reader, Note.objects.filter(pk=thread.pk)).exists()

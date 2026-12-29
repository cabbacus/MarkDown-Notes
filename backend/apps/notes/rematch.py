"""After a new version is published, move open inline notes to it, or mark them outdated.

Notes quote the *rendered* text, so the new Markdown is reduced to plain text first
(links, emphasis, code marks, list and heading markers removed), then both sides are
compared with whitespace collapsed.
"""

import re

from django.db.models import Q
from django.utils import timezone

from .models import Note

_RULES = [
    (re.compile(r"^```.*$|^~~~.*$", re.M), " "),                 # code fences
    (re.compile(r"!\[([^\]]*)\]\([^)]*\)"), r"\1"),              # images → alt text
    (re.compile(r"\[([^\]]*)\]\([^)]*\)"), r"\1"),               # links → text
    (re.compile(r"<[^>]+>"), " "),                               # raw HTML tags
    (re.compile(r"^\s{0,3}#{1,6}\s+", re.M), ""),                # heading markers
    (re.compile(r"^\s{0,3}>\s?", re.M), ""),                     # blockquotes
    (re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?", re.M), ""),  # list markers, task boxes
    (re.compile(r"^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$", re.M), " "),  # table separator rows
    (re.compile(r"\|"), " "),                                    # table cells
    (re.compile(r"(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1"), r"\2"),    # bold, strikethrough
    (re.compile(r"(?<![\w*])([*_])(?=\S)(.+?)(?<=\S)\1(?![\w*])"), r"\2"),  # italics
    (re.compile(r"`+"), ""),                                     # inline code marks
    (re.compile(r"\\([\\`*_{}\[\]()#+\-.!|>])"), r"\1"),         # escapes
]
_WS = re.compile(r"\s+")


def plain_text(markdown: str) -> str:
    text = markdown or ""
    for rx, rep in _RULES:
        text = rx.sub(rep, text)
    return _WS.sub(" ", text).strip()


def inline_text(markdown: str) -> str:
    """Like plain_text for one line of inline Markdown (a heading's text): line-level rules such as
    list markers are skipped, so "1. Goals" stays "1. Goals"."""
    text = markdown or ""
    for rx, rep in _RULES:
        if not rx.flags & re.M:
            text = rx.sub(rep, text)
    return _WS.sub(" ", text).strip()


def normalize(text: str) -> str:
    return _WS.sub(" ", text or "").strip()


def rematch_notes(document, new_version) -> dict:
    """Open inline threads on older versions → new version if their quote (or image) is still there, else outdated."""
    plain = plain_text(new_version.content)
    content = new_version.content or ""
    moved, outdated = [], []
    now = timezone.now()
    threads = (Note.objects.filter(document=document, parent__isnull=True, status=Note.Status.OPEN,
                                   deleted_at__isnull=True)
               .filter(~Q(anchor_quote="") | Q(anchor_kind=Note.AnchorKind.IMAGE, anchor_src__gt=""))
               .exclude(version=new_version))
    for t in threads:
        if t.anchor_kind == Note.AnchorKind.IMAGE:
            still_there = t.anchor_src in content
        else:
            still_there = normalize(t.anchor_quote) in plain
        if still_there:
            t.version = new_version
            t.save(update_fields=["version"])
            moved.append(t.pk)
        else:
            t.status = Note.Status.OUTDATED
            t.outdated_in = new_version
            t.status_changed_at = now
            t.status_changed_by = None
            t.save(update_fields=["status", "outdated_in", "status_changed_at", "status_changed_by"])
            outdated.append(t.pk)
    return {"moved": moved, "outdated": outdated}  # note ids


def resolve_in(document, version, note_ids, user) -> list[int]:
    """Mark the given threads of this document resolved in `version`; returns the ids it changed."""
    if not note_ids:
        return []
    qs = Note.objects.filter(document=document, parent__isnull=True, pk__in=note_ids, deleted_at__isnull=True) \
        .exclude(status=Note.Status.RESOLVED)
    ids = list(qs.values_list("pk", flat=True))
    Note.objects.filter(pk__in=ids).update(status=Note.Status.RESOLVED, resolved_in=version, outdated_in=None,
                                 status_changed_by=user, status_changed_at=timezone.now())
    return ids

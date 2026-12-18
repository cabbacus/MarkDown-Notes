"""Full-text search over document titles and text.

Plain `icontains` so it works the same on MySQL/MariaDB and PostgreSQL; fine for the few
thousand documents this tool will hold. Every word must appear (title or text).
"""

import re

from django.db.models import Q

from apps.notes.rematch import plain_text

from .models import Document

MAX_RESULTS = 30
MAX_WORDS = 8
CONTEXT = 80


def words(query: str) -> list[str]:
    return [w for w in re.split(r"\s+", (query or "").strip()) if len(w) >= 2][:MAX_WORDS]


def snippet(text: str, terms: list[str]) -> dict | None:
    """The first match with some text either side: {before, match, after} (plain text, no HTML)."""
    plain = plain_text(text)
    low = plain.lower()
    hits = [(low.find(t.lower()), t) for t in terms]
    hits = [(i, t) for i, t in hits if i >= 0]
    if not hits:
        return None
    i, t = min(hits)
    start = max(0, i - CONTEXT)
    end = min(len(plain), i + len(t) + CONTEXT)
    return {"before": ("…" if start else "") + plain[start:i], "match": plain[i:i + len(t)],
            "after": plain[i + len(t):end] + ("…" if end < len(plain) else "")}


def search(documents, query: str, include_drafts: bool) -> list[dict]:
    """Search a queryset of documents the reader may see.

    Clients (include_drafts=False) search the latest published text only; the team
    also searches the current draft.
    """
    terms = words(query)
    if not terms:
        return []
    qs = documents.exclude(status=Document.Status.ARCHIVED)
    if not include_drafts:
        qs = qs.filter(latest_version__isnull=False)
    for t in terms:
        cond = Q(title__icontains=t) | Q(latest_version__content__icontains=t)
        if include_drafts:
            cond |= Q(draft_content__icontains=t)
        qs = qs.filter(cond)
    qs = qs.select_related("latest_version", "section", "project__client").order_by("project__name", "title")

    results = []
    for d in qs[:MAX_RESULTS]:
        published = d.latest_version.content if d.latest_version else ""
        snip = snippet(published, terms)
        in_draft = False
        if snip is None and include_drafts:
            snip = snippet(d.draft_content, terms)
            in_draft = snip is not None
        results.append({
            "title": d.title, "slug": d.slug, "path": d.path,
            "client": {"name": d.project.client.name, "slug": d.project.client.slug},
            "project": {"name": d.project.name, "slug": d.project.slug},
            "section": d.section.name if d.section else None,
            "latest_version": d.latest_version.label if d.latest_version else None,
            "in_draft": in_draft,  # the match is only in unpublished text
            "snippet": snip,
        })
    return results

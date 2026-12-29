"""Where a note sits in its document, for emails: the section heading, and what it points at."""

import re

from .models import Note
from .rematch import inline_text

_FENCE = re.compile(r"^(```|~~~).*?^\1[^\n]*$", re.M | re.S)
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$", re.M)
_NOT_SLUG = re.compile(r"[^\w\- ]", re.U)


def heading_slug(text: str) -> str:
    """The id the reader gives a heading (rehype-slug / GitHub style), without the duplicate suffix."""
    return _NOT_SLUG.sub("", text.lower()).replace(" ", "-")


def section_titles(markdown: str) -> dict[str, str]:
    """Heading id → heading text, numbering repeats like the reader does (intro, intro-1, …)."""
    titles: dict[str, str] = {}
    seen: dict[str, int] = {}
    for m in _HEADING.finditer(_FENCE.sub("", markdown or "")):
        text = inline_text(m.group(1))
        slug = heading_slug(text)
        n = seen.get(slug, 0)
        seen[slug] = n + 1
        titles[slug if n == 0 else f"{slug}-{n}"] = text
    return titles


def anchor_context(thread: Note, titles: dict[int, dict[str, str]] | None = None) -> dict:
    """What a thread points at (empty values for a general note). Pass `titles` to reuse parsed
    headings across many threads of the same versions (version id → heading id → text)."""
    kind = thread.anchor_kind if thread.is_anchored else ""
    section = ""
    if thread.anchor_block:
        if titles is None:
            headings = section_titles(thread.version.content)
        else:
            if thread.version_id not in titles:
                titles[thread.version_id] = section_titles(thread.version.content)
            headings = titles[thread.version_id]
        section = headings.get(thread.anchor_block, "")
    quote = thread.anchor_quote
    if kind == Note.AnchorKind.BLOCK and quote == section:
        quote = ""  # a note on the heading itself: the section name says it all
    src = thread.anchor_src if kind == Note.AnchorKind.IMAGE else ""
    return {
        "anchor_kind": kind,
        "section": section,
        "quote": quote,
        "image_src": src if src.startswith(("https://", "http://")) else "",
    }

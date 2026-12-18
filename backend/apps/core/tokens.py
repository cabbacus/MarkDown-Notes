"""Random bearer tokens (invites now; client share links later).

Only the SHA-256 hash is stored. The raw token is created at the moment the
email is sent and never written to the database (not even in the job queue).
"""

import hashlib
import secrets


def new_token() -> tuple[str, str]:
    """Return (raw_token, token_hash)."""
    raw = secrets.token_urlsafe(32)
    return raw, hash_token(raw)


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()

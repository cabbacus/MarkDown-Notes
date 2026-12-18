"""Authenticator-app codes (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds) and recovery codes.

Works with Google Authenticator, 1Password, Authy, Microsoft Authenticator, etc.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote, urlencode

import segno

STEP = 30
DIGITS = 6
WINDOW = 1  # accept the previous and next 30-second step too (phone clocks drift)
ISSUER = "Inkwell"
RECOVERY_CODES = 10


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _code(secret: str, step: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10 ** DIGITS).zfill(DIGITS)


def _now() -> float:
    return time.time()


def current_step(now: float | None = None) -> int:
    return int((now if now is not None else _now()) // STEP)


def code_at(secret: str, now: float | None = None) -> str:
    return _code(secret, current_step(now))


def verify(secret: str, code: str, last_step: int | None = None, now: float | None = None) -> int | None:
    """The matching step, or None. A step at or before `last_step` is refused, so a code works once."""
    code = "".join(ch for ch in (code or "") if ch.isdigit())
    if not secret or len(code) != DIGITS:
        return None
    step = current_step(now)
    for s in range(step - WINDOW, step + WINDOW + 1):
        if last_step is not None and s <= last_step:
            continue
        if hmac.compare_digest(_code(secret, s), code):
            return s
    return None


def otpauth_uri(secret: str, email: str) -> str:
    label = quote(f"{ISSUER}:{email}")
    return f"otpauth://totp/{label}?" + urlencode({"secret": secret, "issuer": ISSUER, "digits": DIGITS,
                                                    "period": STEP})


def qr_image(uri: str) -> str:
    """The QR code as a data: URI (SVG), for an <img src>."""
    return segno.make(uri, error="m").svg_data_uri(scale=4, border=2)


# ---------------------------------------------------------------- recovery codes

def _norm_recovery(code: str) -> str:
    return "".join(ch for ch in (code or "").lower() if ch.isalnum())


def hash_recovery(code: str) -> str:
    return hashlib.sha256(_norm_recovery(code).encode()).hexdigest()


def new_recovery_codes() -> tuple[list[str], list[str]]:
    """(codes to show once, hashes to store). Codes look like 'k7f2-9xqm'."""
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    codes = []
    for _ in range(RECOVERY_CODES):
        raw = "".join(secrets.choice(alphabet) for _ in range(8))
        codes.append(f"{raw[:4]}-{raw[4:]}")
    return codes, [hash_recovery(c) for c in codes]

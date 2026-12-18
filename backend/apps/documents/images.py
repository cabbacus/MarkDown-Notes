"""Image uploads to Cloudinary."""

from urllib.parse import unquote, urlparse

import cloudinary
import cloudinary.uploader
from django.conf import settings
from rest_framework.exceptions import APIException, ValidationError

# Detected from the file's first bytes, never from its name or the browser's claim.
# SVG is not accepted: it can carry scripts.
SIGNATURES = [
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
]


class ImageServiceUnavailable(APIException):
    status_code = 503
    default_detail = "Image uploads aren't set up yet (CLOUDINARY_URL is missing)."
    default_code = "images_unavailable"


class UploadFailed(APIException):
    status_code = 502
    default_detail = "The image service didn't accept the upload. Try again in a moment."
    default_code = "upload_failed"


def sniff(head: bytes) -> str | None:
    for sig, kind in SIGNATURES:
        if head.startswith(sig):
            return kind
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def is_configured() -> bool:
    return settings.CLOUDINARY_URL.startswith("cloudinary://")


def _configure():
    u = urlparse(settings.CLOUDINARY_URL)
    if u.scheme != "cloudinary" or not (u.username and u.password and u.hostname):
        raise ImageServiceUnavailable()
    cloudinary.config(cloud_name=u.hostname, api_key=unquote(u.username), api_secret=unquote(u.password), secure=True)


def optimized_url(secure_url: str) -> str:
    """Let Cloudinary pick the best format and quality for each browser."""
    return secure_url.replace("/image/upload/", "/image/upload/f_auto,q_auto/", 1)


def validate(upload) -> str:
    if upload is None:
        raise ValidationError({"file": ["Choose an image."]})
    if upload.size > settings.IMAGE_MAX_BYTES:
        raise ValidationError({"file": [f"Images can be up to {settings.IMAGE_MAX_BYTES // (1024 * 1024)} MB."]})
    head = upload.read(16)
    upload.seek(0)
    kind = sniff(head)
    if kind is None:
        raise ValidationError({"file": ["Only PNG, JPEG, GIF and WebP images can be uploaded."]})
    return kind


def upload(upload_file, folder: str) -> dict:
    if not is_configured():
        raise ImageServiceUnavailable()
    _configure()
    try:
        result = cloudinary.uploader.upload(
            upload_file, folder=folder, resource_type="image",
            unique_filename=True, use_filename=False, overwrite=False,
        )
    except Exception as e:  # network or Cloudinary error
        raise UploadFailed() from e
    return result

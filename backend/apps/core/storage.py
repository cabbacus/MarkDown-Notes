from typing import Any

from django.conf import settings
from django.contrib.staticfiles.storage import StaticFilesStorage
from whitenoise.compress import Compressor


class SequentialCompressedStaticFilesStorage(StaticFilesStorage):
    """WhiteNoise's CompressedStaticFilesStorage, without threads.

    WhiteNoise compresses with ThreadPoolExecutor() (CPU count + 4 threads).
    cPanel/CloudLinux caps threads per account, so collectstatic fails with
    "RuntimeError: can't start new thread". Same gzip/brotli output, one file
    at a time (a few seconds for this app's files).
    """

    def post_process(self, paths: dict[str, Any], dry_run: bool = False, **options: Any):
        if dry_run:
            return
        extensions = getattr(settings, "WHITENOISE_SKIP_COMPRESS_EXTENSIONS", None)
        compressor = Compressor(extensions=extensions, quiet=True)
        for path in paths:
            if not compressor.should_compress(path):
                continue
            full_path = self.path(path)
            prefix_len = len(full_path) - len(path)
            for compressed_path in compressor.compress(full_path):
                yield path, compressed_path[prefix_len:], True

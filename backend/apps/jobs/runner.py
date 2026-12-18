import logging
import time
import traceback
from datetime import timedelta

from django.db import connection, transaction
from django.utils import timezone

from .models import Job
from .registry import get_handler

logger = logging.getLogger(__name__)

# A job still "running" after this long is assumed dead (process killed) and re-queued.
STALE_AFTER = timedelta(minutes=10)


def _backoff(attempts: int) -> timedelta:
    # 1, 2, 4, 8, ... minutes, capped at 1 hour
    return timedelta(minutes=min(2 ** (attempts - 1), 60))


def requeue_stale() -> int:
    cutoff = timezone.now() - STALE_AFTER
    return Job.objects.filter(status=Job.Status.RUNNING, started_at__lt=cutoff).update(
        status=Job.Status.QUEUED, run_after=timezone.now()
    )


def _claim(queryset):
    """Lock one queued job and mark it running. Safe if two runners overlap."""
    # SKIP LOCKED: PostgreSQL, MySQL 8, MariaDB 10.6+. Older MariaDB just waits for the lock.
    skip = connection.features.has_select_for_update_skip_locked
    with transaction.atomic():
        job = queryset.select_for_update(skip_locked=skip).first()
        if job is None:
            return None
        job.status = Job.Status.RUNNING
        job.attempts += 1
        job.started_at = timezone.now()
        job.save(update_fields=["status", "attempts", "started_at"])
        return job


def claim_next():
    return _claim(
        Job.objects.filter(status=Job.Status.QUEUED, run_after__lte=timezone.now()).order_by("run_after", "id")
    )


def execute(job: Job) -> bool:
    handler = get_handler(job.kind)
    try:
        if handler is None:
            raise LookupError(f"No handler registered for {job.kind!r}")
        handler(job.payload)
    except Exception:
        job.last_error = traceback.format_exc()[-5000:]
        if job.attempts >= job.max_attempts or handler is None:
            job.status = Job.Status.FAILED
            job.finished_at = timezone.now()
            logger.error("Job %s failed permanently", job)
        else:
            job.status = Job.Status.QUEUED
            job.run_after = timezone.now() + _backoff(job.attempts)
            logger.warning("Job %s failed (attempt %s), will retry", job, job.attempts)
        job.save(update_fields=["status", "last_error", "run_after", "finished_at"])
        return False

    job.status = Job.Status.DONE
    job.finished_at = timezone.now()
    job.last_error = ""
    job.save(update_fields=["status", "finished_at", "last_error"])
    return True


def run_job_by_id(job_id: int) -> bool:
    """Run one specific job now (used by enqueue(run_now=True)). Never raises."""
    try:
        job = _claim(Job.objects.filter(pk=job_id, status=Job.Status.QUEUED))
        return execute(job) if job else False
    except Exception:
        logger.exception("Immediate run of job %s failed; the cron runner will retry", job_id)
        return False


def run_pending(max_seconds: float = 50, max_jobs: int | None = None) -> dict:
    """Work through due jobs until the queue is empty or the time budget is used."""
    started = time.monotonic()
    stats = {"requeued": requeue_stale(), "done": 0, "failed": 0}
    while time.monotonic() - started < max_seconds:
        if max_jobs is not None and stats["done"] + stats["failed"] >= max_jobs:
            break
        job = claim_next()
        if job is None:
            break
        stats["done" if execute(job) else "failed"] += 1
    return stats

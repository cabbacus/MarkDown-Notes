"""Register job handlers and queue jobs.

    # apps/notifications/tasks.py
    from apps.jobs.registry import job

    @job("notifications.send_email")
    def send_email(payload):
        ...

    # anywhere
    from apps.jobs.registry import enqueue
    enqueue("notifications.send_email", {"to": "a@b.com"}, run_now=True)
"""

import logging
from datetime import datetime
from typing import Callable

from django.db import transaction

logger = logging.getLogger(__name__)

_handlers: dict[str, Callable[[dict], None]] = {}


def job(kind: str):
    def decorator(func):
        if kind in _handlers and _handlers[kind] is not func:
            raise ValueError(f"Job handler already registered for {kind!r}")
        _handlers[kind] = func
        return func

    return decorator


_recurring: dict[str, Callable[[datetime], datetime]] = {}


def recurring(kind: str, next_run: Callable[[datetime], datetime]):
    """Mark a job kind as recurring: `run_jobs` keeps one queued, due at next_run(now).
    The handler gets {"due": <ISO time it was due>} in its payload."""

    def decorator(func):
        job(kind)(func)
        _recurring[kind] = next_run
        return func

    return decorator


def schedule_recurring(now: datetime | None = None) -> int:
    """Queue the next run of every recurring job that has none waiting. Returns how many were queued."""
    from django.utils import timezone

    from .models import Job

    now = now or timezone.now()
    queued = 0
    for kind, next_run in _recurring.items():
        if Job.objects.filter(kind=kind, status__in=[Job.Status.QUEUED, Job.Status.RUNNING]).exists():
            continue
        due = next_run(now)
        Job.objects.create(kind=kind, payload={"due": due.isoformat()}, run_after=due, max_attempts=3)
        queued += 1
    return queued


def get_handler(kind: str):
    return _handlers.get(kind)


def enqueue(kind: str, payload: dict | None = None, *, run_after: datetime | None = None,
            max_attempts: int = 5, run_now: bool = False):
    """Queue a job. With run_now=True it is also tried right away (after the
    current transaction commits); if that fails, the cron runner retries it."""
    from .models import Job

    if kind not in _handlers:
        raise ValueError(f"No job handler registered for {kind!r}")
    fields = {"kind": kind, "payload": payload or {}, "max_attempts": max_attempts}
    if run_after is not None:
        fields["run_after"] = run_after
    created = Job.objects.create(**fields)

    if run_now and run_after is None:
        from .runner import run_job_by_id

        transaction.on_commit(lambda: run_job_by_id(created.pk))
    return created

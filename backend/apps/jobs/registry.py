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

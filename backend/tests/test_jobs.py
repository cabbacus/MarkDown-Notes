from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone

from apps.jobs import registry
from apps.jobs.models import Job
from apps.jobs.runner import run_job_by_id, run_pending

calls = []


@registry.job("test.ok")
def ok_handler(payload):
    calls.append(payload)


@registry.job("test.boom")
def boom_handler(payload):
    raise RuntimeError("boom")


@pytest.fixture(autouse=True)
def _reset_calls():
    calls.clear()


@pytest.mark.django_db
def test_enqueue_and_run():
    job = registry.enqueue("test.ok", {"n": 1})
    stats = run_pending(max_seconds=5)
    job.refresh_from_db()
    assert job.status == Job.Status.DONE
    assert calls == [{"n": 1}]
    assert stats["done"] == 1


@pytest.mark.django_db
def test_enqueue_unknown_kind_rejected():
    with pytest.raises(ValueError):
        registry.enqueue("nope")


@pytest.mark.django_db
def test_future_job_waits():
    job = registry.enqueue("test.ok", run_after=timezone.now() + timedelta(hours=1))
    run_pending(max_seconds=5)
    job.refresh_from_db()
    assert job.status == Job.Status.QUEUED
    assert calls == []


@pytest.mark.django_db
def test_failure_retries_with_backoff_then_fails():
    job = registry.enqueue("test.boom", max_attempts=2)
    run_pending(max_seconds=5)
    job.refresh_from_db()
    assert job.status == Job.Status.QUEUED
    assert job.attempts == 1
    assert job.run_after > timezone.now()
    assert "boom" in job.last_error

    Job.objects.filter(pk=job.pk).update(run_after=timezone.now())
    run_pending(max_seconds=5)
    job.refresh_from_db()
    assert job.status == Job.Status.FAILED
    assert job.attempts == 2


@pytest.mark.django_db
def test_stale_running_job_is_requeued():
    job = Job.objects.create(kind="test.ok", status=Job.Status.RUNNING,
                             started_at=timezone.now() - timedelta(hours=1))
    run_pending(max_seconds=5)
    job.refresh_from_db()
    assert job.status == Job.Status.DONE


@pytest.mark.django_db
def test_run_job_by_id_never_raises():
    job = registry.enqueue("test.boom")
    assert run_job_by_id(job.pk) is False
    assert run_job_by_id(999999) is False


@pytest.mark.django_db(transaction=True)
def test_run_now_executes_after_commit():
    registry.enqueue("test.ok", {"now": True}, run_now=True)
    assert calls == [{"now": True}]


@pytest.mark.django_db
def test_management_command(capsys):
    registry.enqueue("test.ok", {"cmd": 1})
    call_command("run_jobs", "--max-seconds", "5")
    assert calls == [{"cmd": 1}]
    assert "done=1" in capsys.readouterr().out

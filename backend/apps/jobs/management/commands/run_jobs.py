from django.core.management.base import BaseCommand

from apps.jobs.registry import schedule_recurring
from apps.jobs.runner import run_pending


class Command(BaseCommand):
    help = "Run queued background jobs. Called every minute by cPanel cron."

    def add_arguments(self, parser):
        parser.add_argument("--max-seconds", type=float, default=50,
                            help="Stop starting new jobs after this many seconds (default 50).")
        parser.add_argument("--max-jobs", type=int, default=None)

    def handle(self, *args, max_seconds, max_jobs, **options):
        schedule_recurring()
        stats = run_pending(max_seconds=max_seconds, max_jobs=max_jobs)
        schedule_recurring()  # the next daily run, once today's is done
        if any(stats.values()):
            self.stdout.write(
                f"jobs: done={stats['done']} failed={stats['failed']} requeued={stats['requeued']}"
            )

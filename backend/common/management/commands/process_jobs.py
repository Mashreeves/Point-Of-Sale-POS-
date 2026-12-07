"""Management command invoked every minute via cron on VPS and cPanel."""
from django.core.management.base import BaseCommand, CommandParser

from backend.common.jobs import drain_pending_jobs


class Command(BaseCommand):
    help = "Process pending database-backed background jobs (cron-safe via MySQL SKIP LOCKED)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--queue", default="default", help="Queue name to drain.")
        parser.add_argument("--max-runtime", type=int, default=55, help="Maximum seconds to run before exiting.")

    def handle(self, *args: object, **options: object) -> None:
        count = drain_pending_jobs(
            queue=str(options["queue"]),
            max_runtime_seconds=int(options["max_runtime"]),  # type: ignore[arg-type]
        )
        self.stdout.write(f"Processed {count} background job(s).")

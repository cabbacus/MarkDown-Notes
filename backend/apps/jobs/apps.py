from django.apps import AppConfig


class JobsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.jobs"
    label = "jobs"

    def ready(self):
        # Each app registers its job handlers in a `tasks.py` module.
        from django.utils.module_loading import autodiscover_modules

        autodiscover_modules("tasks")

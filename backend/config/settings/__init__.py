"""Settings entry point.

Always use DJANGO_SETTINGS_MODULE=config.settings. The environment is picked
from DJANGO_ENV (read from the real environment or the .env file at the repo
root): "prod" loads prod.py, anything else loads dev.py. This way manage.py,
passenger_wsgi.py and the cron job all behave the same on the server.
"""

from ._env import env

if env("DJANGO_ENV") == "prod":
    from .prod import *  # noqa: F401,F403
else:
    from .dev import *  # noqa: F401,F403

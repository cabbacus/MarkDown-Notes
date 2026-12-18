from django.core.mail.backends.base import BaseEmailBackend


class Backend(BaseEmailBackend):
    """Email backend that always fails, to test job retries."""

    def send_messages(self, email_messages):
        raise ConnectionError("SMTP down")

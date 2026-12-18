from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string


def send_templated_email(to: list[str] | str, subject: str, template: str, context: dict) -> None:
    """Render templates/emails/<template>.txt (+ .html) and send.

    Called from background jobs, so failures raise and the job is retried.
    """
    recipients = [to] if isinstance(to, str) else list(to)
    ctx = {"site_url": settings.SITE_URL, "product_name": "Inkwell", **context}
    text = render_to_string(f"emails/{template}.txt", ctx)
    html = render_to_string(f"emails/{template}.html", ctx)
    msg = EmailMultiAlternatives(subject=subject, body=text, to=recipients,
                                 from_email=settings.DEFAULT_FROM_EMAIL)
    msg.attach_alternative(html, "text/html")
    msg.send(fail_silently=False)

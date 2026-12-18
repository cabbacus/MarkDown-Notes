class PrivateSiteHeadersMiddleware:
    """Inkwell is private: ask search engines not to index anything, and never
    send share-link URLs (which contain the token) as a Referer."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response.setdefault("X-Robots-Tag", "noindex, nofollow")
        if request.path.startswith(("/s/", "/api/s/")):
            response["Referrer-Policy"] = "no-referrer"
        return response

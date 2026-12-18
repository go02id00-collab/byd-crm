"""Authentication boundary. V1 is intentionally single-user without login.
Deploy only on a trusted network until an explicit external access configuration is completed.
"""
def authorize(request):
    return True

"""FCM HTTP v1 bridge. Service credentials remain on the worker host."""

import json
import re
import time
from pathlib import Path
from threading import Lock
import httpx
import jwt
from .config import settings
from .security import decrypt
from cryptography.fernet import InvalidToken
from .enterprise_worker import DeliveryError

_cached = {}
_lock = Lock()


def send_push(device, notification, client=None):
    path = settings().fcm_service_account_file
    if not path:
        raise DeliveryError("FCM_NOT_CONFIGURED")
    try:
        account = json.loads(Path(path).read_text())
        project = account["project_id"]
        email = account["client_email"]
        if not re.fullmatch(r"[a-z][a-z0-9-]{4,62}", project):
            raise DeliveryError("FCM_INVALID_PROJECT")

        def deliver(c):
            with _lock:
                key = (path, email)
                old = _cached.get(key)
                if not old or old[1] < time.time() + 60:
                    clock = int(time.time())
                    assertion = jwt.encode(
                        {
                            "iss": email,
                            "scope": "https://www.googleapis.com/auth/firebase.messaging",
                            "aud": "https://oauth2.googleapis.com/token",
                            "iat": clock,
                            "exp": clock + 3600,
                        },
                        account["private_key"],
                        algorithm="RS256",
                    )
                    response = c.post(
                        "https://oauth2.googleapis.com/token",
                        data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion},
                    )
                    if not response.is_success:
                        raise DeliveryError("FCM_AUTH_FAILED")
                    payload = response.json()
                    token = payload["access_token"]
                    expires = min(int(payload.get("expires_in", 3600)), 3600)
                    _cached[key] = (token, time.time() + expires)
                token = _cached[key][0]
            response = c.post(
                f"https://fcm.googleapis.com/v1/projects/{project}/messages:send",
                headers={"Authorization": "Bearer " + token},
                json={
                    "message": {
                        "token": decrypt(device["push_token_ciphertext"]),
                        "notification": {"title": notification["title"], "body": notification["body"]},
                        "data": {"notification_id": str(notification["id"]), "kind": notification["kind"]},
                        "android": {"ttl": "3600s", "notification": {"tag": str(notification["id"])}},
                    }
                },
            )
            if response.status_code == 401:
                with _lock:
                    _cached.pop(key, None)
            if not response.is_success:
                try:
                    details = response.json().get("error", {}).get("details", [])
                    if any(d.get("errorCode") == "UNREGISTERED" for d in details):
                        raise DeliveryError("FCM_UNREGISTERED")
                except (ValueError, AttributeError, TypeError):
                    pass
                raise DeliveryError(f"FCM_HTTP_{response.status_code}")
            if not response.json().get("name"):
                raise DeliveryError("FCM_INVALID_RESPONSE")

        if client:
            deliver(client)
        else:
            with httpx.Client(timeout=20, follow_redirects=False) as c:
                deliver(c)
    except DeliveryError:
        raise
    except (OSError, ValueError, KeyError, TypeError, AttributeError, InvalidToken, httpx.HTTPError, jwt.PyJWTError):
        raise DeliveryError("FCM_DELIVERY_FAILED") from None

"""Explicit admin address search with application-wide provider throttling."""

import time
from collections import OrderedDict
from threading import Lock
from fastapi import APIRouter, Depends, Request
import httpx
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from .config import settings
from .db import engine
from .operations import guard, ADMIN
from .schemas import Strict
from pydantic import Field
from .security import fail
from .services import rate

router = APIRouter(prefix="/api/v1/maps", tags=["Admin maps"])
_cache = OrderedDict()
_cache_lock = Lock()


class Search(Strict):
    query: str = Field(min_length=3, max_length=200)


def address_search(query):
    with _cache_lock:
        cached = _cache.get(query.casefold())
        if cached and cached[0] > time.monotonic():
            return cached[1]
    try:
        with engine().begin() as db:
            # Same advisory key across all tenants/processes; contention fails fast.
            if not db.execute(text("SELECT pg_try_advisory_xact_lock(745218930141)")).scalar_one():
                fail(429, "GEOCODER_BUSY")
            try:
                with httpx.Client(timeout=8, follow_redirects=False) as client:
                    response = client.get(
                        settings().geocoder_search_url,
                        params={"q": query, "format": "jsonv2", "limit": 5},
                        headers={
                            "User-Agent": "TeliteCRM/0.3 admin-location-setup",
                            "Referer": settings().public_web_url,
                        },
                    )
                if not response.is_success:
                    fail(503, "GEOCODER_UNAVAILABLE")
                data = response.json()
                if not isinstance(data, list):
                    raise ValueError("Invalid geocoder response")
                result = []
                for entry in data[:5]:
                    lat, lng = float(entry["lat"]), float(entry["lon"])
                    if not -90 <= lat <= 90 or not -180 <= lng <= 180:
                        raise ValueError("Invalid coordinates")
                    result.append({"label": str(entry["display_name"])[:1000], "lat": lat, "lng": lng})
            finally:
                # Hold the shared lock for a full second after request completion.
                db.execute(text("SELECT pg_sleep(1.05)"))
    except (httpx.HTTPError, ValueError, KeyError, TypeError, DBAPIError):
        fail(503, "GEOCODER_UNAVAILABLE")
    with _cache_lock:
        _cache[query.casefold()] = (time.monotonic() + 86400, result)
        while len(_cache) > 256:
            _cache.popitem(last=False)
    return result


@router.post("/search")
def search(body: Search, request: Request, db=Depends(guard(roles=ADMIN))):
    rate(request, "map-search", str(request.state.user["id"]))
    return {"data": address_search(body.query)}

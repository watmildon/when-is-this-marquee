"""Minimal TMDB v3 client (stdlib only) with on-disk caching.

Token resolution order: TMDB_TOKEN env, <repo>/.tmdb-token, ~/.claude/.tmdb-token.
The token is a v4 "API Read Access Token" sent as a Bearer header, so it never
appears in URLs. Never print or log it; errors are reported by status code only.
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
API = "https://api.themoviedb.org/3"
USER_AGENT = "when-is-this-marquee/0.1 (data build)"


class TMDBError(Exception):
    def __init__(self, status: int, path: str):
        super().__init__(f"TMDB HTTP {status} for {path}")
        self.status = status


def load_token() -> str:
    tok = os.environ.get("TMDB_TOKEN")
    if tok:
        return tok.strip()
    for p in (REPO / ".tmdb-token", Path.home() / ".claude" / ".tmdb-token"):
        if p.is_file():
            tok = p.read_text(encoding="utf-8").strip()
            if tok:
                return tok
    raise SystemExit("No TMDB token found (TMDB_TOKEN env, .tmdb-token, ~/.claude/.tmdb-token)")


class RateLimiter:
    """Simple token bucket shared across threads."""

    def __init__(self, per_second: float):
        self.interval = 1.0 / per_second
        self.lock = threading.Lock()
        self.next_at = 0.0

    def wait(self) -> None:
        with self.lock:
            now = time.monotonic()
            at = max(now, self.next_at)
            self.next_at = at + self.interval
        delay = at - time.monotonic()
        if delay > 0:
            time.sleep(delay)


class TMDB:
    def __init__(self, per_second: float = 35.0):
        self._auth = f"Bearer {load_token()}"
        self.limiter = RateLimiter(per_second)

    def get(self, path: str, params: dict | None = None, retries: int = 5) -> dict:
        qs = urllib.parse.urlencode(params or {})
        url = f"{API}{path}" + (f"?{qs}" if qs else "")
        req = urllib.request.Request(
            url,
            headers={
                "Authorization": self._auth,
                "Accept": "application/json",
                "User-Agent": USER_AGENT,
            },
        )
        backoff = 1.0
        for attempt in range(retries):
            self.limiter.wait()
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    return json.loads(r.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                if e.code == 429 or e.code >= 500:
                    ra = e.headers.get("Retry-After")
                    time.sleep(float(ra) if ra and ra.isdigit() else backoff)
                    backoff *= 2
                    continue
                raise TMDBError(e.code, path) from None
            except (urllib.error.URLError, TimeoutError):
                time.sleep(backoff)
                backoff *= 2
        raise TMDBError(-1, path)


def cached(path: Path, fetch):
    """Return JSON from path if present, else fetch(), write it, and return it."""
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    data = fetch()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)
    return data

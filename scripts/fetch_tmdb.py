"""Fetch US film releases from TMDB into data/raw/ (cached, resumable).

Pass 1 (discover), month by month:
  us   - films with a US theatrical (3) or limited (2) release date in the month
  orig - US-origin films whose primary release date is in the month
         (catches older films that have no US release_dates entry on TMDB)
Pass 2 (details): /movie/{id} with release_dates, alternative_titles, credits.

Usage: python scripts/fetch_tmdb.py [--from 1910] [--to 2026] [--workers 8]
       [--refresh-recent N]  re-fetch discover pages for the last N months
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tmdb import REPO, TMDB, TMDBError, cached  # noqa: E402

RAW = REPO / "data" / "raw"

QUERIES = {
    "us": lambda lo, hi: {
        "region": "US",
        "with_release_type": "2|3",
        "release_date.gte": lo,
        "release_date.lte": hi,
    },
    "orig": lambda lo, hi: {
        "with_origin_country": "US",
        "primary_release_date.gte": lo,
        "primary_release_date.lte": hi,
    },
}


def months(y0: int, y1: int):
    for y in range(y0, y1 + 1):
        for m in range(1, 13):
            lo = dt.date(y, m, 1)
            hi = (dt.date(y + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1))
            yield f"{y}-{m:02d}", lo.isoformat(), hi.isoformat()


def discover_month(t: TMDB, kind: str, key: str, lo: str, hi: str, refresh: bool) -> set[int]:
    ids: set[int] = set()
    base = {**QUERIES[kind](lo, hi), "include_adult": "false", "sort_by": "popularity.desc"}
    page, total = 1, 1
    while page <= total and page <= 500:
        p = RAW / "discover" / kind / key / f"p{page:03d}.json"
        if refresh and p.exists():
            p.unlink()
        data = cached(p, lambda: t.get("/discover/movie", {**base, "page": page}))
        total = data.get("total_pages", 0)
        # The "orig" query only matters for films build_dataset.py will keep (>= 1 vote).
        ids.update(r["id"] for r in data.get("results", []) if kind == "us" or (r.get("vote_count") or 0) > 0)
        page += 1
    if total > 500:
        print(f"WARNING {kind} {key}: {total} pages, truncated at 500", flush=True)
    return ids


def detail_path(mid: int) -> Path:
    return RAW / "movie" / f"{mid // 1000:04d}" / f"{mid}.json"


def fetch_detail(t: TMDB, mid: int):
    p = detail_path(mid)
    if p.exists():
        return
    try:
        cached(p, lambda: t.get(f"/movie/{mid}", {"append_to_response": "release_dates,alternative_titles,credits"}))
    except TMDBError as e:
        if e.status == 404:
            cached(p, lambda: {"id": mid, "_missing": True})
        else:
            raise


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from", dest="y0", type=int, default=1910)
    ap.add_argument("--to", dest="y1", type=int, default=dt.date.today().year)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--refresh-recent", type=int, default=2)
    ap.add_argument(
        "--orig-until",
        type=int,
        default=1979,
        help="only use the US-origin (no US date) query for films up to this year; later "
        "US-origin films without a US theatrical/limited date are nearly all TV or video",
    )
    args = ap.parse_args()

    t = TMDB()
    today = dt.date.today()
    recent_cut = (today - dt.timedelta(days=31 * args.refresh_recent)).strftime("%Y-%m")

    jobs = [
        (k, key, lo, hi)
        for key, lo, hi in months(args.y0, args.y1)
        for k in QUERIES
        if k == "us" or int(key[:4]) <= args.orig_until
    ]
    ids: set[int] = set()
    print(f"discover: {len(jobs)} month-queries", flush=True)
    with ThreadPoolExecutor(args.workers) as ex:
        futs = {ex.submit(discover_month, t, k, key, lo, hi, key >= recent_cut): (k, key) for k, key, lo, hi in jobs}
        for n, f in enumerate(as_completed(futs), 1):
            k, key = futs[f]
            found = f.result()
            if k == "us" or int(key[:4]) <= args.orig_until:
                ids |= found
            if n % 200 == 0:
                print(f"  discover {n}/{len(jobs)}  ids={len(ids)}", flush=True)
    (RAW / "ids.json").write_text(json.dumps(sorted(ids)), encoding="utf-8")
    print(f"discover done: {len(ids)} unique films", flush=True)

    todo = [i for i in sorted(ids) if not detail_path(i).exists()]
    print(f"details: {len(todo)} to fetch ({len(ids) - len(todo)} cached)", flush=True)
    errors = 0
    with ThreadPoolExecutor(args.workers) as ex:
        futs = [ex.submit(fetch_detail, t, i) for i in todo]
        for n, f in enumerate(as_completed(futs), 1):
            try:
                f.result()
            except TMDBError as e:
                errors += 1
                print(f"  error status {e.status}", flush=True)
            if n % 2000 == 0:
                print(f"  details {n}/{len(todo)}", flush=True)
    print(f"details done, errors={errors}", flush=True)


if __name__ == "__main__":
    main()

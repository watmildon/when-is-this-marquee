"""Build docs/data/films.json from the TMDB cache in data/raw/.

Keeps films that could plausibly appear on a US marquee:
  - has at least --min-votes TMDB votes (default 3; films with fewer are mostly
    festival-only or mis-entered, add mostly coincidental matches, and cutting them
    shrinks the download by about a third with no measurable loss on the evaluation sets)
  - not a short (runtime >= 40 min, or unknown)
  - has a US theatrical (3) or limited (2) release date, or
  - is US-origin with no US release entries at all (older films), not a TV movie,
    with at least one vote; its primary release date is used (type 0), or
  - has only a US premiere (1) date, is not a TV movie, runtime >= 60, votes >= 10
    (premiere date used, type 1).

Written layout (v2; see compact()): {"names": [cast name, ...], "films": [record, ...]} with
  record = [tmdb_id, title, [alt titles], [yyyymmddT, ...], us_cert, vote_count,
            [index into names, ...], collection_position (optional: 1-based position in a
            TMDB collection of 2+ kept films)]
where T is the release type (0 primary, 1 premiere, 2 limited, 3 theatrical).
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tmdb import REPO  # noqa: E402

RAW = REPO / "data" / "raw"
REREL = REPO / "data" / "rereleases.json"
OUT = REPO / "docs" / "data" / "films.json"
LATIN = re.compile(r"^[\x20-\x7e -ɏ‘-”]+$")


def ymd(s: str) -> int | None:
    s = (s or "")[:10]
    try:
        d = dt.date.fromisoformat(s)
    except ValueError:
        return None
    return d.year * 10000 + d.month * 100 + d.day


def record(d: dict, min_votes: int = 1):
    if d.get("_missing"):
        return None
    rt = d.get("runtime") or 0
    if rt and rt < 40:
        return None
    tv = any(g.get("name") == "TV Movie" for g in d.get("genres", []))
    votes = d.get("vote_count") or 0
    if votes < min_votes:
        return None
    us = [
        r
        for c in d.get("release_dates", {}).get("results", [])
        if c.get("iso_3166_1") == "US"
        for r in c.get("release_dates", [])
    ]
    dates = sorted({(ymd(r["release_date"]), r["type"]) for r in us if r.get("type") in (2, 3)} - {(None, 2), (None, 3)})
    dates = [[a, b] for a, b in dates if a]
    cert = next((r.get("certification") for r in us if r.get("type") in (2, 3) and r.get("certification")), "")
    if not dates:
        prem = sorted(ymd(r["release_date"]) for r in us if r.get("type") == 1 and ymd(r["release_date"]))
        primary = ymd(d.get("release_date"))
        if prem and not tv and rt >= 60 and votes >= 10:
            dates = [[prem[0], 1]]
        elif not us and not tv and votes >= 1 and "US" in (d.get("origin_country") or []) and primary:
            dates = [[primary, 0]]
        else:
            return None
    title = d.get("title") or d.get("original_title")
    if not title:
        return None
    alts = []
    ot = d.get("original_title")
    if ot and ot != title and LATIN.match(ot):
        alts.append(ot)
    for a in d.get("alternative_titles", {}).get("titles", []):
        if a.get("iso_3166_1") == "US" and a.get("title") and a["title"] not in alts and a["title"] != title:
            alts.append(a["title"])
    cast = [c["name"] for c in sorted(d.get("credits", {}).get("cast", []), key=lambda c: c.get("order", 99))[:3]]
    coll = (d.get("belongs_to_collection") or {}).get("id")
    return [d["id"], title, alts[:6], dates, cert, votes, cast, rt, coll]


def add_rereleases(films, path=REREL):
    """Merge the curated re-release list (dates TMDB lacks) into the films' date lists.
    Wide re-releases become type 3, limited ones type 2. A year-only date is placed at
    July 1 as type 2, since its month is unknown."""
    if not path.exists():
        return 0
    by_id = {f[0]: f for f in films}
    n = 0
    for entry in json.loads(path.read_text(encoding="utf-8"))["films"]:
        f = by_id.get(entry["tmdb"])
        if not f:
            continue
        for r in entry["releases"]:
            d = r["date"]
            if len(d) == 4:
                pair = [int(d) * 10000 + 701, 2]
            else:
                pair = [ymd(d), 3 if r["kind"] == "wide" else 2]
            if pair not in f[3]:
                f[3].append(pair)
                n += 1
        f[3].sort()
    return n


def number_collections(films):
    """Replace the collection id (field 8) with the film's 1-based position in its
    collection, ordered by first US date, so "HARRY POTTER 3" can find part 3."""
    groups = {}
    for f in films:
        if f[8]:
            groups.setdefault(f[8], []).append(f)
    for members in groups.values():
        members.sort(key=lambda f: f[3][0][0])
        for i, f in enumerate(members, 1):
            f[8] = i if len(members) > 1 else 0
    for f in films:
        f[8] = f[8] or 0
        if not f[8]:
            del f[8]


def compact(films):
    """The written layout (v2): cast names go into one shared table, most common first so
    they get short numbers, and each film lists numbers into it; each date [yyyymmdd, type]
    becomes one number yyyymmddT; runtime, which the site does not use, is dropped."""
    freq = {}
    for f in films:
        for name in f[6]:
            freq[name] = freq.get(name, 0) + 1
    names = sorted(freq, key=lambda s: (-freq[s], s))
    num = {s: i for i, s in enumerate(names)}
    out = []
    for f in films:
        rec = [f[0], f[1], f[2], [d * 10 + t for d, t in f[3]], f[4], f[5], [num[s] for s in f[6]]]
        if len(f) > 8:
            rec.append(f[8])
        out.append(rec)
    return names, out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--min-votes", type=int, default=3, help="drop films with fewer TMDB votes (0 keeps all)")
    args = ap.parse_args()
    films = []
    n = 0
    oldest = None  # TMDB's terms limit how long its data may be kept, so record when it was fetched
    for p in sorted((RAW / "movie").rglob("*.json")):
        n += 1
        mtime = p.stat().st_mtime
        oldest = mtime if oldest is None else min(oldest, mtime)
        r = record(json.loads(p.read_text(encoding="utf-8")), args.min_votes)
        if r:
            films.append(r)
    n_rerel = add_rereleases(films)
    number_collections(films)
    films.sort(key=lambda r: (r[3][0][0], r[0]))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    names, packed = compact(films)
    payload = {
        "v": 2,
        "built": dt.date.today().isoformat(),
        "fetched": dt.date.fromtimestamp(oldest).isoformat() if oldest else None,
        "source": "TMDB",
        "fields": ["id", "title", "alt", "dates", "cert", "votes", "cast", "collection_position?"],
        "names": names,
        "films": packed,
    }
    args.out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"read {n} details, kept {len(films)} films, added {n_rerel} curated re-release dates -> {args.out.relative_to(REPO)} ({args.out.stat().st_size/1e6:.1f} MB)")


if __name__ == "__main__":
    main()

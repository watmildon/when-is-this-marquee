"""Publish docs/data/films.json to a Cloudflare R2 bucket and point the site at it.

    python scripts/publish_data.py --bucket BUCKET --base-url https://data.example.com [--dry-run]

--base-url is the bucket's public address: a custom domain connected to the bucket
(Cloudflare's docs say the r2.dev address is rate-limited and meant for development).

Steps:
  1. gzip the file into data/cache/ (git-ignored);
  2. upload it as films-<built date>.json with Content-Encoding: gzip, so browsers unpack
     it, and a year-long immutable cache, since each build gets a new name;
  3. set <meta name="films-data"> in docs/index.html to the new address.
Uploading uses Wrangler (`npx wrangler`), logged in to the account that owns the bucket.
With --dry-run it prints the upload command instead of running it.

TMDB's API terms allow keeping its data for at most six months. Rebuild and republish
before then, and delete the previous object; the script prints the command for that.
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATA = REPO / "docs" / "data" / "films.json"
INDEX = REPO / "docs" / "index.html"
CACHE = REPO / "data" / "cache"
META = re.compile(r'(<meta name="films-data" content=")([^"]*)(">)')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--base-url", required=True, help="public address of the bucket, e.g. https://data.example.com")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    raw = DATA.read_bytes()
    built = json.loads(raw)["built"]
    key = f"films-{built}.json"
    CACHE.mkdir(parents=True, exist_ok=True)
    gz = CACHE / f"{key}.gz"
    gz.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    print(f"{DATA.relative_to(REPO)}: {len(raw) / 1e6:.1f} MB, gzipped {gz.stat().st_size / 1e6:.1f} MB")

    npx = shutil.which("npx")
    cmd = [npx or "npx", "wrangler", "r2", "object", "put", f"{args.bucket}/{key}", f"--file={gz}",
           "--content-type=application/json", "--content-encoding=gzip",
           "--cache-control=public, max-age=31536000, immutable", "--remote"]
    if args.dry_run:
        print("would run:", " ".join(f'"{c}"' if " " in c else c for c in cmd))
    else:
        if not npx:
            sys.exit("npx not found: install Node.js (which includes npx), or rerun with --dry-run")
        subprocess.run(cmd, check=True)

    url = f"{args.base_url.rstrip('/')}/{key}"
    html = INDEX.read_text(encoding="utf-8")
    m = META.search(html)
    if not m:
        sys.exit('docs/index.html has no <meta name="films-data">')
    old = m.group(2)
    if args.dry_run:
        print(f"would set films-data to {url} (now {old})")
        return
    INDEX.write_text(META.sub(lambda m: m.group(1) + url + m.group(3), html), encoding="utf-8", newline="\n")
    print(f"docs/index.html now loads {url}")
    if old.startswith(args.base_url.rstrip("/") + "/") and old != url:
        print("Once the new version is live, delete the old object (TMDB's six-month limit):")
        print(f"  npx wrangler r2 object delete {args.bucket}/{old.rsplit('/', 1)[1]} --remote")


if __name__ == "__main__":
    main()

# Development

A static site (plain HTML and JavaScript, no build step) plus Python scripts
that turn TMDB data into the film file the site loads. How the matching and
dating work is in [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

Requirements: Python 3.10+ and Node 18+. No packages to install.

## Layout

| Path | What |
|---|---|
| `docs/` | The site, served by GitHub Pages. `match.js` is the shared logic, also used by the evaluation. |
| `docs/data/films.json` | Generated film data (git-ignored; published to Cloudflare R2). |
| `scripts/tmdb.py` | Minimal TMDB client (stdlib only) with on-disk caching. |
| `scripts/fetch_tmdb.py` | Fetches US releases month by month, then film details, into `data/raw/` (git-ignored). |
| `scripts/build_dataset.py` | Filters and compacts `data/raw/` into `docs/data/films.json`. |
| `scripts/publish_data.py` | Uploads the film data to R2 and points `docs/index.html` at it. |
| `scripts/r2-cors.json` | CORS policy for the R2 bucket. |
| `data/rereleases.json` | Hand-checked US re-release dates that TMDB lacks, each with a source link. Merged by the build. |
| `data/eval/marquees.json` | Evaluation set: photos tagged "marquee" on yesterdays.today, with the source's photo year. |
| `data/eval/marquees_batch2.json` | Larger evaluation set, transcribed without seeing the dates (run with `--set`). |
| `eval/run_eval.mjs` | Runs `match.js` over an evaluation set and reports accuracy. |
| `images/` | Images for the README. |

## Running locally

```sh
# 1. TMDB "API Read Access Token" (v4), in the TMDB_TOKEN environment variable
#    or a .tmdb-token file in the repository root (git-ignored)
# 2. Fetch (cached and resumable; a full run from 1910 takes about 2 hours)
python scripts/fetch_tmdb.py --from 1910
# 3. Build the film data (--min-votes, default 3, sets the vote cutoff)
python scripts/build_dataset.py
# 4. Evaluate
node eval/run_eval.mjs --verbose
node eval/run_eval.mjs --set data/eval/marquees_batch2.json
# 5. Serve the site (from localhost it loads docs/data/films.json)
python -m http.server -d docs 8000
```

## Publishing

The site is served by GitHub Pages from `docs/` on `main`. The film data is not
in the repository: it is uploaded to a Cloudflare R2 bucket, and the published
page loads it from the address in `<meta name="films-data">` in
`docs/index.html`.

One-time R2 setup (Wrangler, Cloudflare's CLI, run with `npx`):

```sh
npx wrangler login
npx wrangler r2 bucket create <bucket>
# Connect a custom domain on a Cloudflare zone in the same account; r2.dev is
# rate-limited and meant for development only.
npx wrangler r2 bucket domain add <bucket> --domain <data.example.com> --zone-id <zone id>
# scripts/r2-cors.json must list the site's origin (https://<user>.github.io).
npx wrangler r2 bucket cors set <bucket> --file scripts/r2-cors.json
```

Each data release:

```sh
python scripts/build_dataset.py
python scripts/publish_data.py --bucket <bucket> --base-url https://<data.example.com>
# then commit docs/index.html, whose films-data now names the new file
```

Each release is uploaded gzipped under a new name (`films-<date>.json`), so it
can be cached for a year.

## TMDB terms

- TMDB's API terms allow keeping its data for at most six months. Re-fetch,
  rebuild and republish within six months of the date in the page footer, and
  delete the previous file from the bucket (the publish script prints the
  command).
- The footer must show TMDB's logo (`docs/tmdb-logo.svg`, from
  <https://www.themoviedb.org/about/logos-attribution>) and the notice "This
  website uses TMDB and the TMDB APIs but is not endorsed, certified, or
  otherwise approved by TMDB."
- The data file stays out of the repository; TMDB's terms restrict
  redistributing its data.

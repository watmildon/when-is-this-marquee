# When is this marquee?

Estimate when a photo of a movie theater was taken from the text on its marquee.

You type what the sign says. Each line is matched against US film release dates
(from TMDB), and the matches are combined into a probability distribution over the
month the photo was taken. The result is a most-likely month plus 50% and 90% ranges.

## How it works

- **Matching** (`docs/match.js`): each sign line (or the part of a line between
  rating codes such as `R` or `PG-13`) is matched to film titles. The matcher
  tolerates one-letter errors, run-together or split words, titles wrapped over
  several lines, abbreviated titles ("STAR TREK"), sequel numbers
  ("HARRY POTTER 3"), and lines that only name actors ("BARBRA STREISAND").
  Candidates are weighted by text similarity and popularity. A rating on the sign
  that matches the film's US certification, or a cast member named elsewhere on
  the marquee, counts in a candidate's favour. A number counts as a title ("1900",
  "1941", "300") only when the sign quotes it, or it is the only number on its line
  and is not a date, a price or shaped like a showtime ("730"), unless a rating
  sits next to it ("300 R").
- **Tune our guesses**: each line shows the film it was read as, with controls to
  pick another candidate, search all films ("SABRINA 1954": a trailing year
  narrows the search), mark it "not a film", or switch off a misread rating or date.
- **Dating**: each candidate film adds a probability curve over the photo month.
  The curve covers a short window before release (larger when the line says
  "coming", "opens" or "starts"), a peak in the first months after release, a
  tail for second-run and small-town theaters (shorter for recent films and for
  films that never went wide; platform releases peak at their wide date), a further peak for each later US
  re-release (wide ones weigh more than limited or anniversary screenings), and a
  small allowance for revivals. Each line is a mixture of its candidates plus a "not a film"
  option, and the lines are multiplied together.
- **Cues**: rating codes bound the date (PG-13 exists from July 1984, NC-17 from
  1990, GP 1970–72, M 1968–70). A weekday with a date ("OPENS FRIDAY JUNE 1")
  limits the photo to the few months before (or just after) a year in which that
  date fell on that weekday, which is about one year in seven. Either kind of cue
  can be switched off under "Tune our guesses" if it was misread.
- **Your own date range** (optional): a two-ended year slider, 1910 to the current
  year, for what you already know about the photo ("after 1950, before 1970").
  Years outside it keep 2% weight, so a strong match on the sign can still win;
  the page says so when most of the probability lands outside your range. On the
  evaluation photos, a correct 20-year window raises the share with the right year
  in the 90% range from 82% to 85%, and a decade to 87%.

## Layout

| Path | What |
|---|---|
| `docs/` | Static site served by GitHub Pages (plain HTML/JS, no build step). `match.js` is the shared logic. |
| `docs/data/films.json` | Generated film data (git-ignored; published to Cloudflare R2). |
| `scripts/tmdb.py` | Minimal TMDB client (stdlib only) with on-disk caching. |
| `scripts/fetch_tmdb.py` | Fetches US releases month by month, then film details, into `data/raw/` (git-ignored). |
| `scripts/build_dataset.py` | Filters and compacts `data/raw/` into `docs/data/films.json`. |
| `scripts/publish_data.py` | Uploads the film data to R2 and points `docs/index.html` at it. |
| `scripts/r2-cors.json` | CORS policy for the R2 bucket (set your GitHub Pages origin). |
| `data/rereleases.json` | Hand-checked US re-release dates that TMDB lacks (Star Wars, Disney reissues, ...), each with a source link. Merged by the build. |
| `data/eval/marquees.json` | Evaluation set: transcribed marquees with their source's photo year. |
| `data/eval/marquees_batch2.json` | Second, larger evaluation set, transcribed blind (run with `--set`). |
| `eval/run_eval.mjs` | Runs `match.js` over the evaluation set and reports accuracy. |

## Running

Requirements: Python 3.10+ and Node 18+. No packages to install.

```sh
# 1. TMDB "API Read Access Token" (v4) in one of:
#    TMDB_TOKEN env, ./.tmdb-token, ~/.claude/.tmdb-token
# 2. Fetch (cached and resumable; a full run from 1910 takes about 2 hours)
python scripts/fetch_tmdb.py --from 1910
# 3. Build the site data
python scripts/build_dataset.py
# 4. Evaluate
node eval/run_eval.mjs --verbose
# 5. Serve the site (from localhost it loads docs/data/films.json)
python -m http.server -d docs 8000
```

## Publishing

The site is served by GitHub Pages from `docs/` on the main branch (Settings →
Pages → Deploy from a branch → `main`, `/docs`). The film data is not in the
repository: it is uploaded to a Cloudflare R2 bucket, and the published page
loads it from the address in `<meta name="films-data">` in `docs/index.html`.

One-time R2 setup (Wrangler, Cloudflare's CLI, run with `npx`):

```sh
npx wrangler login
npx wrangler r2 bucket create <bucket>
# Connect a custom domain on a Cloudflare zone in the same account; r2.dev is
# rate-limited and meant for development only.
npx wrangler r2 bucket domain add <bucket> --domain <data.example.com> --zone-id <zone id>
# Edit scripts/r2-cors.json to your GitHub Pages origin first.
npx wrangler r2 bucket cors set <bucket> --file scripts/r2-cors.json
```

Each data release:

```sh
python scripts/build_dataset.py
python scripts/publish_data.py --bucket <bucket> --base-url https://<data.example.com>
# then commit docs/index.html, whose films-data now names the new file
```

Each release is uploaded gzipped under a new name (`films-<date>.json`), so it
can be cached for a year. TMDB's API terms allow keeping its data for at most
six months, so re-fetch, rebuild and republish within six months of the date
shown in the page footer, and delete the previous file from the bucket (the
publish script prints the command).

TMDB's terms also ask for its logo next to the notice: `docs/tmdb-logo.svg` is
TMDB's own logo, from <https://www.themoviedb.org/about/logos-attribution>.

## Known gaps

- Adult films are excluded (TMDB `include_adult=false`), so marquees of adult
  theaters (common in 1970s photos) cannot be matched.
- Films with no US release on TMDB, such as Spanish-language films shown in US
  border towns, are mostly missing.
- TMDB misses many theatrical reissues, especially pre-1990 ones. `data/rereleases.json`
  fills in the best-known ones; add more there.
- Revivals that are not listed re-releases are treated as unlikely. A 1979 film on a 1987 marquee is scored as a
  1979–80 photo unless the line is marked "not a film" or pinned.
- Live events, closed theaters and non-film text usually give no date, but a
  sign line that is one ordinary word which is also a film title ("HERE SOON",
  "BARBERSHOP") is read as that film. Use "Not a film" on such lines.
- TMDB's US date is sometimes later than when a small film actually played
  regionally (e.g. *The Moneytree*, listed for April 1992).
- Films with fewer than 3 TMDB votes are left out (`--min-votes`). They added
  mostly coincidental matches, and leaving them out made no measurable
  difference on either evaluation set.
- `films.json` is about 6.6 MB (2.7 MB gzipped) for about 69,000 films, and
  indexing it takes about a second and a few hundred MB of memory, so older
  phones may struggle.

## Data

This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.

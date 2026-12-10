# How it works

The site matches each line of a marquee to US film release dates from TMDB,
then combines the matches into a probability for every month the photo could
have been taken. Everything runs in the browser; the logic is in
[`docs/match.js`](docs/match.js).

## Matching

- Each sign line (or the part of a line between rating codes such as `R` or
  `PG-13`) is matched to film titles. The matcher tolerates one-letter errors,
  run-together or split words, titles wrapped over several lines, abbreviated
  titles ("STAR TREK"), sequel numbers ("HARRY POTTER 3"), and lines that only
  name actors ("BARBRA STREISAND").
- Candidates are weighted by text similarity and popularity. A rating on the
  sign that matches the film's US certification, or a cast member named
  elsewhere on the marquee, counts in a candidate's favour.
- A number counts as a title ("1900", "1941", "300") only when the sign quotes
  it, or it is the only number on its line and is not a date, a price or shaped
  like a showtime ("730"), unless a rating sits next to it ("300 R").
- Under **Tune our guesses**, each line can be pinned to another candidate or to
  any film found by search ("SABRINA 1954": a trailing year narrows the search),
  marked "Not a film", or have a misread rating or date switched off.

## Dating

- Each candidate film adds a probability curve over the photo month: a short
  window before release (larger when the line says "coming", "opens" or
  "starts"), a peak in the first months after release, and a tail for
  second-run and small-town theaters.
- The tail is shorter for recent films and for films that never went wide.
  Platform releases peak at their wide date.
- Each later US re-release adds another peak; wide re-releases weigh more than
  limited or anniversary screenings. A small allowance covers revivals.
- Each line is a mixture of its candidates plus a "not a film" option, and the
  lines are multiplied together.

## Cues

- Rating codes bound the date: PG-13 exists from July 1984, NC-17 from 1990,
  GP 1970–72, M 1968–70.
- A weekday with a date ("OPENS FRIDAY JUNE 1") limits the photo to the few
  months before (or just after) a year in which that date fell on that weekday,
  about one year in seven.
- The optional date slider (1910 to the current year) adds what you already
  know. Years outside it keep 2% weight, so a strong match on the sign can still
  win; the page says so when most of the probability lands outside your range.

## How accurate is it?

It was tested on marquee photos from [yesterdays.today](https://yesterdays.today/),
whose dates come from the photographers. The sign text was typed in by hand.

| Test set | Photos | Photo year inside the 90% range | Median width of the main range |
|---|---|---|---|
| Photos tagged "marquee" | 26 | 92% | 11 months |
| Other theater photos, transcribed without seeing the dates | 199 | 79% | 9 months |

Across both sets, setting the date slider to the right decade raises the share
of photos whose year is inside the 90% range from 82% to 87%.

## Limits

- **Missing films.** Adult films are excluded, so marquees of adult theaters
  (common in 1970s photos) can't be matched. Films with no US release on TMDB,
  such as Spanish-language films shown in border towns, are mostly missing.
  Films with fewer than 3 TMDB votes are left out.
- **Re-releases.** TMDB misses many theatrical reissues, especially before 1990.
  [`data/rereleases.json`](data/rereleases.json) adds the best-known ones
  (Star Wars, Disney reissues); add more there.
- **Revivals and late runs.** A film still showing years after release is scored
  as if the photo were taken near its release. Among the test photos from the
  1970s and 80s, roughly one marquee in ten showed a film five or more years old.
- **Ordinary words.** A line that is one ordinary word which is also a film title
  ("HERE SOON", "OPEN", "MAMA") is read as that film. Mark it "Not a film".
- **Regional dates.** TMDB's US date is sometimes later than when a small film
  actually played regionally (e.g. *The Moneytree*, listed for April 1992).
- **Size.** The film data is about 2.7 MB to download for about 69,000 films, and
  indexing it takes about a second and a few hundred MB of memory, so older
  phones may struggle.

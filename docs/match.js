// Core logic for "when is this marquee": title matching + date posterior.
// Pure ES module, no dependencies; used by the site and by eval/run_eval.mjs (Node).

// ---------------------------------------------------------------------------
// Time grid: months since 1900-01.
export const GRID_START_YEAR = 1900;
export const monthIndex = (y, m) => (y - GRID_START_YEAR) * 12 + (m - 1);
export const monthLabel = (i) => {
  const y = GRID_START_YEAR + Math.floor(i / 12);
  const m = (i % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
};
const ymdToMonth = (n) => monthIndex(Math.floor(n / 10000), Math.floor(n / 100) % 100);

// Lag model: probability mass by month offset k = photoMonth - releaseMonth.
// Tuned by eval/run_eval.mjs; exported so calibration can override.
export const LAG = {
  pre: [0.004, 0.006, 0.01],    // k = -3, -2, -1 (no "coming soon" cue)
  preComing: [0.12, 0.25, 0.4], // k = -3, -2, -1 when the line says coming/opens/starts
  first: [0.3, 0.22, 0.12],     // k = 0, 1, 2
  decay: 0.82,                  // geometric decay per month from k = 3
  decayMonths: 36,
  revivalFloor: 0.00008,        // per month after decayMonths (revivals, re-runs): ~4% total over 40 years
  reReleaseWeight: 0.5,         // relative weight of later US wide re-release dates
  limitedReReleaseWeight: 0.2,  // ... and of later limited ones (anniversary screenings)
  primaryPre: 0.03,             // extra pre-mass per month (k=-6..-1) when only a primary date is known
  // Per-film run profiles: how fast a film left theaters (monthly decay from k = 3, and
  // the month after which only the revival floor remains). Chosen by release era and
  // breadth; see runProfile().
  runs: {
    limitedOnly: { decay: 0.6, months: 12 },  // never went wide (from limitedFrom on)
    limitedFrom: 1990,
    platformOpeningWeight: 0.3,               // limited opening before a wide date
    reRelease: { decay: 0.6, months: 12 },    // reissues played a few weeks
    eras: [                                    // wide releases, by first US date
      { until: 1950, decay: 0.86, months: 48 },  // run-zone-clearance era: long subsequent runs
      { until: 1980, decay: 0.84, months: 36 },  // neighborhood houses, drive-ins
      { until: 1995, decay: 0.8, months: 30 },   // multiplexes, home video
      { until: 9999, decay: 0.72, months: 24 },  // saturation releases, short video window
    ],
  },
};

// ---------------------------------------------------------------------------
// Text normalisation.
const ROMAN = { II: "2", III: "3", IV: "4", VI: "6", VII: "7", VIII: "8", IX: "9" };
const STOP = new Set(["THE", "A", "AN", "OF", "AND", "IN", "TO", "ON", "AT", "FOR", "WITH"]);
// Words common on marquees that are not part of the film title.
const NOISE = new Set(
  (
    "RATED G PG R X PG13 NC17 GP M NOW SHOWING PLAYING COMING SOON STARTS START OPENS OPENING NEXT " +
    "HELD OVER EXTENDED ENGAGEMENT EXCLUSIVE SHOWS SHOW SHOWTIMES TIMES NIGHTLY DAILY MATINEE MATINEES MAT MATS " +
    "SUN SUNDAY MON MONDAY TUE TUES TUESDAY WED WEDNESDAY THU THUR THURS THURSDAY FRI FRIDAY SAT SATURDAY " +
    "JAN JANUARY FEB FEBRUARY MAR MARCH APR APRIL MAY JUN JUNE JUL JULY AUG AUGUST SEP SEPT SEPTEMBER OCT OCTOBER NOV NOVEMBER DEC DECEMBER " +
    "AM PM ONLY ALSO PLUS FEATURE CO HIT DOUBLE DOLBY STEREO THX DIGITAL SURROUND SOUND IMAX 3D " +
    "ADULTS KIDS CHILDREN ADMISSION ALL SEATS SEAT CENTS BARGAIN TWILIGHT SPECIAL SNEAK PREVIEW PREMIERE " +
    "WEEK WEEKS 2ND 3RD 4TH LAST DAYS DAY TONIGHT TODAY TOMORROW EVERY EVE EVES CLOSED SORRY " +
    "STARRING STARS IN AND WITH AS FROM PRODUCTIONS PRESENTS " +
    "SHOWTIME MOVIE MOVIES HOTLINE THEATRE THEATER THEATRES THEATERS CINEMA CINEMAS ENTRANCE CALL PHONE INFO"
  ).split(" ")
);
const COMING_RE = /\b(COMING|SOON|STARTS?|OPENS?|OPENING|NEXT|SNEAK|PREVIEW)\b/;

export function normalize(s) {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/['’`]/g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

export function tokens(s) {
  const n = normalize(s);
  if (!n) return [];
  return n.split(" ").map((t) => ROMAN[t] || (t === "PT" ? "PART" : t));
}

function editDistance1(a, b) {
  // true if Damerau-Levenshtein(a, b) <= 1
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // substitution
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // transposition
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const deletes1 = (t) => {
  const out = [];
  for (let i = 0; i < t.length; i++) out.push(t.slice(0, i) + t.slice(i + 1));
  return out;
};

// Numbers on the sign that may be a film's title ("1900", "1941", "300"). Marquees are
// full of numbers that are not titles (showtimes, prices, dates, phone numbers), so a
// number counts only when the sign gives a reason to read it as one:
//   - it is in quotes, which only titles get; or
//   - it is the only number on the line, not part of a date ("DEC 19") or a price
//     ("$3"), and either not shaped like a showtime or next to a rating ("300 R").
// A showtime shape is one digit ("7"), or three or four digits reading 1:00-12:59 ("730").
const isTimeLike = (n) => /^\d$/.test(n) || (/^\d{3,4}$/.test(n) && +n.slice(0, -2) >= 1 && +n.slice(0, -2) <= 12 && +n.slice(-2) <= 59);
export function numberTitles(raw) {
  const out = new Set();
  // The 13 of PG-13 and the 17 of NC-17 are not numbers on the sign.
  const toks = tokens(raw.replace(/\b(?:PG|NC)\s*-?\s*1[37]\b/gi, " "));
  for (const m of raw.matchAll(/["“”]\s*([0-9][0-9 :/.½-]*?)\s*["“”]/g))
    for (const t of tokens(m[1])) if (/^\d+$/.test(t)) out.add(t);
  const nums = toks.filter((t) => /^\d+$/.test(t));
  if (nums.length !== 1) return out; // several numbers: showtimes, prices, phone numbers
  const n = nums[0];
  if (n.startsWith("0")) return out;
  const prev = toks[toks.indexOf(n) - 1] || "";
  if (MONTHS[prev.slice(0, 3)] || WEEKDAYS[prev.slice(0, 3)]) return out; // "DEC 19", "FRI 19"
  const up = raw.toUpperCase();
  if (new RegExp(`\\$\\s*${n}\\b|\\b${n}\\s*(¢|CENTS?\\b|AM\\b|PM\\b|A\\.M|P\\.M)`).test(up)) return out;
  if (!isTimeLike(n) || ratingOf(raw)) out.add(n);
  return out;
}

// ---------------------------------------------------------------------------
// Index.
export class FilmIndex {
  constructor(data) {
    // v2 (scripts/build_dataset.py compact()): data.names is a shared cast-name table and
    //   data.films holds [id, title, altTitles[], dates[yyyymmddT], cert, votes, castIndexes[], part?]
    // v1: [id, title, altTitles[], dates[[yyyymmdd, type]], cert, votes, cast[], runtime, part?]
    const v2 = data.v >= 2;
    const date = v2 ? (n) => [Math.floor(n / 10), n % 10] : (pair) => pair;
    this.films = data.films.map((f) => ({
      id: f[0],
      title: f[1],
      alt: f[2] || [],
      dates: (f[3] || []).map((x) => {
        const [d, t] = date(x);
        return { ymd: d, type: t, month: ymdToMonth(d) };
      }),
      cert: f[4] || "",
      votes: f[5] || 0,
      cast: v2 ? (f[6] || []).map((i) => data.names[i]) : f[6] || [],
      part: (v2 ? f[7] : f[8]) || 0, // position within a TMDB collection (sequel number), 0 if none
    }));
    this.postings = new Map(); // token -> Int32 film indexes
    this.df = new Map();
    this.castPost = new Map(); // cast surname token -> film indexes
    const post = new Map();
    this.films.forEach((film, fi) => {
      const names = [film.title, ...film.alt];
      const seen = new Set();
      film.variants = names.map((name) => {
        const toks = tokens(name);
        const main = name.split(/:| - /)[0];
        return { toks, mainLen: tokens(main).length };
      });
      for (const v of film.variants)
        for (const t of v.toks) {
          if (seen.has(t)) continue;
          seen.add(t);
          if (!post.has(t)) post.set(t, []);
          post.get(t).push(fi);
        }
      film.castKeys = film.cast
        .map((n) => tokens(n).pop())
        .filter((t) => t && t.length >= 4);
      film.castToks = film.cast.map((n) => tokens(n)).filter((t) => t.length >= 2);
      for (const ct of film.castToks) {
        const last = ct[ct.length - 1];
        if (!this.castPost.has(last)) this.castPost.set(last, []);
        this.castPost.get(last).push(fi);
      }
    });
    this.N = this.films.length;
    for (const [t, arr] of post) {
      this.postings.set(t, arr);
      this.df.set(t, arr.length);
    }
    // deletes-1 index over the vocabulary for fuzzy lookup
    this.del = new Map();
    for (const t of this.postings.keys()) {
      if (t.length < 4) continue;
      for (const d of deletes1(t)) {
        if (!this.del.has(d)) this.del.set(d, []);
        this.del.get(d).push(t);
      }
    }
  }

  weight(t) {
    if (STOP.has(t)) return 0.2;
    const df = this.df.get(t) || 1;
    return Math.max(0.5, Math.log(this.N / df));
  }

  // Marquee letters get run together ("STARTREK") or split ("DREAM CATCHER").
  // Add the split / joined forms when they are known title words.
  // Returns the repaired token list; tokens in .joinedParts are ignored for precision.
  repairTokens(toks) {
    const out = [];
    for (const t of toks) {
      let split = null;
      if (t.length >= 6 && !this.postings.has(t) && !/\d/.test(t)) {
        for (let i = 3; i <= t.length - 3 && !split; i++) {
          const a = t.slice(0, i), b = t.slice(i);
          if (this.postings.has(a) && this.postings.has(b)) split = [a, b];
        }
      }
      out.push(...(split || [t]));
    }
    out.joinedParts = new Set();
    out.joinedTokens = new Set(); // the added joined forms
    out.partOf = new Map(); // part -> its joined form
    const n = out.length;
    for (let i = 0; i + 1 < n; i++) {
      const j = out[i] + out[i + 1];
      if (out[i].length >= 3 && out[i + 1].length >= 3 && this.postings.has(j)) {
        out.push(j);
        out.joinedParts.add(out[i]).add(out[i + 1]).add(j);
        out.joinedTokens.add(j);
        out.partOf.set(out[i], j).set(out[i + 1], j);
      }
    }
    return out;
  }

  // Vocabulary tokens within edit distance 1 of t (excluding t itself).
  fuzzy(t) {
    if (t.length < 4 || /^\d+$/.test(t)) return [];
    const cands = new Set();
    for (const d of [t, ...deletes1(t)]) {
      for (const v of this.del.get(d) || []) cands.add(v);
      if (this.postings.has(d) && d.length >= 4) cands.add(d);
    }
    cands.delete(t);
    return [...cands].filter((v) => editDistance1(t, v));
  }

  // Score one film variant against line tokens. Returns similarity in [0, 1].
  scoreVariant(v, lineToks, lineSet, fuzzyMap, part = 0) {
    const { toks, mainLen } = v;
    if (!toks.length) return 0;
    let totalW = 0, matchedW = 0;
    const matchedFlags = [];
    for (const t of toks) {
      const w = this.weight(t);
      totalW += w;
      let m = 0;
      if (lineSet.has(t)) m = 1;
      else if (fuzzyMap.has(t)) m = 0.8;
      matchedW += w * m;
      matchedFlags.push(m > 0);
    }
    // At least one real title word must match: a film called "G" or "Showtime" is not
    // evidence when the sign says "RATED G" or "SHOWTIME 8 PM".
    const numOK = lineToks.numTitle || new Set();
    const words = new Set(toks.filter((t, i) => matchedFlags[i] && !NOISE.has(t) && !STOP.has(t) && (!/^\d+$/.test(t) || numOK.has(t)))).size;
    this.lastWords = words;
    if (!words) return 0;
    let recall = matchedW / totalW;
    // Marquees often abbreviate: credit a fully matched leading run of the title.
    let run = 0;
    while (run < toks.length && matchedFlags[run]) run++;
    const runContent = toks.slice(0, run).filter((t) => !STOP.has(t)).length;
    if (run >= mainLen && mainLen < toks.length && runContent >= 1) recall = Math.max(recall, 0.8);
    else if (runContent >= 2) recall = Math.max(recall, 0.6);
    // "HARRY POTTER 3": franchise prefix plus the film's number within its collection.
    if (part && runContent >= 1 && run < toks.length && lineSet.has(String(part))) recall = Math.max(recall, 0.9);
    // Precision: share of meaningful line tokens explained by the title.
    const titleSet = new Set(toks);
    let content = 0, explained = 0;
    // A joined form ("ROBINHOOD" from "ROBIN HOOD") stands for its parts, so the same words
    // are not counted twice: skip the joined form unless the title uses it, and skip the
    // parts only when the title uses the joined form instead.
    const joinedToks = lineToks.joinedTokens || new Set();
    const partOf = lineToks.partOf || new Map();
    for (const t of lineToks) {
      const inTitle = titleSet.has(t) || (fuzzyMap.get(t) && fuzzyMap.get(t).some((x) => titleSet.has(x)));
      if (!inTitle && (joinedToks.has(t) || titleSet.has(partOf.get(t)))) continue;
      if (!inTitle && (NOISE.has(t) || /^\d{1,2}$/.test(t) || /^\d{3,4}$/.test(t) && +t < 1300)) continue;
      content++;
      if (inTitle) explained++;
    }
    const prec = content ? explained / content : 0;
    return recall * (0.4 + 0.6 * prec);
  }

  // Candidate films for one marquee line.
  // numbers: read every number as a possible title (a typed search, not a sign).
  search(line, { limit = 15, minSim = 0.35, numbers = false } = {}) {
    const lineToks = this.repairTokens(tokens(line));
    lineToks.numTitle = numbers ? new Set(lineToks.filter((t) => /^\d+$/.test(t))) : numberTitles(line);
    // A line with nothing but marquee boilerplate, numbers and stop words names no film,
    // unless one of its numbers reads as a title.
    if (!lineToks.numTitle.size && !lineToks.some((t) => !NOISE.has(t) && !STOP.has(t) && !/^\d+$/.test(t))) return [];
    const lineSet = new Set(lineToks);
    // fuzzyMap: vocab token -> line tokens it is a fuzzy match for (and reverse for precision)
    const fuzzyMap = new Map();
    for (const t of lineToks) {
      if (this.postings.has(t) && (this.df.get(t) || 0) > 2) continue;
      for (const v of this.fuzzy(t)) {
        if (!fuzzyMap.has(v)) fuzzyMap.set(v, []);
        fuzzyMap.get(v).push(t);
        if (!fuzzyMap.has(t)) fuzzyMap.set(t, []);
        fuzzyMap.get(t).push(v);
      }
    }
    const acc = new Map();
    const add = (tok, w) => {
      const p = this.postings.get(tok);
      if (!p) return;
      for (const fi of p) acc.set(fi, (acc.get(fi) || 0) + w);
    };
    for (const t of lineSet) if (!STOP.has(t) && !NOISE.has(t)) add(t, this.weight(t));
    for (const t of lineSet) if (NOISE.has(t)) add(t, this.weight(t) * 0.3);
    for (const [v, src] of fuzzyMap) if (!lineSet.has(v) && src.length) add(v, this.weight(v) * 0.8);
    const pre = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 400);
    const out = [];
    for (const [fi] of pre) {
      const film = this.films[fi];
      let best = 0, words = 0;
      for (const v of film.variants) {
        const s = this.scoreVariant(v, lineToks, lineSet, fuzzyMap, film.part);
        if (s > best) [best, words] = [s, this.lastWords];
      }
      if (best >= minSim) out.push({ fi, film, sim: best, words });
    }
    // Lines naming an actor ("BARBRA STREISAND"): that actor's films are candidates.
    const content = lineToks.filter((t) => !NOISE.has(t) && !STOP.has(t) && !/^\d+$/.test(t) && !(lineToks.joinedParts || new Set()).has(t));
    const have = new Map(out.map((c) => [c.fi, c]));
    for (const t of lineSet) {
      for (const fi of this.castPost.get(t) || []) {
        const film = this.films[fi];
        const name = film.castToks.find((ct) => ct[ct.length - 1] === t && ct.every((x) => lineSet.has(x)));
        if (!name) continue;
        const sim = 0.72 * Math.sqrt(Math.min(1, name.length / Math.max(1, content.length)));
        const prev = have.get(fi);
        if (prev) {
          prev.castLine = true;
          prev.sim = Math.max(prev.sim, sim);
        } else if (sim >= minSim) {
          const c = { fi, film, sim, castLine: true };
          have.set(fi, c);
          out.push(c);
        }
      }
    }
    out.sort((a, b) => b.sim - a.sim || b.film.votes - a.film.votes);
    return out.slice(0, limit * 3);
  }
}

// ---------------------------------------------------------------------------
// Cues from the whole marquee text.
const WEEKDAYS = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

export function detectCues(text) {
  const up = text.toUpperCase();
  const lineOf = (pos) => (up.slice(0, pos).match(/\n/g) || []).length;
  const cues = [];
  // One cue per rating code, remembering every line it appears on. `key` names the cue
  // so the user can switch it off ("not a rating").
  const rating = (re, cue) => {
    const lines = [];
    let m;
    while ((m = re.exec(up))) if (!lines.includes(lineOf(m.index))) lines.push(lineOf(m.index));
    if (lines.length) cues.push({ kind: "rating", key: `rating:${cue.code}`, lines, ...cue });
  };
  rating(/\bPG\s*-?\s*13\b/g, { code: "PG-13", from: monthIndex(1984, 7) });
  rating(/\bNC\s*-?\s*17\b/g, { code: "NC-17", from: monthIndex(1990, 9) });
  rating(/\bRATED\s+GP\b|\(GP\)|\bGP\b(?=\s*$)/gm, { code: "GP", from: monthIndex(1970, 1), to: monthIndex(1972, 2) });
  rating(/\bRATED\s+M\b|\(M\)/g, { code: "M", from: monthIndex(1968, 11), to: monthIndex(1970, 2) });
  rating(/\bPG\b(?!\s*-?\s*13)/g, { code: "PG", from: monthIndex(1972, 2) });
  // Weekday + month + day, e.g. "FRIDAY JUNE 1", "FRI 6/1"
  const wd = "(SUN|MON|TUE|WED|THU|FRI|SAT)[A-Z]*\\.?,?\\s+";
  const re1 = new RegExp(wd + "(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\\.?\\s+(\\d{1,2})\\b", "g");
  const re2 = new RegExp(wd + "(\\d{1,2})\\s*[/.-]\\s*(\\d{1,2})\\b", "g");
  const weekday = (m, month, day) => {
    const t = m[0].trim().replace(/\s+/g, " ");
    cues.push({ kind: "weekday", key: `weekday:${t}`, lines: [lineOf(m.index)], weekday: WEEKDAYS[m[1]], month, day, text: t });
  };
  let m;
  while ((m = re1.exec(up))) weekday(m, MONTHS[m[2]], +m[3]);
  while ((m = re2.exec(up))) {
    const mo = +m[2], d = +m[3];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) weekday(m, mo, d);
  }
  return cues;
}

// Weight by months from the photo to the date on the sign: signs announce dates up to a
// few months ahead, and may stay up a few weeks after.
const WEEKDAY_LEAD = { "-1": 0.3, 0: 1, 1: 1, 2: 0.6, 3: 0.3 };
const WEEKDAY_MISS = 0.02;

function cueFactor(cue, i) {
  const y = GRID_START_YEAR + Math.floor(i / 12);
  const mo = (i % 12) + 1;
  if (cue.kind === "rating") {
    const ok = i >= cue.from && (cue.to === undefined || i <= cue.to + 3);
    return ok ? 1 : 0.02;
  }
  if (cue.kind === "weekday") {
    // "OPENS FRIDAY DEC 19": the photo was taken shortly before (or just after) a Dec 19
    // that fell on a Friday. That date falls on any given weekday only about one year in
    // seven, so this is a strong cue. Months near no such date keep a small weight, as
    // for ratings, in case the sign or its reading is wrong.
    const ok = (yy) => new Date(Date.UTC(yy, cue.month - 1, cue.day)).getUTCDay() === cue.weekday;
    let best = WEEKDAY_MISS;
    for (const yy of [y - 1, y, y + 1]) {
      const ahead = (yy - y) * 12 + (cue.month - mo); // months from the photo to the date
      const w = WEEKDAY_LEAD[ahead];
      if (w && ok(yy)) best = Math.max(best, w);
    }
    return best;
  }
  return 1;
}

// ---------------------------------------------------------------------------
// Date model.
function lagMass(k, { coming, primaryOnly, run = { decay: LAG.decay, months: LAG.decayMonths } }) {
  if (k < -6) return 0;
  if (k < 0) {
    let p = primaryOnly ? LAG.primaryPre : 0;
    if (k >= -3) p += (coming ? LAG.preComing : LAG.pre)[k + 3];
    return p;
  }
  if (k < 3) return LAG.first[k] * (coming ? 0.6 : 1);
  if (k <= run.months) return LAG.first[2] * Math.pow(run.decay, k - 2) * (coming ? 0.3 : 1);
  return LAG.revivalFloor;
}

// How long a film's run lasted, from what we know about it.
// TMDB's limited/wide labels are unreliable before about 1990, so older limited-only
// films get their era's profile.
function runProfile(film, th, primaryOnly) {
  if (primaryOnly) return { decay: LAG.decay, months: LAG.decayMonths };
  const y = Math.floor(th[0].ymd / 10000);
  if (!th.some((d) => d.type === 3) && y >= LAG.runs.limitedFrom) return LAG.runs.limitedOnly;
  return LAG.runs.eras.find((e) => y < e.until);
}

// p(photo month | film) over the grid, normalised.
export function filmTimeDensity(film, nBins, { coming = false } = {}) {
  const out = new Float64Array(nBins);
  const th = film.dates.filter((d) => d.type === 2 || d.type === 3).sort((a, b) => a.month - b.month);
  const primaryOnly = th.length === 0;
  const comps = [];
  const base = primaryOnly ? film.dates[0] : th[0];
  if (!base) return null;
  // Platform release: a limited opening, then wide within six months ("CHICAGO": Dec 27
  // limited, Jan 24 wide). The run peaks at the wide date; the opening weighs less.
  const wide = th.find((d) => d.type === 3);
  const gap = wide ? wide.month - base.month : 0;
  if (base.type === 2 && gap >= 1 && gap <= 6) {
    comps.push({ m: base.month, w: LAG.runs.platformOpeningWeight, run: LAG.runs.limitedOnly });
    comps.push({ m: wide.month, w: 1, run: runProfile(film, th, primaryOnly) });
  } else {
    comps.push({ m: base.month, w: 1, run: runProfile(film, th, primaryOnly) });
  }
  // Later releases more than a year after the first: wide re-releases (TMDB or the
  // curated list in data/rereleases.json) and, at lower weight, limited ones such as
  // anniversary screenings. Dates within 6 months of the previous component are one run.
  for (const d of th) {
    if (d.month - base.month <= 12) continue;
    const w = d.type === 3 ? LAG.reReleaseWeight : LAG.limitedReReleaseWeight;
    const prev = comps[comps.length - 1];
    if (prev !== comps[0] && d.month - prev.m < 6) prev.w = Math.max(prev.w, w);
    else comps.push({ m: d.month, w, run: LAG.runs.reRelease });
  }
  for (const c of comps) {
    let s = 0;
    const tmp = new Float64Array(nBins);
    for (let i = Math.max(0, c.m - 6); i < nBins; i++) {
      tmp[i] = lagMass(i - c.m, { coming, primaryOnly, run: c.run });
      s += tmp[i];
    }
    if (s > 0) for (let i = 0; i < nBins; i++) out[i] += (c.w * tmp[i]) / s;
  }
  let s = 0;
  for (let i = 0; i < nBins; i++) s += out[i];
  for (let i = 0; i < nBins; i++) out[i] = out[i] / s + 1e-9;
  return out;
}

const prior = (film) => 0.2 + Math.log10(1 + film.votes);
// 0.6 for a film nobody has voted on, 1.0 from ~1,000 TMDB votes up.
const fame = (film) => Math.min(1, 0.6 + 0.4 * (Math.log10(1 + film.votes) / 3));

const SIM_EXP = 6; // how sharply better text matches win over popular near-misses

// Probability that a line names none of its candidates, from the best similarity.
// Weak matches must stay close to "no evidence", or coincidental titles pull the date.
export const NONE_CURVE = [[0.5, 0.97], [0.6, 0.75], [0.7, 0.35], [0.85, 0.03]];
function noneProb(best) {
  const c = NONE_CURVE;
  if (best <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (best <= c[i][0]) {
      const [x0, y0] = c[i - 1], [x1, y1] = c[i];
      return y0 + ((best - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return c[c.length - 1][1];
}

// ---------------------------------------------------------------------------
// Main entry point.
// overrides: { ["line.segment"]: { text, pin: filmId } | { text, ignore: true } }
export const RANGE_OUTSIDE = 0.02; // weight of a month outside the user's date range
export function analyze(index, text, { overrides = {}, endYear = new Date().getUTCFullYear() + 1, cues: cueOverride, range, ignoreCues = [] } = {}) {
  const nBins = monthIndex(endYear, 12) + 1;
  const lines = text.split(/\r?\n/).map((s) => s.trim());
  const allToks = new Set(tokens(text));
  // ignoreCues: cue keys the user marked as misread ("not a rating", "not a date").
  const cues = (cueOverride || detectCues(text)).map((c) => ({ ...c, ignored: ignoreCues.includes(c.key) }));
  const ignoredRatings = new Set(cues.filter((c) => c.ignored && c.kind === "rating").map((c) => normRating(c.code)));
  const logPost = new Float64Array(nBins);
  const U = 1 / nBins;
  const lineResults = [];

  let segments = [];
  lines.forEach((line, ln) => {
    if (!line) return;
    const coming = COMING_RE.test(line.toUpperCase());
    splitSegments(line).forEach((seg, si) => segments.push({ seg, ln, si, coming }));
  });
  segments = mergeWrappedTitles(index, segments);
  // A rating on the segment itself, or on a following line that holds nothing else ("RATED PG").
  // Likewise "STARTS FRIDAY" on its own line under a title marks that title as coming.
  segments.forEach((s, i) => {
    s.rating = ratingOf(s.seg);
    const next = segments[i + 1];
    if (next && !hasTitleWords(next.seg)) {
      if (!s.rating) s.rating = ratingOf(next.seg);
      if (next.coming) s.coming = true;
    }
    // A code the user says is not a rating should not favour films with that rating either.
    if (ignoredRatings.has(s.rating)) s.rating = "";
  });

  segments.forEach(({ seg: line, ln, si, coming, rating, merged }) => {
    const key = `${ln}.${si}`;
    let ov = overrides[key] || {};
    if (ov.text !== undefined && ov.text !== line) ov = {}; // stale: the line was edited
    let cands = index.search(line);
    if (ov.pin !== undefined) {
      const fi = index.films.findIndex((f) => f.id === ov.pin);
      if (fi >= 0) cands = [{ fi, film: index.films[fi], sim: 1, pinned: true }];
    }
    const lr = { key, lineNo: ln, text: line, merged: !!merged, coming, rating, candidates: [], pNone: 1, ignored: !!ov.ignore };
    lineResults.push(lr);
    if (ov.ignore || !cands.length) return;
    // Weight candidates: similarity^4 * popularity * cast evidence * rating agreement.
    const lineTokArr = tokens(line);
    for (const c of cands) {
      const castHit = c.film.castKeys.some((k) => allToks.has(k) && !lineTokArr.includes(k));
      c.castHit = castHit;
      let rate = 1;
      if (rating && c.film.cert) {
        c.ratingMatch = normRating(c.film.cert) === rating;
        rate = c.ratingMatch ? 2 : 0.3;
      }
      c.w = Math.pow(c.sim, SIM_EXP) * prior(c.film) * (castHit ? 4 : 1) * rate;
    }
    // A strong multi-word match explains the line; titles sharing a word or two with it
    // ("THE FATHER" against "LIES MY FATHER TOLD ME") are then not real alternatives.
    const strong = cands.filter((c) => !c.castLine && c.sim >= 0.9 && (c.words || 0) >= 2);
    if (strong.length) {
      const top = Math.max(...strong.map((c) => c.sim));
      cands = cands.filter((c) => c.sim >= top - 0.3 || c.castHit);
    }
    cands.sort((a, b) => b.w - a.w);
    cands = cands.slice(0, 15);
    const W = cands.reduce((s, c) => s + c.w, 0);
    // Evidence strength: an exact match on an obscure film ("TAPES", "COWBOY") is weak,
    // because ordinary sign words collide with obscure titles all the time. A match on
    // three or more title words is specific enough to count whatever the film's fame.
    const famed = (c) => (c.castHit || c.ratingMatch || (c.words || 0) >= 3 ? 1 : fame(c.film));
    const best = Math.max(...cands.map((c) => c.sim * famed(c)));
    const pNone = ov.pin !== undefined ? 0 : noneProb(best);
    lr.pNone = pNone;
    const mix = new Float64Array(nBins).fill(pNone * U);
    for (const c of cands) {
      c.p = c.w / W;
      c.dens = filmTimeDensity(c.film, nBins, { coming });
      if (!c.dens) continue;
      for (let i = 0; i < nBins; i++) mix[i] += (1 - pNone) * c.p * c.dens[i];
    }
    for (let i = 0; i < nBins; i++) logPost[i] += Math.log(mix[i]);
    lr.candidates = cands;
  });

  for (const cue of cues) if (!cue.ignored) for (let i = 0; i < nBins; i++) logPost[i] += Math.log(cueFactor(cue, i));

  // The user's own rough idea of the date ("after 1950, before 1970"), as month indexes.
  // Months outside keep a little weight, so strong sign evidence can still overrule a wrong guess.
  if (range && (range.from != null || range.to != null)) {
    const lo = range.from ?? 0, hi = range.to ?? nBins - 1, out = Math.log(RANGE_OUTSIDE);
    for (let i = 0; i < nBins; i++) if (i < lo || i > hi) logPost[i] += out;
  }

  // Normalise.
  let mx = -Infinity;
  for (const v of logPost) mx = Math.max(mx, v);
  const post = new Float64Array(nBins);
  let s = 0;
  for (let i = 0; i < nBins; i++) s += post[i] = Math.exp(logPost[i] - mx);
  for (let i = 0; i < nBins; i++) post[i] /= s;

  let map = 0;
  for (let i = 1; i < nBins; i++) if (post[i] > post[map]) map = i;

  // Per-line explanation at the MAP month.
  for (const lr of lineResults) {
    for (const c of lr.candidates) c.atMap = c.dens ? c.p * c.dens[map] : 0;
    const tot = lr.candidates.reduce((a, c) => a + c.atMap, 0) * (1 - lr.pNone) + lr.pNone * U;
    for (const c of lr.candidates) c.share = tot > 0 ? ((1 - lr.pNone) * c.atMap) / tot : 0;
    lr.candidates.sort((a, b) => b.share - a.share || b.w - a.w);
    lr.noneShare = tot > 0 ? (lr.pNone * U) / tot : 1;
    for (const c of lr.candidates) delete c.dens;
  }

  const informative = lineResults.some((lr) => lr.candidates.length && !lr.ignored) || cues.some((c) => !c.ignored);
  return {
    nBins,
    posterior: post,
    map,
    hpd50: hpd(post, 0.5),
    hpd90: hpd(post, 0.9),
    lines: lineResults,
    cues,
    informative,
  };
}

const normRating = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
function ratingOf(s) {
  const m = s.toUpperCase().match(/\b(PG\s*-?\s*13|NC\s*-?\s*17|PG|GP|G|R|X)\b(?![.'])/);
  return m ? normRating(m[1]) : "";
}
const hasTitleWords = (s) => tokens(s).some((t) => t.length >= 2 && !NOISE.has(t) && !STOP.has(t) && !/^\d+$/.test(t));

// Marquees wrap long titles over two or three lines ("CHEECH & CHONGS" / "NEXT MOVIE").
// Merge neighbours when the joined text matches a title that uses words from both.
function mergeWrappedTitles(index, segs) {
  const best = (text) => {
    const c = index.search(text, { limit: 5 })[0];
    return c ? c : { sim: 0 };
  };
  const out = [];
  for (const s of segs) {
    const prev = out[out.length - 1];
    const bothWords = prev && hasTitleWords(prev.seg) && hasTitleWords(s.seg);
    if (prev && (hasTitleWords(prev.seg) || hasTitleWords(s.seg)) && tokens(s.seg).length && (prev.mergedCount || 1) < 3) {
      const joinedText = `${prev.seg} ${s.seg}`;
      const j = best(joinedText);
      if (j.sim >= 0.85) {
        const titleToks = new Set(j.film.variants.flatMap((v) => v.toks));
        const uses = (t) => tokens(t).some((x) => titleToks.has(x) && !STOP.has(x));
        const a = best(prev.seg), b = best(s.seg);
        // Joining a line of only boilerplate words ("NEXT MOVIE") must clearly improve the match.
        const margin = bothWords ? -0.05 : 0.15;
        if (uses(prev.seg) && uses(s.seg) && j.sim >= Math.max(a.sim, b.sim) + margin) {
          prev.seg = joinedText;
          prev.merged = true;
          prev.mergedCount = (prev.mergedCount || 1) + 1;
          prev.coming = prev.coming || s.coming;
          continue;
        }
      }
    }
    out.push({ ...s });
  }
  return out;
}

// Split a sign line into film segments at rating codes ("WILLARD PG-13 PIGLET'S BIG MOVIE G").
// Only splits when at least two pieces contain title words.
const RATING_SPLIT = /\b(?:PG\s*-?\s*13|NC\s*-?\s*17|PG|GP|G|R|X)\b(?![.'])/g;
export function splitSegments(line) {
  const up = line.toUpperCase();
  const parts = [];
  let last = 0, m;
  RATING_SPLIT.lastIndex = 0;
  while ((m = RATING_SPLIT.exec(up))) {
    const end = m.index + m[0].length;
    parts.push(line.slice(last, end));
    last = end;
  }
  parts.push(line.slice(last));
  const hasWords = hasTitleWords;
  const content = parts.filter(hasWords);
  if (content.length < 2) return [line];
  // Attach word-less pieces (e.g. a lone rating) to the previous segment.
  const out = [];
  for (const p of parts) {
    if (hasWords(p) || !out.length) out.push(p);
    else out[out.length - 1] += p;
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

// Highest-posterior-density region as merged [from, to] month segments.
export function hpd(post, mass, gap = 2) {
  const idx = [...post.keys()].sort((a, b) => post[b] - post[a]);
  const sel = [];
  let acc = 0;
  for (const i of idx) {
    sel.push(i);
    acc += post[i];
    if (acc >= mass) break;
  }
  sel.sort((a, b) => a - b);
  const segs = [];
  for (const i of sel) {
    const last = segs[segs.length - 1];
    if (last && i - last[1] <= gap + 1) last[1] = i;
    else segs.push([i, i]);
  }
  return segs.map(([a, b]) => {
    let m = 0;
    for (let i = a; i <= b; i++) m += post[i];
    return { from: a, to: b, mass: m };
  });
}

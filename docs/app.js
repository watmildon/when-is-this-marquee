import { FilmIndex, analyze, monthIndex, GRID_START_YEAR } from "./match.js";

const $ = (id) => document.getElementById(id);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtMonth = (i) => `${MONTHS[i % 12]} ${GRID_START_YEAR + Math.floor(i / 12)}`;
const fmtYmd = (n) => `${MONTHS[(Math.floor(n / 100) % 100) - 1]} ${n % 100}, ${Math.floor(n / 10000)}`;
const TYPE = { 0: "primary release (no US date on TMDB)", 1: "US premiere", 2: "US limited", 3: "US theatrical" };

// Made-up marquees, short enough to show whole on a button, each showing something the
// reader picks up: a double bill, a rating that bounds the date (PG-13 from July 1984),
// a title wrapped over two lines, an older bill, and a weekday with a date.
const EXAMPLES = [
  "STAR WARS PG\nSMOKEY AND THE BANDIT",
  "GHOSTBUSTERS PG\nRED DAWN PG-13",
  "BACK TO THE\nFUTURE PG\nGOONIES",
  "REAR WINDOW\nSABRINA",
  "TITANIC PG-13\nOPENS FRI DEC 19",
];

let index = null;
let overrides = {}; // lineNo -> {text, pin?, ignore?}
let ignoredCues = new Set(); // cue keys marked "not a rating" / "not a date"

// Optional "roughly when" range, in whole years: coarse on purpose, since a reviewer's
// sense of the era (cars, clothes, signage) is rarely better than that.
const FIRST_YEAR = 1910;
const LAST_YEAR = new Date().getFullYear();
const OUTSIDE_WARN = 0.3; // say so when this much probability still lies outside the range

function yearRange() {
  const from = +$("whenFrom").value, to = +$("whenTo").value;
  return { from: from > FIRST_YEAR ? from : null, to: to < LAST_YEAR ? to : null };
}

// The range as analyze() wants it (month indexes), or undefined when both ends are open.
function monthRange() {
  const { from, to } = yearRange();
  if (from == null && to == null) return undefined;
  return { from: from == null ? undefined : monthIndex(from, 1), to: to == null ? undefined : monthIndex(to, 12) };
}

function rangeText() {
  const { from, to } = yearRange();
  if (from == null && to == null) return "Any time";
  if (from == null) return `Earlier than ${to}`; // number on the right, like its slider handle
  if (to == null) return `${from} or later`;
  return from === to ? `${from}` : `${from} – ${to}`;
}

function updateWhen() {
  const f = $("whenFrom"), t = $("whenTo");
  const span = LAST_YEAR - FIRST_YEAR;
  const a = (+f.value - FIRST_YEAR) / span, b = (+t.value - FIRST_YEAR) / span;
  $("whenFill").style.left = `${a * 100}%`;
  $("whenFill").style.width = `${(b - a) * 100}%`;
  // When both thumbs sit at the right end, the "from" thumb must be on top to be draggable.
  f.style.zIndex = +f.value > FIRST_YEAR + span / 2 ? 3 : 1;
  t.style.zIndex = 2;
  $("whenOut").textContent = rangeText();
  // visibility, not display: the slider must not change width while it is being dragged.
  $("whenClear").style.visibility = monthRange() ? "visible" : "hidden";
}

function initWhen() {
  const f = $("whenFrom"), t = $("whenTo");
  for (const el of [f, t]) {
    el.min = FIRST_YEAR;
    el.max = LAST_YEAR;
  }
  f.value = FIRST_YEAR;
  t.value = LAST_YEAR;
  // A mark for every year: long at decades, medium at years ending in 5, short otherwise.
  // Decades are labelled every 20 years so the labels don't crowd.
  const ticks = $("whenTicks");
  const pos = (y) => `${((y - FIRST_YEAR) / (LAST_YEAR - FIRST_YEAR)) * 100}%`;
  for (let y = FIRST_YEAR; y <= LAST_YEAR; y++) {
    const m = document.createElement("i");
    m.className = y % 10 === 0 ? "decade" : y % 5 === 0 ? "half" : "year";
    m.style.left = pos(y);
    ticks.append(m);
  }
  for (let y = Math.ceil(FIRST_YEAR / 20) * 20; y <= LAST_YEAR - 8; y += 20) {
    const s = document.createElement("span");
    s.style.left = pos(y);
    s.textContent = y;
    ticks.append(s);
  }
  let timer;
  const onInput = (moved, other, keepBelow) => {
    // Thumbs may meet but not cross.
    if (keepBelow ? +moved.value > +other.value : +moved.value < +other.value) moved.value = other.value;
    updateWhen();
    clearTimeout(timer);
    timer = setTimeout(run, 120);
  };
  f.addEventListener("input", () => onInput(f, t, true));
  t.addEventListener("input", () => onInput(t, f, false));
  $("whenClear").onclick = () => {
    f.value = FIRST_YEAR;
    t.value = LAST_YEAR;
    updateWhen();
    run();
  };
  updateWhen();
}

// The film data lives outside the repository (TMDB data is not ours to republish in bulk):
// the published site loads it from the address in <meta name="films-data">; a local copy
// (served from localhost, or the page opened as a file) uses docs/data/films.json.
function dataUrl() {
  const local = ["localhost", "127.0.0.1", "[::1]", ""].includes(location.hostname);
  const meta = document.querySelector('meta[name="films-data"]');
  return (!local && meta && meta.content) || "data/films.json";
}

async function load() {
  const t0 = performance.now();
  const res = await fetch(dataUrl());
  if (!res.ok) throw new Error(`film data HTTP ${res.status}`);
  const data = await res.json();
  index = new FilmIndex(data);
  $("status").textContent = "";
  $("dataInfo").textContent = `${index.N.toLocaleString()} films, TMDB data from ${data.fetched || data.built}.`;
  console.info(`index ready in ${Math.round(performance.now() - t0)} ms`);
  run();
}

function run() {
  if (!index) return;
  const text = $("marquee").value;
  if (!text.trim()) {
    $("result").hidden = true;
    return;
  }
  const range = monthRange();
  const r = analyze(index, text, { overrides, range, ignoreCues: [...ignoredCues] });
  render(r, range);
}

function render(r, range) {
  $("result").hidden = false;
  if (!r.informative) {
    $("range").textContent = "No film titles recognized yet";
    $("rangeSub").textContent = "Try typing each title on its own line, as it appears on the sign.";
    $("chart").innerHTML = "";
    $("chartCaption").textContent = "";
    lastChart = null;
  } else {
    const segs = [...r.hpd90].sort((a, b) => b.mass - a.mass);
    const main = segs[0];
    const span = (s) => (s.from === s.to ? fmtMonth(s.from) : `${fmtMonth(s.from)} – ${fmtMonth(s.to)}`);
    $("range").textContent = span(main);
    const others = segs.slice(1).filter((s) => s.mass >= 0.03);
    const parts = [`Most likely ${fmtMonth(r.map)}.`, `${Math.round(main.mass * 100)}% probability in this range.`];
    if (others.length) parts.push(`Also possible: ${others.map((s) => `${span(s)} (${Math.round(s.mass * 100)}%)`).join(", ")}.`);
    $("rangeSub").textContent = parts.join(" ");
    const out = range ? outsideMass(r, range) : 0;
    if (out >= OUTSIDE_WARN) {
      const w = document.createElement("div");
      w.className = "warn";
      w.textContent = `The sign points outside your date range (${rangeText()}): ${Math.round(out * 100)}% of the probability is outside it. Check the range, or the film matches below.`;
      $("rangeSub").append(w);
    }
    drawChart(r, range);
    lastChart = [r, range];
  }
  renderLines(r);
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// The years, nearest the estimate, in which the sign's date fell on the sign's weekday.
function weekdayYears(c, aroundYear, n = 5) {
  const ys = [];
  for (let y = GRID_START_YEAR; y <= LAST_YEAR + 1; y++)
    if (new Date(Date.UTC(y, c.month - 1, c.day)).getUTCDay() === c.weekday) ys.push(y);
  return ys.sort((a, b) => Math.abs(a - aroundYear) - Math.abs(b - aroundYear)).slice(0, n).sort((a, b) => a - b);
}

const cueText = (c, r) => {
  if (c.kind === "rating")
    return `Rating ${c.code}: ${c.to !== undefined ? `used ${fmtMonth(c.from)} to ${fmtMonth(c.to)}` : `in use from ${fmtMonth(c.from)}`}`;
  const around = GRID_START_YEAR + Math.floor(r.map / 12);
  const date = `${MONTHS[c.month - 1]} ${c.day}`;
  return `"${c.text}": ${date} was a ${DAYS[c.weekday]} in ${weekdayYears(c, around).join(", ")}, …`;
};

// A date cue (rating code, weekday + date) shown under the sign line it was read from,
// with a button to say it was misread.
function cueRow(c, r) {
  const row = document.createElement("div");
  row.className = "cue-row";
  const el = document.createElement("span");
  el.className = c.ignored ? "cue off" : "cue";
  el.textContent = c.ignored ? `${cueText(c, r)} (ignored)` : cueText(c, r);
  const btn = document.createElement("button");
  btn.textContent = c.ignored ? "Use it" : c.kind === "rating" ? "Not a rating" : "Not a date";
  btn.onclick = () => {
    if (c.ignored) ignoredCues.delete(c.key);
    else ignoredCues.add(c.key);
    run();
  };
  row.append(el, btn);
  return row;
}

// Which line result each cue belongs under: the first one on its line, else the nearest
// line above (a rating-only line can be folded into the title above it), else the first.
function cuesByLine(r) {
  const out = new Map(r.lines.map((lr) => [lr, []]));
  for (const c of r.cues) {
    for (const ln of c.lines) {
      const lr = r.lines.find((l) => l.lineNo === ln) || [...r.lines].reverse().find((l) => l.lineNo < ln) || r.lines[0];
      if (lr && !out.get(lr).includes(c)) out.get(lr).push(c);
    }
  }
  return out;
}

function renderLines(r) {
  const ol = $("lines");
  ol.innerHTML = "";
  const cues = cuesByLine(r);
  for (const lr of r.lines) {
    const lineCues = cues.get(lr) || [];
    const li = document.createElement("li");
    const raw = document.createElement("div");
    raw.className = "raw";
    raw.textContent = lr.text;
    const m = document.createElement("div");
    m.className = "match";
    const top = lr.candidates[0];
    if (lr.ignored) {
      m.innerHTML = `<span class="none">Ignored (not a film)</span>`;
    } else if (!lr.candidates.length && lineCues.length) {
      // A line such as "RATED PG": nothing to match as a film, only the cue below.
    } else if (!top || lr.pNone > 0.5 || top.share < 0.3) {
      m.innerHTML = `<span class="none">No confident film match</span>`;
    } else {
      const f = top.film;
      const d = f.dates[0];
      m.innerHTML = `<span class="film"></span><span class="pct"></span><div class="meta"></div>`;
      m.querySelector(".film").textContent = f.title;
      m.querySelector(".pct").textContent = `${Math.round(top.share * 100)}%`;
      const bits = [d ? `${fmtYmd(d.ymd)} · ${TYPE[d.type]}` : "", f.cast.slice(0, 2).join(", "), f.cert ? `Rated ${f.cert}` : ""];
      if (top.castHit) bits.push("cast named on marquee");
      const later = f.dates.filter((x) => (x.type === 2 || x.type === 3) && x.month - d.month > 12);
      const years = new Map(); // year -> wide?
      for (const x of later) {
        const y = Math.floor(x.ymd / 10000);
        years.set(y, years.get(y) || x.type === 3);
      }
      if (years.size) bits.push(`re-released ${[...years].map(([y, wide]) => (wide ? y : `${y} (limited)`)).join(", ")}`);
      m.querySelector(".meta").textContent = bits.filter(Boolean).join(" · ");
    }
    const ctl = document.createElement("div");
    ctl.className = "controls";
    if (lr.candidates.length > 1 || (lr.candidates.length && !lr.ignored)) {
      const sel = document.createElement("select");
      sel.setAttribute("aria-label", "Choose the film this line refers to");
      sel.append(new Option("Pick a different film…", ""));
      for (const c of lr.candidates.slice(0, 12)) {
        const y = c.film.dates[0] ? Math.floor(c.film.dates[0].ymd / 10000) : "?";
        sel.append(new Option(`${c.film.title} (${y})`, c.film.id));
      }
      sel.onchange = () => {
        if (!sel.value) return;
        overrides[lr.key] = { text: lr.text, pin: +sel.value };
        run();
      };
      ctl.append(sel);
    }
    for (const c of lineCues) m.append(cueRow(c, r));
    const btn = document.createElement("button");
    const has = overrides[lr.key] && overrides[lr.key].text === lr.text;
    btn.textContent = has ? "Reset" : "Not a film";
    btn.onclick = () => {
      if (has) delete overrides[lr.key];
      else overrides[lr.key] = { text: lr.text, ignore: true };
      run();
    };
    if (lr.candidates.length || has) ctl.append(btn);
    // Every line that could name a film gets a search over all films, for when the
    // right one is not among the candidates. A line that is only a cue ("RATED PG") does not.
    let box = null;
    if (lr.candidates.length || !lineCues.length) {
      const find = document.createElement("button");
      find.textContent = "Search all films";
      find.setAttribute("aria-expanded", "false");
      find.onclick = () => {
        if (box) {
          box.remove();
          box = null;
          find.setAttribute("aria-expanded", "false");
          return;
        }
        box = filmSearchBox(lr);
        m.append(box);
        find.setAttribute("aria-expanded", "true");
        box.querySelector("input").focus();
      };
      ctl.append(find);
    }
    if (ctl.childElementCount) m.append(ctl);
    li.append(raw, m);
    ol.append(li);
  }
}

// Search all films by title, for pinning a line to a film the matcher did not offer.
// A trailing year narrows it ("SABRINA 1954" keeps films with a US date within a year).
function searchFilms(q) {
  let year = null;
  const m = q.trim().match(/^(.*\S)\s+((?:19|20)\d\d)$/);
  if (m && /[A-Za-z]/.test(m[1])) [q, year] = [m[1], +m[2]];
  let res = index.search(q, { limit: 40, minSim: 0.3, numbers: true }).filter((c) => !c.castLine || c.sim >= 0.5);
  if (year) res = res.filter((c) => c.film.dates.some((d) => Math.abs(Math.floor(d.ymd / 10000) - year) <= 1));
  return res.slice(0, 8);
}

function filmSearchBox(lr) {
  const box = document.createElement("div");
  box.className = "find";
  const input = document.createElement("input");
  input.type = "search";
  input.value = lr.text;
  input.placeholder = "Film title, optionally with a year";
  input.setAttribute("aria-label", `Search all films for the line "${lr.text}"`);
  const list = document.createElement("ul");
  const pick = (film) => {
    overrides[lr.key] = { text: lr.text, pin: film.id };
    run();
  };
  let shown = [];
  const show = () => {
    shown = input.value.trim() ? searchFilms(input.value) : [];
    list.innerHTML = "";
    if (input.value.trim() && !shown.length) {
      const li = document.createElement("li");
      li.className = "none";
      li.textContent = "No film found. Try fewer words, or check the spelling.";
      list.append(li);
    }
    for (const c of shown) {
      const f = c.film;
      const li = document.createElement("li");
      const b = document.createElement("button");
      const y = f.dates[0] ? Math.floor(f.dates[0].ymd / 10000) : "?";
      b.innerHTML = `<span class="t"></span> <span class="y"></span><span class="c"></span>`;
      b.querySelector(".t").textContent = f.title;
      b.querySelector(".y").textContent = `(${y})`;
      b.querySelector(".c").textContent = f.cast.length ? ` · ${f.cast.slice(0, 2).join(", ")}` : "";
      b.onclick = () => pick(f);
      li.append(b);
      list.append(li);
    }
  };
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(show, 150);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && shown.length) pick(shown[0].film);
    if (e.key === "Escape") box.previousElementSibling?.querySelector("[aria-expanded=true]")?.click();
  });
  box.append(input, list);
  show();
  return box;
}

function outsideMass(r, range) {
  const lo = range.from ?? 0, hi = range.to ?? r.nBins - 1;
  let s = 0;
  for (let i = 0; i < r.nBins; i++) if (i < lo || i > hi) s += r.posterior[i];
  return s;
}

function drawChart(r, range) {
  const svg = $("chart");
  const W = svg.clientWidth || 800, H = 170, padB = 20, padT = 8;
  const segs = r.hpd90;
  let lo = Math.min(...segs.map((s) => s.from)) - 12;
  let hi = Math.max(...segs.map((s) => s.to)) + 12;
  if (hi - lo < 48) {
    const c = Math.round((lo + hi) / 2);
    lo = c - 24;
    hi = c + 24;
  }
  lo = Math.max(0, lo);
  hi = Math.min(r.nBins - 1, hi);
  const n = hi - lo + 1;
  const bw = W / n;
  let mx = 0;
  for (let i = lo; i <= hi; i++) mx = Math.max(mx, r.posterior[i]);
  const y = (p) => H - padB - (p / mx) * (H - padB - padT);
  const parts = [];
  const band = (s, cls) => {
    const a = Math.max(s.from, lo), b = Math.min(s.to, hi);
    if (a <= b) parts.push(`<rect class="${cls}" x="${(a - lo) * bw}" y="${padT}" width="${(b - a + 1) * bw}" height="${H - padB - padT}"/>`);
  };
  r.hpd90.forEach((s) => band(s, "b90"));
  r.hpd50.forEach((s) => band(s, "b50"));
  if (range) {
    if (range.from !== undefined && range.from > lo) band({ from: lo, to: range.from - 1 }, "outside");
    if (range.to !== undefined && range.to < hi) band({ from: range.to + 1, to: hi }, "outside");
  }
  for (let i = lo; i <= hi; i++) {
    const p = r.posterior[i];
    if (p <= 0) continue;
    // Each bar fills its month, from one tick to the next; a hairline gap keeps
    // neighbouring bars apart when months are wide enough.
    const gap = bw >= 4 ? 1 : 0;
    parts.push(`<rect class="bar" x="${(i - lo) * bw + gap / 2}" y="${y(p)}" width="${Math.max(1, bw - gap)}" height="${H - padB - y(p)}"><title>${fmtMonth(i)}: ${(p * 100).toFixed(1)}%</title></rect>`);
  }
  parts.push(`<line class="axis" x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}"/>`);
  // Tick marks under the axis at the start of each month (the left edge of its bar), longer
  // at the start of each year. Month ticks are dropped when months are too narrow to tell apart.
  const ax = H - padB;
  for (let i = lo; i <= hi + 1; i++) {
    const x = (i - lo) * bw;
    if (i % 12 === 0) parts.push(`<line class="tick year" x1="${x}" x2="${x}" y1="${ax}" y2="${ax + 6}"/>`);
    else if (bw >= 3) parts.push(`<line class="tick" x1="${x}" x2="${x}" y1="${ax}" y2="${ax + 3}"/>`);
  }
  const step = n > 240 ? 120 : n > 120 ? 60 : n > 60 ? 24 : 12;
  for (let i = lo; i <= hi; i++) {
    if (i % step === 0) parts.push(`<text x="${(i - lo) * bw}" y="${H - 5}">${GRID_START_YEAR + i / 12}</text>`);
  }
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join("");
  $("chartCaption").textContent =
    "Probability by month. Shaded: darker band holds 50% of the probability, lighter band 90%." +
    (range ? " Grey: outside your date range." : "");
}

let timer;
$("marquee").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(run, 200);
});
for (const text of EXAMPLES) {
  const b = document.createElement("button");
  b.className = "ex";
  b.textContent = text.split("\n").join(" / ");
  b.title = text;
  b.onclick = () => {
    $("marquee").value = text;
    overrides = {};
    ignoredCues = new Set();
    $("whenClear").click();
  };
  $("examples").append(b);
}
initWhen();
// Resizing only redraws the chart: re-rendering the lines would close an open film
// search, and on phones focusing its input opens the keyboard, which resizes the window.
let lastChart = null;
window.addEventListener("resize", () => {
  if (lastChart && !$("result").hidden) drawChart(...lastChart);
});
load().catch((e) => {
  $("status").textContent = `Could not load film data (${e.message}).`;
});

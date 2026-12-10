import { FilmIndex, analyze, monthLabel, GRID_START_YEAR } from "./match.js";

const $ = (id) => document.getElementById(id);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtMonth = (i) => `${MONTHS[i % 12]} ${GRID_START_YEAR + Math.floor(i / 12)}`;
const fmtYmd = (n) => `${MONTHS[(Math.floor(n / 100) % 100) - 1]} ${n % 100}, ${Math.floor(n / 10000)}`;
const TYPE = { 0: "primary release (no US date on TMDB)", 1: "US premiere", 2: "US limited", 3: "US theatrical" };

const EXAMPLES = [
  ["Royal, Le Mars IA", "HE RULED CHICAGO\nWITH ABSOLUTE POWER\nUNTOUCHABLES SUN 12PM\nTIMOTHY DALTON AS\nNEW JAMES BOND IN\nLIVING DAYLIGHTS SUN 2PM"],
  ["Dreamcatcher, Española NM", "MOVIE HOTLINE 753 0087\nCRADLE 2 THE GRAVE R\nWILLARD PG13\nPIGLETS BIG MOVIE G\nDREAMCATCHER R\nTEARS OF THE SUN R\nTHE HUNTED R\nAGENT CODY BANKS PG\nBRINGING DOWN THE HOUSE PG13"],
  ["Ritz, Waycross GA", "NOCTURNA GRANDDAUGHTER OF\nDRACULA OPENS FRIDAY JUNE 1"],
  ["Alabama, Houston TX", "BARBRA STREISAND\nA STAR IS BORN\nKRIS KRISTOFFERSON"],
];

let index = null;
let overrides = {}; // lineNo -> {text, pin?, ignore?}

async function load() {
  const t0 = performance.now();
  const res = await fetch("data/films.json");
  if (!res.ok) throw new Error(`film data HTTP ${res.status}`);
  const data = await res.json();
  index = new FilmIndex(data);
  $("status").textContent = "";
  $("dataInfo").textContent = `${index.N.toLocaleString()} films, data built ${data.built}.`;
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
  const r = analyze(index, text, { overrides });
  render(r);
}

function render(r) {
  $("result").hidden = false;
  if (!r.informative) {
    $("range").textContent = "No film titles recognized yet";
    $("rangeSub").textContent = "Try typing each title on its own line, as it appears on the sign.";
    $("chart").innerHTML = "";
    $("chartCaption").textContent = "";
  } else {
    const segs = [...r.hpd90].sort((a, b) => b.mass - a.mass);
    const main = segs[0];
    const span = (s) => (s.from === s.to ? fmtMonth(s.from) : `${fmtMonth(s.from)} – ${fmtMonth(s.to)}`);
    $("range").textContent = span(main);
    const others = segs.slice(1).filter((s) => s.mass >= 0.03);
    const parts = [`Most likely ${fmtMonth(r.map)}.`, `${Math.round(main.mass * 100)}% probability in this range.`];
    if (others.length) parts.push(`Also possible: ${others.map((s) => `${span(s)} (${Math.round(s.mass * 100)}%)`).join(", ")}.`);
    $("rangeSub").textContent = parts.join(" ");
    drawChart(r);
  }
  $("cues").innerHTML = "";
  for (const c of r.cues) {
    const el = document.createElement("span");
    el.className = "cue";
    el.textContent =
      c.kind === "rating"
        ? `Rating ${c.code}: ${c.to !== undefined ? `used ${monthLabel(c.from)} to ${monthLabel(c.to)}` : `in use from ${monthLabel(c.from)}`}`
        : `"${c.text}" — weekday must match the date`;
    $("cues").append(el);
  }
  renderLines(r);
}

function renderLines(r) {
  const ol = $("lines");
  ol.innerHTML = "";
  for (const lr of r.lines) {
    const li = document.createElement("li");
    const raw = document.createElement("div");
    raw.className = "raw";
    raw.textContent = lr.text;
    const m = document.createElement("div");
    m.className = "match";
    const top = lr.candidates[0];
    if (lr.ignored) {
      m.innerHTML = `<span class="none">Ignored (not a film)</span>`;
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
    const btn = document.createElement("button");
    const has = overrides[lr.key] && overrides[lr.key].text === lr.text;
    btn.textContent = has ? "Reset" : "Not a film";
    btn.onclick = () => {
      if (has) delete overrides[lr.key];
      else overrides[lr.key] = { text: lr.text, ignore: true };
      run();
    };
    ctl.append(btn);
    m.append(ctl);
    li.append(raw, m);
    ol.append(li);
  }
}

function drawChart(r) {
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
  for (let i = lo; i <= hi; i++) {
    const p = r.posterior[i];
    if (p <= 0) continue;
    parts.push(`<rect class="bar" x="${(i - lo) * bw + bw * 0.15}" y="${y(p)}" width="${Math.max(1, bw * 0.7)}" height="${H - padB - y(p)}"><title>${fmtMonth(i)}: ${(p * 100).toFixed(1)}%</title></rect>`);
  }
  parts.push(`<line class="axis" x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}"/>`);
  const step = n > 240 ? 120 : n > 120 ? 60 : n > 60 ? 24 : 12;
  for (let i = lo; i <= hi; i++) {
    if (i % step === 0) parts.push(`<text x="${(i - lo) * bw}" y="${H - 5}">${GRID_START_YEAR + i / 12}</text>`);
  }
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join("");
  $("chartCaption").textContent = "Probability by month. Shaded: darker band holds 50% of the probability, lighter band 90%.";
}

let timer;
$("marquee").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(run, 200);
});
for (const [label, text] of EXAMPLES) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = () => {
    $("marquee").value = text;
    overrides = {};
    run();
  };
  $("examples").append(b);
}
window.addEventListener("resize", () => run());
load().catch((e) => {
  $("status").textContent = `Could not load film data (${e.message}).`;
});

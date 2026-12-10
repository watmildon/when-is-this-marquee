// Score the matcher against data/eval/marquees.json.
// Usage: node eval/run_eval.mjs [--verbose] [--data site/data/films.json] [--set data/eval/marquees.json]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { FilmIndex, analyze, monthIndex, monthLabel, tokens } from "../site/match.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const dataPath = args.includes("--data") ? args[args.indexOf("--data") + 1] : resolve(root, "site/data/films.json");

const data = JSON.parse(readFileSync(dataPath, "utf8"));
const index = new FilmIndex(data);
const setPath = args.includes("--set") ? args[args.indexOf("--set") + 1] : resolve(root, "data/eval/marquees.json");
const evalSet = JSON.parse(readFileSync(setPath, "utf8"));

const norm = (s) => tokens(s).filter((t) => !["THE", "A", "AN"].includes(t)).join(" ");
const fmt = (s) => (s.from === s.to ? monthLabel(s.from) : `${monthLabel(s.from)}..${monthLabel(s.to)}`);

const rows = [];
let filmsTotal = 0, filmsFound = 0, filmsInDb = 0;
for (const item of evalSet.items) {
  if (!item.text) continue;
  const r = analyze(index, item.text, { endYear: 2027 });
  const matched = [];
  for (const lr of r.lines) {
    const top = lr.candidates[0];
    if (top && lr.pNone <= 0.5 && top.share >= 0.3) matched.push(top.film);
  }
  let found = 0, inDb = 0;
  for (const [title, year] of item.expect || []) {
    const want = norm(title);
    // A null year (titles read blind from the photo) accepts any release of that title.
    const near = (f) => year == null || f.dates.some((d) => Math.abs(Math.floor(d.ymd / 10000) - year) <= 1);
    const titleOk = (f) => norm(f.title) === want || f.alt.some((a) => norm(a) === want);
    if (index.films.some((f) => titleOk(f) && near(f))) inDb++;
    if (matched.some((f) => titleOk(f) && near(f))) found++;
  }
  filmsTotal += (item.expect || []).length;
  filmsFound += found;
  filmsInDb += inDb;

  const main = [...r.hpd90].sort((a, b) => b.mass - a.mass)[0];
  const y = item.year;
  // Only count segments that carry real probability; the long tail of tiny segments is noise.
  const yearHit = (segs) => !!y && segs.some((s) => s.mass >= 0.05 && s.from <= monthIndex(y, 12) && s.to >= monthIndex(y, 1));
  rows.push({
    id: item.id,
    kind: item.kind,
    year: y,
    informative: r.informative && matched.length > 0,
    map: monthLabel(r.map),
    mapYearErr: y ? Math.floor(r.map / 12) + 1900 - y : null,
    hpd90: r.hpd90.filter((s) => s.mass >= 0.05).map((s) => `${fmt(s)}(${Math.round(s.mass * 100)}%)`).join(" "),
    hit90: yearHit(r.hpd90),
    hit50: yearHit(r.hpd50),
    width90: main ? main.to - main.from + 1 : null,
    mass90main: main ? main.mass : 0,
    mainFrom: main ? main.from : null,
    mainTo: main ? main.to : null,
    found: `${found}/${(item.expect || []).length}`,
    inDb: `${inDb}/${(item.expect || []).length}`,
    matched: matched.map((f) => `${f.title} (${Math.floor(f.dates[0].ymd / 10000)})`),
  });
}

const films = rows.filter((r) => r.kind === "films");
const informative = films.filter((r) => r.informative);
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

console.log(`films in index: ${index.N.toLocaleString()} (data built ${data.built})\n`);
for (const r of rows) {
  const flag = r.kind !== "films" ? (r.informative ? "FALSE+" : "ok") : !r.informative ? "NO-INFO" : r.hit90 ? "HIT" : "MISS";
  console.log(
    `${String(r.id).padEnd(6)} ${r.kind.padEnd(6)} ${String(r.year ?? "?").padEnd(5)} ${flag.padEnd(8)} ` +
      `MAP ${r.map}  90%: ${r.hpd90.slice(0, 60).padEnd(60)} films ${r.found} (in db ${r.inDb})`
  );
  if (verbose) console.log(`       matched: ${r.matched.join("; ") || "-"}`);
}
console.log("\nSummary (marquees showing films):");
console.log(`  photos: ${films.length}, produced a date estimate: ${informative.length}`);
console.log(`  metadata year inside 90% region: ${pct(informative.filter((r) => r.hit90).length, informative.length)}`);
console.log(`  metadata year inside 50% region: ${pct(informative.filter((r) => r.hit50).length, informative.length)}`);
console.log(`  median width of main 90% segment: ${median(informative.map((r) => r.width90))} months`);
console.log(`  MAP year exact: ${pct(informative.filter((r) => r.mapYearErr === 0).length, informative.length)}, within 1y: ${pct(informative.filter((r) => Math.abs(r.mapYearErr) <= 1).length, informative.length)}`);
const confident = informative.filter((r) => r.mass90main >= 0.5 && r.width90 <= 60);
const mainHit = (r) => {
  const it = evalSet.items.find((i) => i.id === r.id);
  return r.mainFrom <= monthIndex(it.year, 12) && r.mainTo >= monthIndex(it.year, 1);
};
console.log(`  confident estimates (main segment >= 50% probability, <= 5 years wide): ${confident.length}`);
console.log(`    metadata year inside that main segment: ${confident.filter(mainHit).length}/${confident.length}`);
console.log(`  expected films matched: ${filmsFound}/${filmsTotal} (present in index: ${filmsInDb})`);
const nonFilm = rows.filter((r) => r.kind !== "films");
console.log(`Non-film marquees with a (false) film-based estimate: ${nonFilm.filter((r) => r.informative).length}/${nonFilm.length}`);

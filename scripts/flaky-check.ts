/**
 * Geçici analiz: aynı siteye ait koşular arasında hangi kritik kontrollerin
 * gidip geldiğini (flaky) bulur.
 * Kullanım: npx tsx scripts/flaky-check.ts <runRel1> <runRel2> ...
 */
import fs from "node:fs";
import path from "node:path";
import type { AuditReport } from "../src/lib/analyzer/types";
import { isToolOrigin, uniqueIssues } from "../src/lib/analyzer/report-display";

const ids = process.argv.slice(2);
if (ids.length < 2) {
  console.error("En az iki koşu ver");
  process.exit(1);
}

type FailKey = string; // `${path} :: ${code|id|title}`

function loadFails(rel: string): Map<FailKey, string> {
  const p = path.join(process.cwd(), "data", "projects", rel, "report.json");
  const report = JSON.parse(fs.readFileSync(p, "utf8")) as AuditReport;
  const fails = new Map<FailKey, string>();
  for (const page of report.pages) {
    const checks = page.checks ?? [];
    for (const c of checks) {
      if (isToolOrigin(c)) continue;
      if (c.severity === "fail") {
        const code = (c as { code?: string; id?: string; title?: string });
        const key = `${page.path} :: ${code.code ?? code.id ?? code.title}`;
        fails.set(key, (c as { title?: string; message?: string }).title ?? (c as { message?: string }).message ?? "");
      }
    }
    for (const f of uniqueIssues(page.findings, checks)) {
      if (isToolOrigin(f)) continue;
      if (f.severity === "fail") {
        const code = (f as { code?: string; id?: string; title?: string });
        const key = `${page.path} :: ${code.code ?? code.id ?? code.title}`;
        fails.set(key, (f as { title?: string; message?: string }).title ?? (f as { message?: string }).message ?? "");
      }
    }
  }
  return fails;
}

const sets = ids.map((id) => ({ id, fails: loadFails(id) }));
const allKeys = new Set<FailKey>();
for (const s of sets) for (const k of s.fails.keys()) allKeys.add(k);

const stable: FailKey[] = [];
const flaky: FailKey[] = [];
for (const k of allKeys) {
  const present = sets.filter((s) => s.fails.has(k)).length;
  if (present === sets.length) stable.push(k);
  else flaky.push(k);
}

console.log(`Koşular: ${ids.join("  |  ")}`);
for (const s of sets) console.log(`  ${s.id}: ${s.fails.size} kritik`);
console.log(`\nHer koşuda görülen (stabil) kritik: ${stable.length}`);
for (const k of stable.sort()) console.log(`  [S] ${k}`);
console.log(`\nGidip gelen (flaky) kritik: ${flaky.length}`);
for (const k of flaky.sort()) {
  const marks = sets.map((s) => (s.fails.has(k) ? "X" : "-")).join("");
  const detail = sets.find((s) => s.fails.has(k))?.fails.get(k) ?? "";
  console.log(`  [${marks}] ${k}${detail ? `  — ${detail.slice(0, 90)}` : ""}`);
}

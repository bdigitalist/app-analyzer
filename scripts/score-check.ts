/**
 * Geçici doğrulama: diskteki raporları yeni skor formülüyle yeniden puanlar.
 * Kullanım: npx tsx scripts/score-check.ts
 */
import fs from "node:fs";
import path from "node:path";
import { buildAuditSummary } from "../src/lib/analyzer/health-score";
import type { AuditReport } from "../src/lib/analyzer/types";

const roots = [
  path.join(process.cwd(), "data", "projects"),
  path.join(process.cwd(), "data", "runs"),
];

const reports: { id: string; report: AuditReport }[] = [];
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const a of fs.readdirSync(root, { withFileTypes: true })) {
    if (!a.isDirectory()) continue;
    const level1 = path.join(root, a.name);
    const direct = path.join(level1, "report.json");
    if (fs.existsSync(direct)) {
      reports.push({
        id: a.name,
        report: JSON.parse(fs.readFileSync(direct, "utf8")),
      });
      continue;
    }
    for (const b of fs.readdirSync(level1, { withFileTypes: true })) {
      if (!b.isDirectory()) continue;
      const nested = path.join(level1, b.name, "report.json");
      if (fs.existsSync(nested)) {
        reports.push({
          id: `${a.name}/${b.name}`,
          report: JSON.parse(fs.readFileSync(nested, "utf8")),
        });
      }
    }
  }
}

for (const { id, report } of reports.sort((x, y) => x.id.localeCompare(y.id))) {
  const s = buildAuditSummary(report.pages, report.summary.durationMs);
  const old = report.summary.healthScore ?? "—";
  console.log(
    `${id}  pages=${String(s.total).padStart(3)}  kritik=${String(s.criticalFindings).padStart(3)}  öneri=${String(s.adviceFindings).padStart(3)}  kritikSayfa=${String(s.pagesWithCritical).padStart(3)}  eski=${String(old).padStart(3)}  yeni=${String(s.healthScore).padStart(3)}  (${s.healthLabel})`,
  );
}

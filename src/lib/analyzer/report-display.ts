import type {
  Finding,
  FindingOrigin,
  Severity,
  StandardCheckResult,
} from "./types";
import { CHECK_GROUPS, PRIORITY_LABELS, type CheckGroupId } from "./methodology";

/** Eski raporlar / kod eşlemesi — origin yoksa araç notu sayılır. */
const LEGACY_TOOL_CODES = new Set([
  "axe_error",
  "axe_tool_error",
  "explore_failed",
]);

export function isToolOrigin(item: {
  origin?: FindingOrigin;
  code?: string;
  id?: string;
}): boolean {
  if (item.origin === "tool") return true;
  if (item.origin === "target") return false;
  const key = item.code ?? item.id ?? "";
  return LEGACY_TOOL_CODES.has(key);
}

export function partitionByOrigin<
  T extends { origin?: FindingOrigin; code?: string; id?: string },
>(items: T[]): { target: T[]; tool: T[] } {
  const target: T[] = [];
  const tool: T[] = [];
  for (const item of items) {
    if (isToolOrigin(item)) tool.push(item);
    else target.push(item);
  }
  return { target, tool };
}

/** Sayfa bulgularından, standart kontrol listesinde zaten olanları çıkar. */
export function uniqueIssues(
  findings: Finding[],
  checks: StandardCheckResult[] = [],
): Finding[] {
  const checkIds = new Set(checks.map((c) => c.id));
  return findings.filter((f) => f.severity !== "pass" && !checkIds.has(f.code));
}

/** Hedef uygulamaya ait ek bulgular (araç notları hariç). */
export function uniqueTargetIssues(
  findings: Finding[],
  checks: StandardCheckResult[] = [],
): Finding[] {
  return uniqueIssues(findings, checks).filter((f) => !isToolOrigin(f));
}

/** Denetçi / tarayıcı altyapısı notları (ürün hatası değil). */
export function collectToolNotes(
  findings: Finding[],
  checks: StandardCheckResult[] = [],
): Array<Finding | StandardCheckResult> {
  const fromFindings = uniqueIssues(findings, checks).filter(isToolOrigin);
  const fromChecks = checks.filter(
    (c) => c.severity !== "pass" && isToolOrigin(c),
  );
  const seen = new Set(fromFindings.map((f) => f.code));
  const extras = fromChecks.filter((c) => !seen.has(c.id));
  return [...fromFindings, ...extras];
}

export function checkCounts(checks: StandardCheckResult[]) {
  const product = checks.filter((c) => !isToolOrigin(c));
  return {
    total: product.length,
    pass: product.filter((c) => c.severity === "pass").length,
    warn: product.filter((c) => c.severity === "warn").length,
    fail: product.filter((c) => c.severity === "fail").length,
  };
}

export function severityLabel(sev: Severity): string {
  return PRIORITY_LABELS[sev].toUpperCase();
}

/** Rozet / badge için kısa etiket */
export function displaySeverityLabel(sev: Severity): string {
  return PRIORITY_LABELS[sev];
}

export function findingTitle(f: Finding): string {
  if (f.criterionId && f.criterionName) {
    return `${f.criterionId} — ${f.criterionName}`;
  }
  if (f.criterionName) return f.criterionName;
  return f.code;
}

export type CheckGroupBucket = {
  id: CheckGroupId | "other";
  title: string;
  meaning: string;
  checks: StandardCheckResult[];
  counts: ReturnType<typeof checkCounts>;
};

/** Kontrolleri anlamlı gruplara ayırır (rapor başlıkları için). */
export function groupChecks(checks: StandardCheckResult[]): CheckGroupBucket[] {
  const buckets: CheckGroupBucket[] = CHECK_GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    meaning: g.meaning,
    checks: [] as StandardCheckResult[],
    counts: { total: 0, pass: 0, warn: 0, fail: 0 },
  }));
  const other: CheckGroupBucket = {
    id: "other",
    title: "Diğer kontroller",
    meaning: "Yukarıdaki çerçevelere doğrudan bağlanmayan ek ölçümler.",
    checks: [],
    counts: { total: 0, pass: 0, warn: 0, fail: 0 },
  };

  for (const c of checks) {
    if (isToolOrigin(c)) continue;
    const group = CHECK_GROUPS.find((g) =>
      g.matchIds.some((prefix) => c.id.startsWith(prefix)),
    );
    const bucket = group
      ? buckets.find((b) => b.id === group.id)!
      : other;
    bucket.checks.push(c);
  }

  const result = [...buckets, other]
    .filter((b) => b.checks.length > 0)
    .map((b) => ({ ...b, counts: checkCounts(b.checks) }));

  return result;
}

/** Grup sonucunu tek satırda özetler. */
export function groupResultLine(counts: ReturnType<typeof checkCounts>): string {
  if (counts.fail > 0) {
    return `Sonuç: ${counts.fail} kritik · ${counts.warn} öneri · ${counts.pass} uygun`;
  }
  if (counts.warn > 0) {
    return `Sonuç: kritik yok · ${counts.warn} öneri · ${counts.pass} uygun`;
  }
  return `Sonuç: tüm kriterler uygun (${counts.pass})`;
}

/** Sayfa URL’si — path yoksa finalUrl, ikisi de yoksa em dash. */
export function pageDisplayUrl(page: {
  path?: string | null;
  finalUrl?: string | null;
}): string {
  const path = typeof page.path === "string" ? page.path.trim() : "";
  if (path && path !== "undefined") return path;
  const finalUrl =
    typeof page.finalUrl === "string" ? page.finalUrl.trim() : "";
  if (finalUrl && finalUrl !== "undefined") {
    try {
      return new URL(finalUrl).pathname || finalUrl;
    } catch {
      return finalUrl;
    }
  }
  return "—";
}

/** Sayfadaki ürün kritik / öneri sayısı (araç notları hariç). */
export function countPagePriorityItems(
  page: {
    findings: Finding[];
    checks?: StandardCheckResult[];
  },
): { critical: number; advice: number } {
  const checks = page.checks ?? [];
  const issues = uniqueTargetIssues(page.findings, checks);
  let critical = 0;
  let advice = 0;
  for (const c of checks) {
    if (isToolOrigin(c)) continue;
    if (c.severity === "fail") critical++;
    else if (c.severity === "warn") advice++;
  }
  for (const f of issues) {
    if (f.severity === "fail") critical++;
    else if (f.severity === "warn") advice++;
  }
  return { critical, advice };
}

export type CriticalPageSummary = {
  id: string;
  label: string;
  url: string;
  group: string;
  severity: Severity;
  critical: number;
  advice: number;
};

/** Kritik sayfalı yönetici özeti satırları. */
export function listCriticalPages(
  pages: Array<{
    id: string;
    label: string;
    group: string;
    path?: string | null;
    finalUrl?: string | null;
    severity: Severity;
    findings: Finding[];
    checks?: StandardCheckResult[];
  }>,
): CriticalPageSummary[] {
  return pages
    .filter((p) => p.severity === "fail")
    .map((p) => {
      const { critical, advice } = countPagePriorityItems(p);
      return {
        id: p.id,
        label: p.label,
        url: pageDisplayUrl(p),
        group: p.group,
        severity: p.severity,
        critical,
        advice,
      };
    });
}

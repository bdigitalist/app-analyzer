import type {
  AuditReport,
  FindingOrigin,
  PageAuditResult,
  Severity,
} from "./types";
import { isToolOrigin, uniqueIssues } from "./report-display";

export type HealthLabel =
  | "Sağlam"
  | "İyileştirilebilir"
  | "Dikkat gerektirir"
  | "Öncelikli iyileştirme";

export type AuditSummaryExtended = AuditReport["summary"] & {
  healthScore: number;
  healthLabel: HealthLabel | string;
  criticalFindings: number;
  adviceFindings: number;
  pagesWithCritical: number;
};

/** Kontrol ağırlığı — kritik paydada daha pahalı sayılır (seyrelmeyi azaltır). */
const PASS_CREDIT = 1;
const WARN_CREDIT = 0.72;
const WARN_COST = 1.15;
/** Her kritik, paydada ~8 birim gibi davranır → çok sayıda pass skoru şişirmez. */
const FAIL_COST = 8;

export function healthLabelFromScore(score: number): HealthLabel {
  if (score >= 90) return "Sağlam";
  if (score >= 70) return "İyileştirilebilir";
  if (score >= 40) return "Dikkat gerektirir";
  return "Öncelikli iyileştirme";
}

/** Rapor dilinde severity etiketi (yumuşak ton). */
export function priorityLabel(sev: Severity): string {
  if (sev === "pass") return "Uygun";
  if (sev === "warn") return "Öneri";
  return "Kritik";
}

/** Teknik severity → rapor rozeti */
export function pageBadgeLabel(sev: Severity): string {
  if (sev === "pass") return "Uygun";
  if (sev === "warn") return "Öneri var";
  return "Kritik var";
}

type SeverityCounts = { pass: number; warn: number; fail: number };

function countPageSeverities(page: PageAuditResult): SeverityCounts {
  const checks = page.checks ?? [];
  let pass = 0;
  let warn = 0;
  let fail = 0;
  for (const c of checks) {
    if (isToolOrigin(c)) continue;
    if (c.severity === "fail") fail++;
    else if (c.severity === "warn") warn++;
    else pass++;
  }
  for (const f of uniqueIssues(page.findings, checks)) {
    if (isToolOrigin(f)) continue;
    if (f.severity === "fail") fail++;
    else if (f.severity === "warn") warn++;
  }
  return { pass, warn, fail };
}

/** Tek sayfa sağlığı (0–100). */
export function computePageHealthScore(page: PageAuditResult): number {
  const { pass, warn, fail } = countPageSeverities(page);
  const total = pass + warn + fail;
  if (total === 0) return 100;

  const credit = pass * PASS_CREDIT + warn * WARN_CREDIT;
  const cost = pass * PASS_CREDIT + warn * WARN_COST + fail * FAIL_COST;
  let score = (credit / cost) * 100;

  // Sayfa içinde kritik varsa ek ceza (tek kritik bile “sağlam” sayılmasın)
  if (fail > 0) {
    score = Math.min(score, 78);
    score -= Math.min(28, (fail - 1) * 4);
  } else if (warn > 0) {
    score = Math.min(score, 92);
    score -= Math.min(12, warn * 1.5);
  }

  return Math.max(4, Math.min(100, Math.round(score)));
}

/**
 * Genel sağlık skoru.
 * Eski model (düz ortalama) yüzlerce pass ile kritikleri seyreltiyordu.
 * Eski tavan modeli (fail>=5 → 72 gibi basamaklar) ise farklı durumları aynı
 * skora çöküyor ve site boyutuna göre normalize değildi.
 * Şimdi: (1) kritik paydada ağır, (2) sayfa ortalaması,
 * (3) kritik yoğunluğuna (kritik bulgu / sayfa) dayalı SÜREKLİ tavan,
 * (4) kritik sayfa oranına dayalı sürekli çarpan.
 */
export function computeHealthScore(pages: PageAuditResult[]): number {
  if (pages.length === 0) return 100;

  let pass = 0;
  let warn = 0;
  let fail = 0;
  let pageScoreSum = 0;
  let pagesWithFail = 0;

  for (const page of pages) {
    const c = countPageSeverities(page);
    pass += c.pass;
    warn += c.warn;
    fail += c.fail;
    if (c.fail > 0) pagesWithFail++;
    pageScoreSum += computePageHealthScore(page);
  }

  const total = pass + warn + fail;
  if (total === 0) return 100;

  const itemCredit = pass * PASS_CREDIT + warn * WARN_CREDIT;
  const itemCost = pass * PASS_CREDIT + warn * WARN_COST + fail * FAIL_COST;
  const itemScore = (itemCredit / itemCost) * 100;

  const pageAvg = pageScoreSum / pages.length;
  // Sayfa ortalaması + madde skoru — kritik sayfalar genel skoru daha çok çeker
  let score = pageAvg * 0.55 + itemScore * 0.45;

  // Kritik sayfa oranı cezası — sürekli (basamak yok), yaygınlık arttıkça büyür
  const pageFailRatio = pagesWithFail / pages.length;
  score *= 1 - 0.22 * pageFailRatio - 0.18 * pageFailRatio * pageFailRatio;

  if (fail > 0) {
    // Kritik yoğunluğu: İLK kritik hariç sayfa başına kritik bulgu.
    // İlk kritik tavanı 88'e sabitler (tek kritik bile "Sağlam" bırakmaz ama
    // site boyutundan bağımsız aynı cezayı alır); sonraki her kritik tavanı
    // yoğunlukla üstel biçimde 26'ya doğru indirir.
    const excessDensity = (fail - 1) / pages.length;
    const ceiling = 88 - 62 * (1 - Math.exp(-excessDensity / 0.38));
    score = Math.min(score, ceiling);
  }

  return Math.max(4, Math.min(100, Math.round(score)));
}

export function countFindingsByPriority(pages: PageAuditResult[]): {
  criticalFindings: number;
  adviceFindings: number;
  suitableFindings: number;
} {
  let criticalFindings = 0;
  let adviceFindings = 0;
  let suitableFindings = 0;
  for (const page of pages) {
    const checks = page.checks ?? [];
    const allItems: Array<{
      severity: Severity;
      origin?: FindingOrigin;
      code?: string;
      id?: string;
    }> = [...checks, ...uniqueIssues(page.findings, checks)];
    for (const item of allItems) {
      if (isToolOrigin(item)) continue;
      if (item.severity === "fail") criticalFindings++;
      else if (item.severity === "warn") adviceFindings++;
      else suitableFindings++;
    }
  }
  return { criticalFindings, adviceFindings, suitableFindings };
}

export function countPagesByPriority(pages: PageAuditResult[]): {
  pagesSuitable: number;
  pagesWithAdvice: number;
  pagesWithCritical: number;
} {
  return {
    pagesSuitable: pages.filter((p) => p.severity === "pass").length,
    pagesWithAdvice: pages.filter((p) => p.severity === "warn").length,
    pagesWithCritical: pages.filter((p) => p.severity === "fail").length,
  };
}

/** Kritik sayfalar önce, sonra öneri, sonra uygun. */
export function sortPagesByPriority(pages: PageAuditResult[]): PageAuditResult[] {
  const order: Record<Severity, number> = { fail: 0, warn: 1, pass: 2 };
  return [...pages].sort((a, b) => {
    const d = order[a.severity] - order[b.severity];
    if (d !== 0) return d;
    return a.path.localeCompare(b.path);
  });
}

export function buildAuditSummary(
  pages: PageAuditResult[],
  durationMs: number,
): AuditSummaryExtended {
  const healthScore = computeHealthScore(pages);
  const healthLabel = healthLabelFromScore(healthScore);
  const { criticalFindings, adviceFindings } = countFindingsByPriority(pages);
  const { pagesSuitable, pagesWithAdvice, pagesWithCritical } =
    countPagesByPriority(pages);

  return {
    total: pages.length,
    pass: pagesSuitable,
    warn: pagesWithAdvice,
    fail: pagesWithCritical,
    durationMs,
    healthScore,
    healthLabel,
    criticalFindings,
    adviceFindings,
    pagesWithCritical,
    pagesWithAdvice,
    pagesSuitable,
  };
}

export function formatHealthSummaryLine(summary: AuditSummaryExtended): string {
  const score = summary.healthScore ?? 0;
  const label = summary.healthLabel ?? healthLabelFromScore(score);
  const critical = summary.criticalFindings ?? summary.fail;
  const advice = summary.adviceFindings ?? summary.warn;
  const pagesCritical = summary.pagesWithCritical ?? summary.fail;
  const total = summary.total;

  let concentration = "";
  if (pagesCritical > 0 && total > 0) {
    concentration =
      pagesCritical === total
        ? ` · kritik bulgu tüm sayfalarda`
        : ` · kritik bulgu ${pagesCritical}/${total} sayfada`;
  }

  return `Skor ${score} (${label}) · ${critical} kritik · ${advice} öneri${concentration}`;
}

export function hasExtendedSummary(
  summary: AuditReport["summary"],
): summary is AuditSummaryExtended {
  return typeof summary.healthScore === "number" && Boolean(summary.healthLabel);
}

/**
 * Özet alanlarını sayfalardan yeniden üretir (skor formülü güncellenince
 * eski JSON’daki şişirilmiş skorlar da düzelir).
 */
export function enrichSummary(report: AuditReport): AuditSummaryExtended {
  const rebuilt = buildAuditSummary(report.pages, report.summary.durationMs);
  return { ...report.summary, ...rebuilt };
}

export function formatHealthStatusHeadline(summary: AuditSummaryExtended): string {
  const score = summary.healthScore ?? 0;
  const label = summary.healthLabel ?? healthLabelFromScore(score);
  return `Durum: ${label} (skor ${score})`;
}

export function formatHealthStatusDetail(summary: AuditSummaryExtended): string {
  const total = summary.total;
  const critical = summary.criticalFindings ?? summary.fail;
  const advice = summary.adviceFindings ?? summary.warn;
  const pagesCritical = summary.pagesWithCritical ?? summary.fail;
  let concentration = "";
  if (pagesCritical > 0) {
    concentration =
      pagesCritical === total
        ? " · kritik bulgu tüm sayfalarda"
        : ` · kritik bulgu ${pagesCritical}/${total} sayfada yoğunlaşıyor`;
  }
  return `${total} sayfa tarandı · ${critical} kritik · ${advice} öneri${concentration}`;
}

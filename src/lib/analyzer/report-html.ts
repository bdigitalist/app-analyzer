import { promises as fs } from "node:fs";
import path from "node:path";
import {
  checkCounts,
  collectToolNotes,
  displaySeverityLabel,
  findingTitle,
  groupChecks,
  groupResultLine,
  isToolOrigin,
  listCriticalPages,
  pageDisplayUrl,
  uniqueTargetIssues,
} from "./report-display";
import {
  enrichSummary,
  formatHealthStatusDetail,
  formatHealthStatusHeadline,
  pageBadgeLabel,
  sortPagesByPriority,
} from "./health-score";
import {
  AUDIT_METHODOLOGY,
  PRIORITY_LABELS,
  REPORT_SECTIONS,
  SEVERITY_GLOSSARY,
} from "./methodology";
import { runDir, screenshotsDir } from "./store";
import type { AuditReport, Finding, Severity, StandardCheckResult } from "./types";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badge(sev: Severity, page = false): string {
  const label = page ? pageBadgeLabel(sev) : displaySeverityLabel(sev).toUpperCase();
  return `<span class="badge ${sev}">${esc(label)}</span>`;
}

function metaRow(label: string, value: string | undefined | null): string {
  if (!value) return "";
  return `<div class="meta-row"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
}

function formatFinding(f: Finding): string {
  const tool = isToolOrigin(f);
  const rich = Boolean(f.criterionId || f.acceptanceReason || f.observed);
  const cardClass = tool ? "result-card tool" : `result-card ${f.severity}`;
  const badgeHtml = tool
    ? `<span class="badge tool">ARAÇ</span>`
    : badge(f.severity);
  const toolHint = tool
    ? `<p class="tool-hint">Denetçi notu · ürün hatası değil</p>`
    : "";
  if (!rich) {
    return `<article class="${cardClass}">
      ${toolHint}
      <header class="result-head">
        <code>${esc(f.code)}</code>
        ${badgeHtml}
      </header>
      <p class="result-body">${esc(f.message)}</p>
    </article>`;
  }
  return `<article class="${cardClass}">
    ${toolHint}
    <header class="result-head">
      <div>
        <p class="framework">${esc(f.framework ?? (tool ? "Denetçi aracı" : "Bulgu"))}</p>
        <h4>${esc(findingTitle(f))}</h4>
      </div>
      ${badgeHtml}
    </header>
    <dl class="meta-grid">
      ${metaRow("Gözlem", f.observed ?? f.message)}
      ${metaRow("Eşik", f.threshold)}
      ${metaRow("Kabul gerekçesi", f.acceptanceReason)}
      ${metaRow("Yöntem", f.method)}
    </dl>
  </article>`;
}

function formatToolNote(note: Finding | StandardCheckResult): string {
  if ("code" in note && !("standard" in note)) {
    return formatFinding(note as Finding);
  }
  const c = note as StandardCheckResult;
  const title =
    c.criterionId && c.criterionName
      ? `${c.criterionId} — ${c.criterionName}`
      : c.title;
  return `<article class="result-card tool">
    <p class="tool-hint">Denetçi notu · ürün hatası değil</p>
    <header class="result-head">
      <div>
        <p class="framework">${esc(c.standard)}</p>
        <h4>${esc(title)}</h4>
      </div>
      <span class="badge tool">ARAÇ</span>
    </header>
    <dl class="meta-grid">
      ${metaRow("Gözlem", c.observed ?? c.message)}
      ${metaRow("Eşik", c.threshold)}
      ${metaRow("Kabul gerekçesi", c.acceptanceReason)}
      ${metaRow("Yöntem", c.method)}
    </dl>
  </article>`;
}

function formatCheck(c: StandardCheckResult): string {
  const title =
    c.criterionId && c.criterionName
      ? `${c.criterionId} — ${c.criterionName}`
      : c.title;
  return `<article class="result-card ${c.severity}">
    <header class="result-head">
      <div>
        <p class="framework">${esc(c.standard)}</p>
        <h4>${esc(title)}</h4>
      </div>
      ${badge(c.severity)}
    </header>
    <dl class="meta-grid">
      ${metaRow("Gözlem", c.observed ?? c.message)}
      ${metaRow("Eşik", c.threshold)}
      ${metaRow("Kabul gerekçesi", c.acceptanceReason)}
      ${metaRow("Yöntem", c.method)}
    </dl>
  </article>`;
}

/** PDF için kompakt satır — büyük kutular yok. */
function printIssueRow(f: Finding): string {
  const tool = isToolOrigin(f);
  const title = findingTitle(f);
  const detail = f.acceptanceReason || f.observed || f.message;
  const rowClass = tool ? "tool" : f.severity;
  const badgeHtml = tool
    ? `<span class="badge tool">ARAÇ</span>`
    : badge(f.severity);
  const prefix = tool ? "Denetçi · " : "";
  return `<tr class="${rowClass}">
    <td class="sev">${badgeHtml}</td>
    <td>
      <div class="row-title">${esc(prefix + (f.framework ? `${f.framework} · ${title}` : title))}</div>
      <div class="row-detail">${esc(detail)}</div>
    </td>
  </tr>`;
}

function printToolNoteRow(note: Finding | StandardCheckResult): string {
  if ("code" in note && !("standard" in note)) {
    return printIssueRow(note as Finding);
  }
  const c = note as StandardCheckResult;
  const title =
    c.criterionId && c.criterionName
      ? `${c.criterionId} — ${c.criterionName}`
      : c.title;
  const detail = [c.observed ?? c.message, c.acceptanceReason]
    .filter(Boolean)
    .join(" · ");
  return `<tr class="tool">
    <td class="sev"><span class="badge tool">ARAÇ</span></td>
    <td>
      <div class="row-title">${esc(`Denetçi · ${c.standard} · ${title}`)}</div>
      <div class="row-detail">${esc(detail)}</div>
    </td>
  </tr>`;
}

function printCheckRow(c: StandardCheckResult, compact = false): string {
  const title =
    c.criterionId && c.criterionName
      ? `${c.criterionId} — ${c.criterionName}`
      : c.title;
  if (compact) {
    return `<tr class="${c.severity}">
      <td class="sev">${badge(c.severity)}</td>
      <td>${esc(title)}</td>
      <td class="obs">${esc(c.observed ?? c.message)}</td>
    </tr>`;
  }
  const detail = [c.observed ?? c.message, c.acceptanceReason]
    .filter(Boolean)
    .join(" · ");
  return `<tr class="${c.severity}">
    <td class="sev">${badge(c.severity)}</td>
    <td>
      <div class="row-title">${esc(c.standard)} · ${esc(title)}</div>
      <div class="row-detail">${esc(detail)}</div>
    </td>
  </tr>`;
}

function sectionBlock(
  title: string,
  countLabel: string,
  body: string,
  meaning?: string,
): string {
  return `<section class="section">
    <div class="section-head">
      <div>
        <h3>${esc(title)}</h3>
        ${meaning ? `<p class="section-meaning">${esc(meaning)}</p>` : ""}
      </div>
      <span class="section-count">${esc(countLabel)}</span>
    </div>
    ${body}
  </section>`;
}

function buildKpiBlock(summary: ReturnType<typeof enrichSummary>): string {
  return `<div class="kpis">
    <div class="kpi score"><div class="n">${summary.healthScore ?? "—"}</div><div class="l">Sağlık skoru</div></div>
    <div class="kpi fail"><div class="n">${summary.criticalFindings ?? summary.fail}</div><div class="l">Kritik</div></div>
    <div class="kpi warn"><div class="n">${summary.adviceFindings ?? summary.warn}</div><div class="l">Öneri</div></div>
    <div class="kpi"><div class="n">${summary.total}</div><div class="l">Sayfa</div></div>
    <div class="kpi"><div class="n">${Math.round(summary.durationMs / 1000)}s</div><div class="l">Süre</div></div>
  </div>`;
}

/** İlk sayfa / kapak: KPI + kritik sayfa listesi. */
function buildExecutiveSummary(
  report: AuditReport,
  summary: ReturnType<typeof enrichSummary>,
  isPrint: boolean,
): string {
  const criticalPages = listCriticalPages(report.pages);
  const pagesCritical = summary.pagesWithCritical ?? summary.fail;

  const failList =
    criticalPages.length === 0
      ? `<p class="empty">Kritik sayfa yok — tüm sayfalar uygun veya yalnızca öneri içeriyor.</p>`
      : `<table class="sheet summary-sheet">
          <thead>
            <tr>
              <th>Sayfa</th>
              <th>URL</th>
              <th>Kritik</th>
              <th>Öneri</th>
            </tr>
          </thead>
          <tbody>
            ${criticalPages
              .map(
                (p) => `<tr class="fail">
              <td>
                <div class="row-title">${esc(p.label)} ${badge(p.severity, true)}</div>
                <div class="row-detail">${esc(p.group)}</div>
              </td>
              <td class="obs">${esc(p.url)}</td>
              <td class="sev">${p.critical}</td>
              <td class="sev">${p.advice}</td>
            </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;

  return `<section class="cover-summary${isPrint ? " cover-break" : ""}">
    <h2 class="cover-h">Genel özet</h2>
    <section class="health-summary">
      <p class="health-head">${esc(formatHealthStatusHeadline(summary))}</p>
      <p class="health-detail">${esc(formatHealthStatusDetail(summary))}</p>
      ${
        pagesCritical > 0
          ? `<p class="health-pages">Kritik sayfa: ${pagesCritical}/${summary.total}</p>`
          : `<p class="health-pages">Kritik sayfa yok</p>`
      }
    </section>
    ${buildKpiBlock(summary)}
    <div class="fail-pages">
      <div class="fail-pages-head">
        <h3>Kritik sayfalar</h3>
        <span class="section-count">${criticalPages.length}</span>
      </div>
      <p class="section-meaning">Öncelikli inceleme gereken sayfalar — detaylar sonraki bölümlerde.</p>
      ${failList}
    </div>
  </section>`;
}

async function screenshotDataUri(runId: string, rel: string | null): Promise<string | null> {
  if (!rel) return null;
  const name = rel.replace(/^screenshots\//, "");
  try {
    const buf = await fs.readFile(path.join(screenshotsDir(runId), name));
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

type ReportTheme = "dark" | "print";

async function buildReportCards(report: AuditReport): Promise<string[]> {
  const cards: string[] = [];
  for (const p of sortPagesByPriority(report.pages)) {
    const img = await screenshotDataUri(report.runId, p.screenshotRel);
    const checks = p.checks ?? [];
    const issues = uniqueTargetIssues(p.findings, checks);
    const toolNotes = collectToolNotes(p.findings, checks);
    const counts = checkCounts(checks);
    const groups = groupChecks(checks);

    const issuesBody =
      issues.length === 0
        ? `<p class="empty">Bu sayfada ek sorun kaydı yok. Kriter sonuçları aşağıda.</p>`
        : `<div class="result-list">${issues.map(formatFinding).join("")}</div>`;

    const toolNotesBody =
      toolNotes.length === 0
        ? ""
        : sectionBlock(
            REPORT_SECTIONS.toolNotes.title,
            `${toolNotes.length}`,
            `<div class="result-list">${toolNotes.map(formatToolNote).join("")}</div>`,
            REPORT_SECTIONS.toolNotes.meaning,
          );

    const checksBody =
      checks.length === 0
        ? `<p class="empty">Standart kontrol çalıştırılmadı.</p>`
        : `<div class="check-summary">
            <span class="pill pass">${counts.pass} uygun</span>
            <span class="pill warn">${counts.warn} öneri</span>
            <span class="pill fail">${counts.fail} kritik</span>
          </div>
          ${groups
            .map((g) => {
              const failChecks = g.checks.filter((c) => c.severity === "fail");
              const warnChecks = g.checks.filter((c) => c.severity === "warn");
              const passChecks = g.checks.filter((c) => c.severity === "pass");
              const passOpen = failChecks.length === 0 && warnChecks.length === 0;
              const tone =
                g.counts.fail > 0 ? "fail" : g.counts.warn > 0 ? "warn" : "pass";
              return `<div class="check-group ${tone}">
                <div class="check-group-head">
                  <h4>${esc(g.title)}</h4>
                  <span class="pill ${tone}">${esc(groupResultLine(g.counts))}</span>
                </div>
                <p class="check-group-meaning">${esc(g.meaning)}</p>
                ${
                  failChecks.length
                    ? `<div class="result-list">${failChecks.map(formatCheck).join("")}</div>`
                    : ""
                }
                ${
                  warnChecks.length
                    ? `<div class="result-list" style="margin-top:8px">${warnChecks.map(formatCheck).join("")}</div>`
                    : ""
                }
                ${
                  passChecks.length
                    ? `<details class="pass-fold"${passOpen ? " open" : ""}>
                         <summary>Geçen kriterler (${passChecks.length})</summary>
                         <div class="result-list compact">${passChecks.map(formatCheck).join("")}</div>
                       </details>`
                    : ""
                }
              </div>`;
            })
            .join("")}`;

    const shot = img
      ? `<img src="${img}" alt="${esc(p.label)}"/>`
      : `<div class="shot-empty">Screenshot yok</div>`;

    cards.push(`<article class="card ${p.severity}" data-sev="${p.severity}" data-group="${esc(p.group)}">
      <header class="card-head">
        <div>
          <h2>${esc(p.label)} ${badge(p.severity, true)}</h2>
          <p class="path">${esc(pageDisplayUrl(p))}</p>
        </div>
        <div class="card-meta">
          <span>HTTP ${p.httpStatus ?? "—"}</span>
          <span>${p.durationMs} ms</span>
          <span>${esc(p.group)}</span>
        </div>
      </header>
      <div class="body">
        <aside class="shot">${shot}</aside>
        <div class="detail">
          ${sectionBlock(
            REPORT_SECTIONS.issues.title,
            `${issues.length}`,
            issuesBody,
            REPORT_SECTIONS.issues.meaning,
          )}
          ${toolNotesBody}
          ${sectionBlock(
            REPORT_SECTIONS.standards.title,
            `${counts.pass}/${counts.total} geçti`,
            checksBody,
            REPORT_SECTIONS.standards.meaning,
          )}
        </div>
      </div>
    </article>`);
  }
  return cards;
}

/** PDF: akışkan belge düzeni — büyük kutular / break-inside:avoid yok. */
async function buildPrintPages(report: AuditReport): Promise<string> {
  const blocks: string[] = [];
  for (const p of sortPagesByPriority(report.pages)) {
    const img = await screenshotDataUri(report.runId, p.screenshotRel);
    const checks = p.checks ?? [];
    const issues = uniqueTargetIssues(p.findings, checks);
    const toolNotes = collectToolNotes(p.findings, checks);
    const counts = checkCounts(checks);
    const groups = groupChecks(checks);
    const failWarn = checks.filter(
      (c) => c.severity !== "pass" && !isToolOrigin(c),
    );
    const passOnly = checks.filter(
      (c) => c.severity === "pass" && !isToolOrigin(c),
    );

    blocks.push(`<section class="page-block ${p.severity}">
      <header class="page-head">
        <div>
          <h2>${esc(p.label)} ${badge(p.severity, true)}</h2>
          <p class="path">${esc(pageDisplayUrl(p))}</p>
        </div>
        <p class="page-meta">HTTP ${p.httpStatus ?? "—"} · ${p.durationMs} ms · ${esc(p.group)} · kriter ${counts.pass}/${counts.total}</p>
      </header>
      ${
        img
          ? `<figure class="shot-fig"><img src="${img}" alt="${esc(p.label)}"/></figure>`
          : ""
      }
      ${
        issues.length
          ? `<h3 class="block-h">Uygulama bulguları (${issues.length})</h3>
             <table class="sheet"><tbody>${issues.map(printIssueRow).join("")}</tbody></table>`
          : `<p class="empty">Ek uygulama sorunu yok.</p>`
      }
      ${
        toolNotes.length
          ? `<h3 class="block-h">Denetçi notları (${toolNotes.length})</h3>
             <p class="hint">${esc(REPORT_SECTIONS.toolNotes.meaning)}</p>
             <table class="sheet"><tbody>${toolNotes.map(printToolNoteRow).join("")}</tbody></table>`
          : ""
      }
      ${groups
        .map((g) => {
          const interesting = g.checks.filter((c) => c.severity !== "pass");
          const passed = g.checks.filter((c) => c.severity === "pass");
          return `<h3 class="block-h">${esc(g.title)} <span class="muted">— ${esc(groupResultLine(g.counts))}</span></h3>
            <p class="hint">${esc(g.meaning)}</p>
            ${
              interesting.length
                ? `<table class="sheet"><tbody>${interesting.map((c) => printCheckRow(c)).join("")}</tbody></table>`
                : ""
            }
            ${
              passed.length
                ? `<table class="sheet compact"><thead><tr><th></th><th>Geçen kriter</th><th>Gözlem</th></tr></thead><tbody>${passed
                    .map((c) => printCheckRow(c, true))
                    .join("")}</tbody></table>`
                : ""
            }`;
        })
        .join("")}
      ${
        checks.length === 0
          ? `<p class="empty">Standart kontrol çalıştırılmadı.</p>`
          : failWarn.length === 0 && passOnly.length > 0
            ? ""
            : ""
      }
    </section>`);
  }
  return blocks.join("\n");
}

function sharedCss(): string {
  return `
*{box-sizing:border-box}
.badge{display:inline-block;font-size:.65rem;font-weight:800;letter-spacing:.04em;padding:3px 8px;border-radius:999px;vertical-align:middle;border:1px solid transparent}
.pill{display:inline-flex;align-items:center;gap:4px;font-size:.72rem;font-weight:700;padding:4px 10px;border-radius:999px;border:1px solid transparent}
.section{margin:0 0 16px}.section:last-child{margin-bottom:0}
.section-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin:0 0 8px}
.section-head h3{margin:0;font-size:.95rem}
.section-meaning{margin:4px 0 0;font-size:.75rem;opacity:.75;line-height:1.35;max-width:42rem}
.section-count{font-size:.75rem;opacity:.75;white-space:nowrap}
.group-label{margin:12px 0 6px;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.check-group{margin:0 0 12px;padding:10px 12px;border-radius:12px;border:1px solid}
.check-group:last-child{margin-bottom:0}
.check-group-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px}
.check-group-head h4{margin:0;font-size:.88rem}
.check-group-meaning{margin:0 0 8px;font-size:.75rem;opacity:.78;line-height:1.35}
.result-list{display:grid;gap:8px}
.result-card{border-radius:12px;padding:10px 12px;border:1px solid}
.result-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:6px}
.result-head h4{margin:0;font-size:.88rem;font-weight:650;line-height:1.35}
.framework{margin:0 0 2px;font-size:.68rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;opacity:.75}
.meta-grid{margin:0;display:grid;gap:4px}
.meta-row{display:grid;grid-template-columns:110px 1fr;gap:8px;font-size:.78rem;line-height:1.4}
.meta-row dt{font-weight:650;opacity:.7}
.meta-row dd{margin:0;word-break:break-word}
.result-body{margin:0;font-size:.82rem;line-height:1.45}
.empty{margin:0;font-size:.82rem;opacity:.7}
.pass-fold{margin-top:10px;border-radius:10px;border:1px solid;padding:6px 10px}
.pass-fold summary{cursor:pointer;font-size:.8rem;font-weight:650;padding:4px 0}
.pass-fold .result-list{margin-top:8px}
.check-summary{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.card-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 16px;border-bottom:1px solid}
.card-head h2{margin:0 0 4px;font-size:1.05rem}
.path{margin:0;font-size:.78rem;word-break:break-all;opacity:.75}
.card-meta{display:flex;flex-wrap:wrap;gap:8px;font-size:.75rem;opacity:.75;align-content:flex-start}
.body{display:grid;grid-template-columns:minmax(200px,280px) 1fr;gap:16px;padding:14px 16px}
@media(max-width:760px){.body{grid-template-columns:1fr}.meta-row{grid-template-columns:1fr}}
.shot img{width:100%;border-radius:10px;border:1px solid;display:block}
.shot-empty{min-height:120px;display:grid;place-items:center;border:1px dashed;border-radius:10px;font-size:.85rem;opacity:.7}
.methodology{border-radius:14px;padding:14px 16px;margin-bottom:18px;border:1px solid}
.methodology h2{margin:0 0 10px;font-size:1rem}
.method-grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));margin:0;padding:0;list-style:none}
.method-grid li{border-radius:10px;padding:10px 12px;border:1px solid;font-size:.8rem;line-height:1.4}
.method-grid strong{display:block;margin-bottom:3px;font-size:.82rem}
.legend{margin:10px 0 0;font-size:.78rem;opacity:.8}
`;
}

function darkThemeCss(): string {
  return `
:root{--bg:#070a0e;--panel:#0f1620;--line:rgba(255,255,255,.1);--fg:#e8f5ec;--muted:#9bb5a4;--pass:#3dff8a;--warn:#ff9a4d;--fail:#ff5c5c;--teal:#3dff8a}
${sharedCss()}
body{margin:0;background:radial-gradient(900px 480px at 12% -8%,rgba(61,255,138,.1),transparent 55%),var(--bg);color:var(--fg);font-family:"Segoe UI",system-ui,sans-serif;line-height:1.5}
.wrap{max-width:1120px;margin:0 auto;padding:32px 18px 64px}
.report-brand{font-size:.72rem;letter-spacing:.14em;text-transform:uppercase;color:var(--teal);font-weight:700;margin:0 0 6px}
h1{font-size:1.75rem;margin:0 0 6px;color:var(--fg)}
.sub{color:var(--muted);margin:0 0 20px;font-size:.88rem;word-break:break-word}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin-bottom:18px}
.kpi{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.kpi .n{font-size:1.65rem;font-weight:800;line-height:1}.kpi .l{margin-top:4px;font-size:.75rem;color:var(--muted)}
.kpi.pass .n{color:var(--pass)}.kpi.warn .n{color:var(--warn)}.kpi.fail .n{color:var(--fail)}.kpi.score .n{color:var(--teal)}
.health-summary{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin-bottom:14px}
.health-head{margin:0;font-size:1.05rem;font-weight:700;color:var(--fg)}
.health-detail{margin:6px 0 0;font-size:.85rem;color:var(--muted)}
.health-pages{margin:4px 0 0;font-size:.78rem;color:var(--muted)}
.cover-summary{margin:0 0 18px}
.cover-h{margin:0 0 10px;font-size:1.05rem;color:var(--fg)}
.fail-pages{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin-top:12px}
.fail-pages-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:0 0 4px}
.fail-pages-head h3{margin:0;font-size:.95rem;color:var(--fg)}
.summary-sheet{width:100%;border-collapse:collapse;margin:8px 0 0}
.summary-sheet th,.summary-sheet td{border:1px solid var(--line);padding:8px 10px;vertical-align:top;text-align:left;font-size:.82rem}
.summary-sheet th{color:var(--muted);font-weight:700}
.summary-sheet .row-title{font-weight:650;color:var(--fg)}
.summary-sheet .row-detail,.summary-sheet .obs{color:var(--muted);word-break:break-all}
.summary-sheet tr.fail td{background:rgba(255,92,92,.06)}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}
.toolbar button,.toolbar select{background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:999px;padding:7px 14px;cursor:pointer;font-size:.8rem}
.toolbar button.active{border-color:var(--teal);color:var(--teal)}
.badge.pass{background:rgba(61,255,138,.14);color:var(--pass);border-color:rgba(61,255,138,.35)}
.badge.warn{background:rgba(255,154,77,.14);color:var(--warn);border-color:rgba(255,154,77,.35)}
.badge.fail{background:rgba(255,92,92,.14);color:var(--fail);border-color:rgba(255,92,92,.35)}
.pill.pass{background:rgba(61,255,138,.12);color:var(--pass);border-color:rgba(61,255,138,.3)}
.pill.warn{background:rgba(255,154,77,.12);color:var(--warn);border-color:rgba(255,154,77,.3)}
.pill.fail{background:rgba(255,92,92,.12);color:var(--fail);border-color:rgba(255,92,92,.3)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;margin-bottom:16px;overflow:hidden}
.card.fail{border-color:rgba(255,92,92,.45)}.card.warn{border-color:rgba(255,154,77,.4)}
.card-head{border-color:var(--line)}.path,.card-meta{color:var(--muted)}
.shot img{border-color:var(--line);background:#000}.shot-empty{border-color:var(--line);color:var(--muted)}
.result-card{background:rgba(255,255,255,.025);border-color:var(--line)}
.result-card.fail{border-color:rgba(255,92,92,.35);background:rgba(255,92,92,.06)}
.result-card.warn{border-color:rgba(255,154,77,.35);background:rgba(255,154,77,.06)}
.result-card.pass{border-color:rgba(61,255,138,.28);background:rgba(61,255,138,.05)}
.result-card.tool{border-color:rgba(148,163,184,.35);background:rgba(148,163,184,.06)}
.badge.tool{background:rgba(148,163,184,.18);color:#cbd5e1;border-color:rgba(148,163,184,.4)}
.tool-hint{margin:0 0 6px;font-size:.72rem;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);font-weight:700}
.group-label.fail-tone{color:var(--fail)}.group-label.warn-tone{color:var(--warn)}
.check-group{border-color:var(--line);background:rgba(255,255,255,.02)}
.check-group.fail{border-color:rgba(255,92,92,.3)}.check-group.warn{border-color:rgba(255,154,77,.3)}.check-group.pass{border-color:rgba(61,255,138,.22)}
.section-meaning,.check-group-meaning{color:var(--muted)}
.pass-fold{border-color:var(--line);background:rgba(255,255,255,.02)}
.methodology{background:var(--panel);border-color:var(--line)}
.method-grid li{background:rgba(255,255,255,.03);border-color:var(--line);color:var(--muted)}
.method-grid strong{color:var(--fg)}
.method-meaning{display:block;margin:4px 0 0;color:var(--fg);opacity:.9}
.section-head h3{color:var(--fg)}.section-count{color:var(--muted)}
.meta-row dt{color:var(--muted)}.meta-row dd{color:var(--fg)}
code{background:rgba(255,255,255,.06);padding:1px 6px;border-radius:4px;font-size:.78rem}
`;
}

/** PDF’e özel: belge akışı, satır tabloları, boş sayfa bırakmayan kırılma. */
function printThemeCss(): string {
  return `
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#111827;font-family:"Segoe UI",Arial,Helvetica,sans-serif;line-height:1.4;font-size:9.5pt}
.wrap{max-width:100%;margin:0;padding:0}
.report-brand{font-size:8pt;letter-spacing:.1em;text-transform:uppercase;color:#0f766e;font-weight:700;margin:0 0 2px}
h1{font-size:16pt;margin:0 0 4px;color:#111827;page-break-after:avoid}
.sub{color:#4b5563;margin:0 0 10px;font-size:8.5pt;word-break:break-word}
.kpis{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.kpi{flex:1 1 70px;min-width:70px;background:#f8fafc;border:1px solid #d1d5db;border-radius:6px;padding:6px 8px}
.kpi .n{font-size:13pt;font-weight:800;color:#111827;line-height:1}.kpi .l{margin-top:1px;font-size:7.5pt;color:#6b7280}
.kpi.pass .n{color:#15803d}.kpi.warn .n{color:#b45309}.kpi.fail .n{color:#b91c1c}.kpi.score .n{color:#0f766e}
.health-summary{border:1px solid #e5e7eb;border-radius:6px;padding:8px 10px;margin:0 0 10px;background:#f9fafb;page-break-inside:avoid}
.health-head{margin:0;font-size:10pt;font-weight:700;color:#111827}
.health-detail{margin:4px 0 0;font-size:8pt;color:#4b5563}
.health-pages{margin:2px 0 0;font-size:7.5pt;color:#6b7280}
.cover-summary{margin:0 0 12px}
.cover-summary.cover-break{page-break-after:always;break-after:page}
.cover-h{margin:0 0 6px;font-size:11pt;color:#111827;page-break-after:avoid}
.fail-pages{border:1px solid #e5e7eb;border-radius:6px;padding:8px 10px;margin:8px 0 0;background:#fff;page-break-inside:avoid}
.fail-pages-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px;margin:0 0 2px}
.fail-pages-head h3{margin:0;font-size:9.5pt;color:#111827}
.fail-pages .section-meaning{margin:0 0 6px;font-size:7.5pt;color:#6b7280}
.summary-sheet{width:100%;border-collapse:collapse;margin:4px 0 0;table-layout:fixed}
.summary-sheet th,.summary-sheet td{border:1px solid #e5e7eb;padding:4px 6px;vertical-align:top;font-size:8pt;text-align:left}
.summary-sheet th{background:#f3f4f6;font-weight:700;color:#374151}
.summary-sheet td.sev{width:48px;text-align:center;font-weight:700}
.summary-sheet .row-title{font-weight:650;color:#111827;margin:0 0 2px}
.summary-sheet .row-detail,.summary-sheet .obs{color:#6b7280;font-size:7.5pt;word-break:break-all}
.summary-sheet tr.fail td{background:#fef2f2}
.fail-pages .section-count{font-size:8pt;color:#6b7280}
.fail-pages .empty{margin:4px 0;font-size:8pt;color:#6b7280}
.toolbar{display:none !important}
.badge{display:inline-block;font-size:7pt;font-weight:800;padding:1px 6px;border-radius:999px;border:1px solid transparent;vertical-align:middle}
.badge.pass{background:#dcfce7;color:#166534;border-color:#86efac}
.badge.warn{background:#fef3c7;color:#92400e;border-color:#fcd34d}
.badge.fail{background:#fee2e2;color:#991b1b;border-color:#fca5a5}
.badge.tool{background:#e2e8f0;color:#334155;border-color:#94a3b8}
.methodology{border:1px solid #e5e7eb;border-radius:6px;padding:8px 10px;margin:0 0 12px;background:#f9fafb;page-break-inside:avoid}
.methodology h2{margin:0 0 6px;font-size:10pt}
.method-list{margin:0;padding-left:16px}
.method-list li{margin:2px 0;font-size:8pt;color:#374151}
.legend{margin:6px 0 0;font-size:7.5pt;color:#4b5563}
.page-block{margin:0 0 14px;padding:0 0 10px;border-bottom:1px solid #e5e7eb;page-break-inside:auto;break-inside:auto}
.page-block:last-child{border-bottom:0}
.page-head{margin:0 0 6px;page-break-after:avoid}
.page-head h2{margin:0 0 2px;font-size:11pt;color:#111827}
.path{margin:0;font-size:8pt;color:#6b7280;word-break:break-all}
.page-meta{margin:4px 0 0;font-size:7.5pt;color:#6b7280}
.shot-fig{margin:6px 0 8px;page-break-inside:avoid}
.shot-fig img{display:block;width:100%;max-height:160px;object-fit:contain;object-position:top;border:1px solid #d1d5db;border-radius:4px;background:#f3f4f6}
.block-h{margin:10px 0 4px;font-size:9.5pt;color:#111827;page-break-after:avoid}
.block-h .muted{font-weight:500;color:#6b7280;font-size:8pt}
.hint{margin:0 0 5px;font-size:7.5pt;color:#6b7280}
.empty{margin:4px 0;font-size:8pt;color:#6b7280}
.sheet{width:100%;border-collapse:collapse;margin:0 0 8px;table-layout:fixed}
.sheet th,.sheet td{border:1px solid #e5e7eb;padding:4px 6px;vertical-align:top;font-size:8pt;text-align:left}
.sheet th{background:#f3f4f6;font-weight:700;color:#374151}
.sheet td.sev{width:52px;white-space:nowrap}
.sheet td.obs{width:34%;color:#4b5563;word-break:break-word}
.sheet .row-title{font-weight:650;color:#111827;margin:0 0 2px}
.sheet .row-detail{color:#4b5563;font-size:7.5pt;line-height:1.35;word-break:break-word}
.sheet.compact th,.sheet.compact td{padding:3px 5px;font-size:7.5pt}
.sheet tr.fail td{background:#fef2f2}
.sheet tr.warn td{background:#fffbeb}
.sheet tr.pass td{background:#f0fdf4}
.sheet tr.tool td{background:#f8fafc}
.sheet tr{page-break-inside:avoid;break-inside:avoid}
`;
}

/** Fully self-contained HTML (screenshots inlined) so the file is portable. */
export async function buildStandaloneHtml(
  report: AuditReport,
  theme: ReportTheme = "dark",
): Promise<string> {
  const summary = enrichSummary(report);
  const isPrint = theme === "print";
  const cards = isPrint ? [] : await buildReportCards(report);
  const printBody = isPrint ? await buildPrintPages(report) : "";
  const groups = [...new Set(report.pages.map((p) => p.group))];

  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Bdigi Uygulama Denetçisi · ${esc(report.runId)}</title>
<style>
${isPrint ? printThemeCss() : darkThemeCss()}
</style>
</head>
<body>
<div class="wrap">
  <p class="report-brand">Bdigi Uygulama Denetçisi · Denetim Raporu</p>
  <h1>Uygulama denetim sonucu</h1>
  <p class="sub">${esc(report.runId)} · ${esc(report.generatedAt)} · ${esc(report.baseUrl)} · ${esc(report.emailMasked)} · ${report.viewport.width}×${report.viewport.height}</p>
  <section class="methodology">
    <h2>Denetim metodolojisi</h2>
    ${
      isPrint
        ? `<ul class="method-list">${AUDIT_METHODOLOGY.map(
            (m) =>
              `<li><strong>${esc(m.framework)}</strong> — ${esc(m.meaning)}</li>`,
          ).join("")}</ul>`
        : `<ul class="method-grid">${AUDIT_METHODOLOGY.map(
            (m) =>
              `<li><strong>${esc(m.framework)}</strong><span class="method-meaning">${esc(m.meaning)}</span></li>`,
          ).join("")}</ul>`
    }
    <p class="legend">
      <strong>${esc(PRIORITY_LABELS.pass)}</strong> — ${esc(SEVERITY_GLOSSARY.pass)}
      · <strong>${esc(PRIORITY_LABELS.warn)}</strong> — ${esc(SEVERITY_GLOSSARY.warn)}
      · <strong>${esc(PRIORITY_LABELS.fail)}</strong> — ${esc(SEVERITY_GLOSSARY.fail)}
    </p>
  </section>
  ${buildExecutiveSummary(report, summary, isPrint)}
  ${
    isPrint
      ? ""
      : `<div class="toolbar">
    <button data-f="all" class="active">Tümü</button>
    <button data-f="fail">Kritik</button>
    <button data-f="warn">Öneri</button>
    <button data-f="pass">Uygun</button>
    <select id="g"><option value="all">Tüm gruplar</option>${groups
      .map((g) => `<option value="${esc(g)}">${esc(g)}</option>`)
      .join("")}</select>
  </div>`
  }
  <div id="cards">${isPrint ? printBody : cards.join("\n")}</div>
</div>
${
  isPrint
    ? ""
    : `<script>
var cards=[].slice.call(document.querySelectorAll('.card'));var sev='all',grp='all';
function apply(){cards.forEach(function(c){var a=sev==='all'||c.dataset.sev===sev;var b=grp==='all'||c.dataset.group===grp;c.style.display=a&&b?'':'none';});}
document.querySelectorAll('[data-f]').forEach(function(btn){btn.addEventListener('click',function(){document.querySelectorAll('[data-f]').forEach(function(b){b.classList.remove('active')});btn.classList.add('active');sev=btn.getAttribute('data-f');apply();});});
document.getElementById('g').addEventListener('change',function(e){grp=e.target.value;apply();});
</script>`
}
</body>
</html>`;
}

export async function readReportJson(runId: string): Promise<AuditReport | null> {
  try {
    const raw = await fs.readFile(path.join(runDir(runId), "report.json"), "utf8");
    return JSON.parse(raw) as AuditReport;
  } catch {
    return null;
  }
}

async function launchChromium() {
  const { chromium } = await import("playwright");
  try {
    return await chromium.launch({
      headless: true,
      args: ["--disable-dev-shm-usage"],
    });
  } catch (launchErr) {
    const msg = launchErr instanceof Error ? launchErr.message : String(launchErr);
    if (!msg.includes("Executable doesn't exist")) throw launchErr;
    try {
      return await chromium.launch({
        channel: "chrome",
        headless: true,
        args: ["--disable-dev-shm-usage"],
      });
    } catch {
      return await chromium.launch({
        channel: "msedge",
        headless: true,
        args: ["--disable-dev-shm-usage"],
      });
    }
  }
}

/** Standalone HTML → A4 PDF (Playwright print, belge akışı). */
export async function buildReportPdf(report: AuditReport): Promise<Buffer> {
  const html = await buildStandaloneHtml(report, "print");

  const browser = await launchChromium();
  try {
    const page = await browser.newPage({
      viewport: { width: 794, height: 1123 },
    });
    await page.setContent(html, { waitUntil: "networkidle", timeout: 120_000 });
    await page.waitForTimeout(200);
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: false,
      margin: {
        top: "10mm",
        right: "9mm",
        bottom: "10mm",
        left: "9mm",
      },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

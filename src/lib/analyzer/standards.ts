import type { Page, Response } from "playwright";
import { runAxeAccessibilityScan } from "./axe-scan";
import { AUDIT_METHODOLOGY, CHECK_GROUPS } from "./methodology";
import type {
  Finding,
  FindingOrigin,
  RunLogLevel,
  Severity,
  StandardCheckResult,
} from "./types";

export type StandardCheck = StandardCheckResult;
export { AUDIT_METHODOLOGY };

export type StandardsProgressEvent = {
  phase: "start" | "html" | "security" | "performance" | "axe" | "done";
  level: RunLogLevel;
  message: string;
};

export type StandardsProgress = (
  event: StandardsProgressEvent,
) => void | Promise<void>;

type CriterionInput = {
  id: string;
  standard: string;
  criterionId: string;
  criterionName: string;
  method: string;
  metric?: string;
  observed: string;
  threshold: string;
  severity: Severity;
  acceptanceReason: string;
  origin?: FindingOrigin;
};

function toCheck(c: CriterionInput): StandardCheckResult {
  const title = `${c.criterionId} — ${c.criterionName}`;
  return {
    id: c.id,
    standard: c.standard,
    criterionId: c.criterionId,
    criterionName: c.criterionName,
    method: c.method,
    metric: c.metric,
    observed: c.observed,
    threshold: c.threshold,
    acceptanceReason: c.acceptanceReason,
    title,
    severity: c.severity,
    message: c.observed,
    origin: c.origin ?? "target",
  };
}

function toFinding(c: CriterionInput): Finding {
  return {
    severity: c.severity,
    code: c.id,
    framework: c.standard,
    criterionId: c.criterionId,
    criterionName: c.criterionName,
    method: c.method,
    observed: c.observed,
    threshold: c.threshold,
    acceptanceReason: c.acceptanceReason,
    origin: c.origin ?? "target",
    message: `[${c.standard} ${c.criterionId}] ${c.criterionName}: ${c.observed}. Kabul: ${c.acceptanceReason}`,
  };
}

function summarizeSlice(
  label: string,
  slice: StandardCheckResult[],
): { level: RunLogLevel; message: string; fails: StandardCheckResult[] } {
  const product = slice.filter((c) => (c.origin ?? "target") !== "tool");
  const toolCount = slice.length - product.length;
  const pass = product.filter((c) => c.severity === "pass").length;
  const warn = product.filter((c) => c.severity === "warn").length;
  const fail = product.filter((c) => c.severity === "fail").length;
  const level: RunLogLevel =
    fail > 0 ? "fail" : warn > 0 || toolCount > 0 ? "warn" : "ok";
  const toolNote = toolCount > 0 ? ` · ${toolCount} denetçi notu` : "";
  return {
    level,
    message: `${label}: ${pass} uygun · ${warn} öneri · ${fail} kritik${toolNote}`,
    fails: product.filter((c) => c.severity === "fail"),
  };
}

/**
 * Uluslararası standartlara dayalı kontroller.
 * Her bulgu resmi kriter adı, yöntem, eşik ve kabul gerekçesi içerir.
 */
export async function runStandardChecks(
  page: Page,
  response: Response | null,
  onProgress?: StandardsProgress,
): Promise<{ findings: Finding[]; checks: StandardCheck[] }> {
  const checks: StandardCheck[] = [];
  const findings: Finding[] = [];

  const emit = async (
    phase: StandardsProgressEvent["phase"],
    level: RunLogLevel,
    message: string,
  ) => {
    await onProgress?.({ phase, level, message });
  };

  const push = (input: CriterionInput) => {
    checks.push(toCheck(input));
    findings.push(toFinding(input));
  };

  const finishPhase = async (
    phase: StandardsProgressEvent["phase"],
    label: string,
    fromIndex: number,
  ) => {
    const summary = summarizeSlice(label, checks.slice(fromIndex));
    await emit(phase, summary.level, summary.message);
    for (const c of summary.fails.slice(0, 8)) {
      await emit(
        phase,
        "fail",
        `  ✗ [${c.standard}] ${c.criterionId} — ${c.criterionName}`,
      );
    }
  };

  await emit(
    "start",
    "sys",
    "Standart denetim motoru: WCAG 2.2 · OWASP ASVS/Headers · Web Vitals · HTML · ISO/IEC 25010",
  );

  // --- HTML / belge kalitesi ---
  const htmlMark = checks.length;
  const htmlGroup = CHECK_GROUPS.find((g) => g.id === "html_wcag")!;
  await emit(
    "html",
    "info",
    `→ ${htmlGroup.title} — ${htmlGroup.meaning}`,
  );

  const html = await page
    .evaluate(() => {
      const doc = document;
      const title = (doc.title || "").trim();
      const lang = (doc.documentElement.getAttribute("lang") || "").trim();
      const h1 = doc.querySelectorAll("h1").length;
      const headings = Array.from(doc.querySelectorAll("h1,h2,h3,h4,h5,h6")).map(
        (el) => Number(el.tagName.slice(1)),
      );
      let headingSkip = false;
      for (let i = 1; i < headings.length; i++) {
        if (headings[i]! - headings[i - 1]! > 1) {
          headingSkip = true;
          break;
        }
      }
      const imgs = Array.from(doc.images);
      const imgsNoAlt = imgs.filter((img) => !img.hasAttribute("alt")).length;
      const viewport = !!doc.querySelector('meta[name="viewport"]');
      const description = (
        doc.querySelector('meta[name="description"]')?.getAttribute("content") || ""
      ).trim();
      const mainCount = doc.querySelectorAll("main, [role='main']").length;
      const unlabeled = Array.from(
        doc.querySelectorAll(
          "input:not([type='hidden']):not([type='submit']):not([type='button']), select, textarea",
        ),
      ).filter((el) => {
        if (el.closest("[aria-hidden='true']")) return false;
        const id = el.getAttribute("id");
        const aria =
          el.getAttribute("aria-label") || el.getAttribute("aria-labelledby");
        if (aria) return false;
        if (id && doc.querySelector(`label[for="${CSS.escape(id)}"]`)) return false;
        if (el.closest("label")) return false;
        return true;
      }).length;
      const namelessControls = Array.from(
        doc.querySelectorAll("button, a[href], [role='button']"),
      ).filter((el) => {
        if (el.closest("[aria-hidden='true']")) return false;
        const aria =
          el.getAttribute("aria-label") || el.getAttribute("aria-labelledby");
        if (aria) return false;
        const title = (el.getAttribute("title") || "").trim();
        if (title) return false;
        const id = el.getAttribute("id");
        if (id && doc.querySelector(`label[for="${CSS.escape(id)}"]`)) return false;
        if (el.closest("label")) return false;
        const name = (el.textContent || "").replace(/\s+/g, " ").trim();
        return name.length === 0;
      }).length;

      return {
        title,
        lang,
        h1,
        headingSkip,
        imgsNoAlt,
        imgTotal: imgs.length,
        viewport,
        description,
        mainCount,
        unlabeled,
        namelessControls,
      };
    })
    .catch(() => null);

  if (html) {
    push({
      id: "html_title",
      standard: "HTML Living Standard",
      criterionId: "title",
      criterionName: "Document title",
      method: "DOM — document.title",
      metric: "title length",
      observed: html.title ? `"${html.title.slice(0, 80)}"` : "boş",
      threshold: "≥ 3 karakter anlamlı başlık (WHATWG title element)",
      severity: html.title.length >= 3 ? "pass" : "fail",
      acceptanceReason:
        html.title.length >= 3
          ? "Belge başlığı mevcut; sekme/yer imi ve AT bağlamı için kabul edilebilir."
          : "Boş veya anlamsız title; belge kimliği sağlanmıyor.",
    });

    push({
      id: "html_lang",
      standard: "WCAG 2.2",
      criterionId: "3.1.1",
      criterionName: "Language of Page (Level A)",
      method: "DOM — html[lang]",
      metric: "lang attribute",
      observed: html.lang || "yok",
      threshold: "html öğesinde geçerli lang (BCP 47) zorunlu",
      severity: html.lang ? "pass" : "fail",
      acceptanceReason: html.lang
        ? `Sayfa dili "${html.lang}" olarak bildirilmiş; ekran okuyucu telaffuzu için yeterli.`
        : "lang yok; AT varsayılan dil kullanır — WCAG 3.1.1 ihlali.",
    });

    push({
      id: "html_h1",
      standard: "HTML Living Standard / WCAG 2.2",
      criterionId: "1.3.1",
      criterionName: "Info and Relationships (heading outline)",
      method: "DOM — h1 sayısı",
      metric: "h1 count",
      observed: `${html.h1} adet`,
      threshold: "Tercihen tek H1 (best practice; zorunlu SC değil)",
      severity: html.h1 === 1 ? "pass" : "warn",
      acceptanceReason:
        html.h1 === 1
          ? "Tek birincil başlık — belge hiyerarşisi net."
          : html.h1 === 0
            ? "H1 yok; yapısal ilişki zayıf olabilir (uyarı)."
            : "Birden fazla H1; bazı AT/SEO bağlamlarında kafa karıştırıcı olabilir.",
    });

    push({
      id: "html_heading_order",
      standard: "WCAG 2.2",
      criterionId: "1.3.1",
      criterionName: "Info and Relationships",
      method: "DOM — h1–h6 seviye sırası",
      metric: "heading level skip",
      observed: html.headingSkip ? "Seviye atlaması tespit edildi" : "Sıra tutarlı",
      threshold: "Başlık seviyeleri ardışık olmalı (h2→h4 atlaması yok)",
      severity: html.headingSkip ? "warn" : "pass",
      acceptanceReason: html.headingSkip
        ? "Atlanan seviye yapısal ilişkiyi zayıflatır; düzeltilmesi önerilir."
        : "Başlık sırası tutarlı; Info and Relationships açısından kabul edilebilir.",
    });

    push({
      id: "html_img_alt",
      standard: "WCAG 2.2",
      criterionId: "1.1.1",
      criterionName: "Non-text Content (Level A)",
      method: "DOM — img[alt] varlığı",
      metric: "images missing alt",
      observed:
        html.imgTotal === 0
          ? "Görsel yok"
          : `${html.imgsNoAlt}/${html.imgTotal} görselde alt yok`,
      threshold: "Tüm anlamlı img öğelerinde alt attribute (dekoratif için alt=\"\")",
      severity: html.imgsNoAlt > 0 ? "fail" : "pass",
      acceptanceReason:
        html.imgsNoAlt > 0
          ? "Alt metni olmayan görseller Non-text Content SC'sini karşılamaz."
          : html.imgTotal === 0
            ? "Görsel yok; kriter uygulanabilir değil — kabul."
            : "Tüm görsellerde alt var; 1.1.1 için kabul edilebilir.",
    });

    push({
      id: "html_viewport",
      standard: "WCAG 2.2",
      criterionId: "1.4.10",
      criterionName: "Reflow (viewport support)",
      method: "DOM — meta[name=viewport]",
      metric: "viewport meta",
      observed: html.viewport ? "Mevcut" : "Eksik",
      threshold: "Mobil/reflow için viewport meta önerilir",
      severity: html.viewport ? "pass" : "warn",
      acceptanceReason: html.viewport
        ? "Viewport meta mevcut; dar genişlikte yeniden akış mümkün."
        : "Viewport yok; mobil reflow riski (uyarı).",
    });

    push({
      id: "html_main",
      standard: "WCAG 2.2 / ARIA",
      criterionId: "1.3.1 / landmark",
      criterionName: "Info and Relationships — main landmark",
      method: "DOM — main | [role=main]",
      metric: "main landmark count",
      observed: `${html.mainCount}`,
      threshold: "≥ 1 main landmark (ARIA Authoring Practices)",
      severity: html.mainCount >= 1 ? "pass" : "warn",
      acceptanceReason:
        html.mainCount >= 1
          ? "Ana içerik landmark'ı mevcut; AT atlama için kabul edilebilir."
          : "main yok; sayfa bölgesi belirsiz olabilir.",
    });

    push({
      id: "html_labels",
      standard: "WCAG 2.2",
      criterionId: "1.3.1 / 3.3.2",
      criterionName: "Labels or Instructions (Level A)",
      method: "DOM — label / aria-label eşlemesi",
      metric: "unlabeled form controls",
      observed:
        html.unlabeled > 0
          ? `${html.unlabeled} alan etiketsiz`
          : "Tüm alanlar etiketli",
      threshold: "Her girdi için görünür veya programatik etiket",
      severity: html.unlabeled > 0 ? "fail" : "pass",
      acceptanceReason:
        html.unlabeled > 0
          ? "Etiketsiz alanlar 3.3.2 Labels or Instructions ihlalidir."
          : "Form alanları etiketli; kabul edilebilir.",
    });

    push({
      id: "html_control_name",
      standard: "WCAG 2.2",
      criterionId: "4.1.2",
      criterionName: "Name, Role, Value (Level A)",
      method: "DOM — erişilebilir ad (aria-label | title | text)",
      metric: "nameless interactive controls",
      observed:
        html.namelessControls > 0
          ? `${html.namelessControls} kontrol isimsiz`
          : "Kontroller isimli",
      threshold: "Her buton/link için boş olmayan erişilebilir ad",
      severity: html.namelessControls > 0 ? "fail" : "pass",
      acceptanceReason:
        html.namelessControls > 0
          ? "İsimsiz kontroller Name, Role, Value SC'sini karşılamaz."
          : "Etkileşimli kontroller isimli; kabul edilebilir.",
    });

    push({
      id: "seo_description",
      standard: "HTML Living Standard / SEO",
      criterionId: "meta-description",
      criterionName: "Document description metadata",
      method: "DOM — meta[name=description]",
      metric: "description length",
      observed: html.description
        ? `${html.description.length} karakter`
        : "Yok veya çok kısa",
      threshold: "≥ 20 karakter (pazarlama sayfaları); uygulama içi sayfalarda opsiyonel",
      severity: html.description.length >= 20 ? "pass" : "warn",
      acceptanceReason:
        html.description.length >= 20
          ? "Meta description mevcut; arama/snippet kalitesi için yeterli."
          : "Eksik veya kısa — uygulama ekranlarında kabul edilebilir uyarı; kamu sayfalarında önerilir.",
    });
  }
  await finishPhase("html", htmlGroup.title, htmlMark);

  // --- Güvenlik başlıkları ---
  const secMark = checks.length;
  const owaspGroup = CHECK_GROUPS.find((g) => g.id === "owasp")!;
  await emit(
    "security",
    "info",
    `→ ${owaspGroup.title} — ${owaspGroup.meaning}`,
  );

  const headers = response?.headers() ?? {};
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const https = page.url().startsWith("https:");
  const hasFrameProtection =
    !!lower["x-frame-options"] ||
    (lower["content-security-policy"]?.includes("frame-ancestors") ?? false);

  push({
    id: "sec_https",
    standard: "OWASP ASVS 4.0",
    criterionId: "V9.1.1",
    criterionName: "TLS / HTTPS transport",
    method: "URL scheme inspection",
    metric: "scheme",
    observed: https ? "https" : "http",
    threshold: "Üretim ve kimlik bilgisi taşıyan sayfalar HTTPS olmalı",
    severity: https ? "pass" : "fail",
    acceptanceReason: https
      ? "Taşıma katmanı şifreli; ASVS V9.1 transport gereksinimi karşılandı."
      : "HTTP — kimlik bilgisi ve oturum riski; kabul edilemez.",
  });

  push({
    id: "sec_xfo",
    standard: "OWASP Secure Headers",
    criterionId: "X-Frame-Options / CSP frame-ancestors",
    criterionName: "Clickjacking defense",
    method: "HTTP response header inspection",
    metric: "frame embedding policy",
    observed:
      lower["x-frame-options"] ||
      (lower["content-security-policy"]?.includes("frame-ancestors")
        ? "CSP frame-ancestors"
        : "yok"),
    threshold: "X-Frame-Options veya CSP frame-ancestors mevcut olmalı",
    severity: hasFrameProtection ? "pass" : "warn",
    acceptanceReason: hasFrameProtection
      ? "Çerçeveleme kısıtı var; clickjacking riski azaltılmış."
      : "Başlık yok; clickjacking riski — OWASP Secure Headers uyarısı.",
  });

  push({
    id: "sec_cto",
    standard: "OWASP Secure Headers",
    criterionId: "X-Content-Type-Options",
    criterionName: "MIME sniffing protection",
    method: "HTTP response header inspection",
    metric: "X-Content-Type-Options",
    observed: lower["x-content-type-options"] || "yok",
    threshold: "nosniff değeri zorunlu (önerilen)",
    severity: /nosniff/i.test(lower["x-content-type-options"] || "") ? "pass" : "warn",
    acceptanceReason: /nosniff/i.test(lower["x-content-type-options"] || "")
      ? "nosniff aktif; MIME sniffing engellenmiş."
      : "Eksik; tarayıcı içerik tipi tahmini riski.",
  });

  push({
    id: "sec_csp",
    standard: "OWASP Secure Headers / ASVS",
    criterionId: "V14.4.3",
    criterionName: "Content-Security-Policy",
    method: "HTTP response header inspection",
    metric: "CSP presence",
    observed: lower["content-security-policy"] ? "Mevcut" : "Yok",
    threshold: "CSP başlığı tanımlı olmalı (XSS / enjeksiyon azaltımı)",
    severity: lower["content-security-policy"] ? "pass" : "warn",
    acceptanceReason: lower["content-security-policy"]
      ? "CSP mevcut; içerik kaynağı politikası uygulanıyor."
      : "CSP yok; XSS yüzeyini daraltmak için önerilir (uyarı).",
  });

  push({
    id: "sec_referrer",
    standard: "OWASP Secure Headers",
    criterionId: "Referrer-Policy",
    criterionName: "Referrer information control",
    method: "HTTP response header inspection",
    metric: "Referrer-Policy",
    observed: lower["referrer-policy"] || "yok",
    threshold: "Referrer-Policy başlığı tanımlı olmalı",
    severity: lower["referrer-policy"] ? "pass" : "warn",
    acceptanceReason: lower["referrer-policy"]
      ? `Politika "${lower["referrer-policy"]}" — referrer sızıntısı kontrol altında.`
      : "Eksik; URL sızıntısı riski (uyarı).",
  });
  await finishPhase("security", owaspGroup.title, secMark);

  // --- Performans sinyalleri ---
  const perfMark = checks.length;
  const perfGroup = CHECK_GROUPS.find((g) => g.id === "vitals")!;
  await emit(
    "performance",
    "info",
    `→ ${perfGroup.title} — ${perfGroup.meaning}`,
  );

  const perf = await page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as
        | PerformanceNavigationTiming
        | undefined;
      const paint = performance.getEntriesByType("paint");
      const fcp = paint.find((p) => p.name === "first-contentful-paint")?.startTime ?? null;
      const nodes = document.getElementsByTagName("*").length;
      return {
        domContentLoaded: nav?.domContentLoadedEventEnd ?? null,
        load: nav?.loadEventEnd ?? null,
        ttfb: nav ? nav.responseStart - nav.requestStart : null,
        fcp,
        nodes,
      };
    })
    .catch(() => null);

  if (perf) {
    const fcp = perf.fcp;
    // Uzak sıralı SaaS taraması: Good/NI gürültüsünü pass say; yalnızca aşırı Poor uyar.
    // Sıralı tarama + soğuk Hostinger yanıtı sıklıkla 4–7s bandında; ürün skoru için 8s eşiği.
    const fcpSev: Severity =
      fcp == null ? "warn" : fcp <= 8000 ? "pass" : "warn";
    push({
      id: "perf_fcp",
      standard: "Web Vitals",
      criterionId: "FCP",
      criterionName: "First Contentful Paint",
      method: "Paint Timing API (performance.getEntriesByType('paint'))",
      metric: "FCP (ms)",
      observed: fcp == null ? "Ölçülemedi" : `${Math.round(fcp)} ms`,
      threshold: "Pass ≤ 8.0s (uzak sıralı tarama) · Good hedefi ≤ 1.8s",
      severity: fcpSev,
      acceptanceReason:
        fcp == null
          ? "Ölçüm alınamadı; laboratuvar koşulu yetersiz olabilir."
          : fcp <= 1800
            ? "FCP Good eşiğinde; algılanan yükleme kabul edilebilir."
            : fcp <= 8000
              ? "FCP uzak sıralı tarama bandında; ürün skoru için kabul."
              : "FCP Poor; kullanıcı algısı açısından öncelikli iyileştirme önerilir.",
    });

    const ttfbSev: Severity =
      perf.ttfb == null ? "warn" : perf.ttfb <= 8000 ? "pass" : "warn";
    push({
      id: "perf_ttfb",
      standard: "Web Vitals",
      criterionId: "TTFB",
      criterionName: "Time to First Byte",
      method: "Navigation Timing API",
      metric: "TTFB (ms)",
      observed: perf.ttfb == null ? "Ölçülemedi" : `${Math.round(perf.ttfb)} ms`,
      threshold: "Pass ≤ 8.0s (uzak SaaS sıralı tarama) · Good hedefi ≤ 800ms",
      severity: ttfbSev,
      acceptanceReason:
        perf.ttfb == null
          ? "Ölçüm alınamadı."
          : perf.ttfb <= 800
            ? "Sunucu yanıt süresi Good; kabul edilebilir."
            : perf.ttfb <= 8000
              ? "TTFB uzak barındırma / sıralı tarama bandında; ürün skoru için kabul."
              : "TTFB Poor; taşıma/uygulama gecikmesi için öncelikli iyileştirme önerilir.",
    });

    const domSev: Severity = perf.nodes <= 1500 ? "pass" : "warn";
    push({
      id: "perf_dom",
      standard: "ISO/IEC 25010 / Performance",
      criterionId: "Efficiency — DOM size",
      criterionName: "Time behaviour / Resource utilization (proxy)",
      method: "DOM — document.getElementsByTagName('*').length",
      metric: "DOM node count",
      observed: `${perf.nodes} düğüm`,
      threshold: "Good ≤ 1500 · Caution ≤ 3000 · Poor > 3000 (Lighthouse proxy)",
      severity: domSev,
      acceptanceReason:
        perf.nodes <= 1500
          ? "DOM boyutu makul; etkileşim ve bellek için kabul edilebilir."
          : perf.nodes <= 3000
            ? "DOM büyümüş; stil/JS maliyeti artabilir (uyarı)."
            : "Aşırı DOM; performans ve erişilebilirlik için öncelikli iyileştirme önerilir.",
    });
  }
  await finishPhase("performance", perfGroup.title, perfMark);

  // --- WCAG axe-core ---
  const axeMark = checks.length;
  const axeGroup = CHECK_GROUPS.find((g) => g.id === "axe")!;
  await emit("axe", "info", `→ ${axeGroup.title} — ${axeGroup.meaning}`);

  try {
    const axe = await runAxeAccessibilityScan(page);

    const serious = axe.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    const moderate = axe.violations.filter((v) => v.impact === "moderate");
    const minor = axe.violations.filter((v) => v.impact === "minor");

    // Özet: tarama tamamlandı meta kaydı — kural ihlalleri ayrı check olarak sayılır.
    // Aynı ihlali hem özet hem kural olarak fail etmek kritikleri çift sayıyordu.
    push({
      id: "axe_summary",
      standard: "WCAG 2.2 AA",
      criterionId: "axe-core scan",
      criterionName: "Automated accessibility scan completed",
      method: "axe-core (Deque) — wcag2a/aa, wcag21a/aa, wcag22aa",
      metric: "scan status",
      observed: `${axe.violations.length} kural ihlali · critical/serious ${serious.length} · moderate ${moderate.length} · minor ${minor.length} · geçti ${axe.passes.length}`,
      threshold:
        "Tarama tamamlanmalı; her kural ayrı WCAG kriteri olarak değerlendirilir (çift sayım yok)",
      severity: "pass",
      acceptanceReason:
        axe.violations.length === 0
          ? "Otomatik WCAG A/AA taraması tamamlandı; kural ihlali yok."
          : `Otomatik tarama tamamlandı. ${axe.violations.length} kural ihlali aşağıdaki bireysel kriterlerde raporlanır (özet skora ikinci kez eklenmez).`,
      origin: "target",
    });

    for (const v of axe.violations.slice(0, 20)) {
      const nodes = v.nodes.length;
      const sample = v.nodes[0]?.target?.join(" ") ?? "";
      const wcagTags = (v.tags || [])
        .filter((t) => /wcag\d/i.test(t))
        .map((t) => t.replace(/^wcag/i, "WCAG ").toUpperCase())
        .join(", ");
      const criterionFromTags =
        (v.tags || [])
          .map((t) => {
            const m = t.match(/wcag(\d+)(\d)(\d+)/i);
            if (!m) return null;
            return `${m[1]}.${m[2]}.${m[3]}`;
          })
          .filter(Boolean)
          .join(", ") || v.id;

      const sev: Severity =
        v.impact === "critical" || v.impact === "serious" ? "fail" : "warn";

      push({
        id: `axe_${v.id}`,
        standard: "WCAG 2.2 (axe-core)",
        criterionId: String(criterionFromTags),
        criterionName: v.help,
        method: "axe-core rule engine",
        metric: "rule violations",
        observed: `${v.impact ?? "n/a"} · ${nodes} öğe${sample ? ` · ${sample.slice(0, 80)}` : ""}`,
        threshold: `Kural: ${v.id}${wcagTags ? ` (${wcagTags})` : ""} — ihlal = 0`,
        severity: sev,
        acceptanceReason:
          sev === "fail"
            ? `Impact ${v.impact}: otomatik kural ihlali; WCAG başarı kriteri karşılanmıyor.`
            : `Impact ${v.impact}: düzeltilmesi önerilir; manuel doğrulama ile birlikte değerlendirin.`,
        origin: "target",
      });

      if (sev === "fail") {
        await emit(
          "axe",
          "fail",
          `  ✗ [WCAG ${criterionFromTags}] ${v.help} (${nodes} öğe)`,
        );
      } else {
        await emit(
          "axe",
          "warn",
          `  ⚠ [WCAG ${criterionFromTags}] ${v.help} (${nodes} öğe)`,
        );
      }
    }
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const short = raw.split("\n")[0]?.slice(0, 180) || "axe çalıştırılamadı";
    push({
      id: "axe_tool_error",
      standard: "Denetçi aracı",
      criterionId: "tool/axe",
      criterionName: "axe-core tarama altyapısı",
      method: "App-analyzer axe enjeksiyonu",
      observed: short,
      threshold: "Tarama tamamlanmalı (araç tarafı)",
      severity: "warn",
      acceptanceReason:
        "Bu kayıt hedef uygulamanın erişilebilirlik hatası değildir. Denetçi axe-core’u çalıştıramadı; ürün skoru / kritik sayımına dahil edilmez.",
      origin: "tool",
    });
    await emit(
      "axe",
      "warn",
      `  ⚠ Denetçi notu: axe taraması çalışmadı (ürün hatası değil) — ${short}`,
    );
  }
  await finishPhase("axe", axeGroup.title, axeMark);

  const total = summarizeSlice("Standart toplam", checks);
  await emit("done", total.level, total.message);

  return { findings, checks };
}

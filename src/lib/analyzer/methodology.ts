/** Raporda gösterilen metodoloji özeti (uluslararası çerçeveler). */
export const AUDIT_METHODOLOGY = [
  {
    id: "wcag",
    framework: "WCAG 2.2 Level A/AA",
    /** Kullanıcıya: bu çerçeve ne anlama gelir */
    meaning:
      "Sayfanın görme/işitme/motor engelli kullanıcılar için erişilebilirliğini ölçer.",
    method: "axe-core + DOM yapısal kontroller",
    reference: "W3C Recommendation — Web Content Accessibility Guidelines 2.2",
  },
  {
    id: "owasp",
    framework: "OWASP Secure Headers / ASVS",
    meaning:
      "HTTPS ve güvenlik başlıklarıyla clickjacking, XSS ve veri sızıntısı riskini kontrol eder.",
    method: "HTTP yanıt başlığı incelemesi",
    reference: "OWASP Secure Headers Project · ASVS V14 Configuration",
  },
  {
    id: "vitals",
    framework: "Web Vitals",
    meaning:
      "Sayfanın ne kadar hızlı hissedildiğini (ilk boyama, sunucu yanıtı) ölçer.",
    method: "Navigation Timing & Paint Timing API",
    reference: "web.dev / Chrome UX Report eşikleri (Good / Needs Improvement / Poor)",
  },
  {
    id: "html",
    framework: "HTML Living Standard",
    meaning:
      "Belge başlığı, dil ve meta gibi temel HTML kalitesini doğrular.",
    method: "DOM / meta belge kalitesi",
    reference: "WHATWG HTML — document metadata & outlining",
  },
  {
    id: "iso",
    framework: "ISO/IEC 25010",
    meaning:
      "Yazılım kalite modeline göre performans/verimlilik gibi özelliklere eşler.",
    method: "Kalite karakteristik eşlemesi (erişilebilirlik, güvenlik, performans)",
    reference: "Systems and software Quality Requirements and Evaluation (SQuaRE)",
  },
] as const;

/** Uygun / Öneri / Kritik — yumuşak rapor dili */
export const SEVERITY_GLOSSARY = {
  pass: "Eşik karşılandı — uygun.",
  warn: "Kritik değil; iyileştirme önerilir.",
  fail: "Öncelikli düzeltme gerektirir.",
} as const;

/** Teknik severity → kullanıcı etiketi */
export const PRIORITY_LABELS = {
  pass: "Uygun",
  warn: "Öneri",
  fail: "Kritik",
} as const;

/** Sayfa raporu bölüm başlıkları */
export const REPORT_SECTIONS = {
  issues: {
    title: "Uygulama bulguları",
    meaning:
      "Test edilen uygulamaya ait ek sorunlar (konsol, ağ, DOM vb.).",
  },
  toolNotes: {
    title: "Denetçi notları",
    meaning:
      "App-analyzer aracının kendi sınırları / teknik sorunları — hedef uygulamanın hatası değildir.",
  },
  standards: {
    title: "Standart kriter sonuçları",
    meaning:
      "Her çerçeveye göre ölçülen kriterler; gözlem, eşik ve kabul gerekçesiyle.",
  },
} as const;

/**
 * Kriter grupları — raporda başlık + kısa anlam.
 * `match` kontrol id önekine göre gruplar.
 */
export const CHECK_GROUPS = [
  {
    id: "html_wcag",
    title: "HTML / WCAG yapısal",
    meaning:
      "Dil, başlık, görsel alt metni, form etiketi gibi sayfa yapısı; erişilebilirliğin temel iskeleti.",
    matchIds: ["html_", "seo_"] as const,
  },
  {
    id: "owasp",
    title: "OWASP güvenlik",
    meaning:
      "HTTPS ve güvenlik başlıkları; taşıma ve tarayıcı korumalarının durumu.",
    matchIds: ["sec_"] as const,
  },
  {
    id: "vitals",
    title: "Web Vitals / performans",
    meaning:
      "İlk içerik boyaması (FCP), sunucu yanıtı (TTFB) ve DOM boyutu sinyalleri.",
    matchIds: ["perf_"] as const,
  },
  {
    id: "axe",
    title: "WCAG axe-core taraması",
    meaning:
      "Deque axe-core ile WCAG 2.x A/AA kuralları. Her kural bir kez sayılır; tarama özeti skora ikinci fail eklemez.",
    matchIds: ["axe_"] as const,
  },
] as const;

export type CheckGroupId = (typeof CHECK_GROUPS)[number]["id"];

import type { Page } from "playwright";
import type { Finding } from "./types";

const DANGEROUS =
  /sil|delete|çıkış|logout|sign.?out|kapat.?oturum|remove|destroy|wipe|ban|askıya/i;

const DANGEROUS_FORM =
  /sil|delete|ödeme|payment|checkout|kart|credit.?card|iban|havale|transfer|şifre.?değiş|password.?change/i;

/** Global chrome (hamburger, sidebar toggle) — koşu başına bir kez. */
const CHROME_TOGGLE =
  /menü|menu|hamburger|sidebar|yan.?menü|navigation|nav.?toggle|drawer|aç.?menü|kapat.?menü|toggle.?nav|toggle.?menu|open.?menu|close.?menu/i;

const SOFT_PAGE =
  /tab|sekme|filtre|filter|göster|detay|daha|accordion|aç|genişlet|expand|collapse|dropdown|seçenek/i;

const MAX_SOFT_CLICKS_PER_PAGE = 4;
const PAGE_BUDGET_MS = 18_000;

export type ExploreSession = {
  chromeMenuProbed: boolean;
  softClicks: number;
};

export type ExploreOptions = {
  /** true → örnek veri yazar (submit yok). false → sadece focus/blur */
  fillForms?: boolean;
};

export function createExploreSession(): ExploreSession {
  return { chromeMenuProbed: false, softClicks: 0 };
}

type ProbeCandidate = {
  index: number;
  label: string;
  kind: "chrome" | "page";
  score: number;
};

type ErrorSnapshot = {
  consoleCount: number;
  networkBad: number;
};

async function snapshotErrors(page: Page): Promise<ErrorSnapshot> {
  return page
    .evaluate(() => {
      const w = window as unknown as {
        __aaConsole?: number;
        __aaNetBad?: number;
      };
      return {
        consoleCount: w.__aaConsole ?? 0,
        networkBad: w.__aaNetBad ?? 0,
      };
    })
    .catch(() => ({ consoleCount: 0, networkBad: 0 }));
}

/** Sayfa hatalarını saymak için hafif enstrümantasyon (best-effort). */
async function installErrorCounters(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const w = window as unknown as {
        __aaConsole?: number;
        __aaNetBad?: number;
        __aaInstrumented?: boolean;
      };
      if (w.__aaInstrumented) return;
      w.__aaInstrumented = true;
      w.__aaConsole = 0;
      w.__aaNetBad = 0;
      window.addEventListener("error", () => {
        w.__aaConsole = (w.__aaConsole ?? 0) + 1;
      });
      window.addEventListener("unhandledrejection", () => {
        w.__aaConsole = (w.__aaConsole ?? 0) + 1;
      });
    })
    .catch(() => undefined);
}

/**
 * Sayfayı kaydırır, içeriği tarar, güvenli etkileşimleri dener.
 * Chrome (hamburger) yalnızca koşu başına bir kez; asıl odak sayfa içeriği.
 */
export async function explorePage(
  page: Page,
  session: ExploreSession = createExploreSession(),
  options: ExploreOptions = {},
): Promise<Finding[]> {
  const fillForms = options.fillForms === true;
  const findings: Finding[] = [];
  const started = Date.now();
  let pageSoftClicks = 0;

  await installErrorCounters(page);

  const metrics = await page
    .evaluate(() => {
      const main =
        document.querySelector("main") ||
        document.querySelector("[role='main']") ||
        document.body;
      const text = (main?.textContent || "").replace(/\s+/g, " ").trim();
      const scrollH = Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight,
      );
      const viewH = window.innerHeight || 800;
      const viewW = window.innerWidth || 1200;
      const buttons = Array.from(
        document.querySelectorAll(
          "button:not([disabled]), [role='button']:not([aria-disabled='true']), a.btn, a[class*='button']",
        ),
      );
      const imagesBroken = Array.from(document.images).filter(
        (img) => img.complete && img.naturalWidth === 0,
      ).length;
      const emptyLike =
        text.length < 40 &&
        buttons.length < 2 &&
        !document.querySelector("table, [data-testid], canvas, svg, form, input");

      const hasForm = !!document.querySelector("main form, [role='main'] form, form");
      const hasTable = !!document.querySelector("main table, [role='main'] table, table");
      const hasTabs = !!document.querySelector(
        "[role='tab'], [role='tablist'], [data-state], [aria-selected]",
      );

      const docEl = document.documentElement;
      const horizontalOverflow =
        Math.max(docEl.scrollWidth, document.body.scrollWidth) > viewW + 8;

      return {
        textLen: text.length,
        scrollH,
        viewH,
        buttonCount: buttons.length,
        imagesBroken,
        emptyLike,
        hasForm,
        hasTable,
        hasTabs,
        horizontalOverflow,
      };
    })
    .catch(() => null);

  if (!metrics) {
    findings.push({
      severity: "warn",
      code: "explore_failed",
      origin: "tool",
      framework: "Denetçi aracı",
      criterionName: "Sayfa keşfi altyapısı",
      acceptanceReason:
        "Bu kayıt hedef uygulamanın hatası değildir. Denetçi sayfa metriklerini okuyamadı.",
      message: "Sayfa keşfi çalıştırılamadı (ürün hatası değil — denetçi notu)",
    });
    return findings;
  }

  if (metrics.emptyLike) {
    findings.push({
      severity: "warn",
      code: "empty_content",
      message: "Sayfa içeriği çok boş görünüyor (metin/buton yok)",
    });
  }

  if (metrics.imagesBroken > 0) {
    findings.push({
      severity: "warn",
      code: "broken_images",
      message: `${metrics.imagesBroken} kırık görsel`,
    });
  }

  if (metrics.horizontalOverflow) {
    findings.push({
      severity: "warn",
      code: "layout_overflow",
      message: "Yatay taşma tespit edildi (scrollWidth > viewport)",
    });
  }

  // --- Kaydırma: yalnızca anlamlı uzun içerikte, az adım ---
  const pageLengths = metrics.scrollH / Math.max(1, metrics.viewH);
  const needsScroll = pageLengths > 1.35;
  const steps = needsScroll
    ? Math.min(3, Math.max(1, Math.ceil(pageLengths) - 1))
    : 0;

  for (let s = 1; s <= steps; s++) {
    if (Date.now() - started > PAGE_BUDGET_MS) break;
    await page
      .evaluate((ratio) => {
        const max = Math.max(
          document.documentElement.scrollHeight,
          document.body.scrollHeight,
        );
        const y = Math.min(max, Math.floor((window.innerHeight || 800) * ratio));
        window.scrollTo({ top: y, behavior: "instant" as ScrollBehavior });
      }, s)
      .catch(() => undefined);
    await page.waitForTimeout(280);
  }

  if (steps > 0) {
    await page
      .evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }),
      )
      .catch(() => undefined);
    await page.waitForTimeout(180);
  }

  // --- Sayfa-özel soft hedefler ---
  if (pageSoftClicks < MAX_SOFT_CLICKS_PER_PAGE) {
    const pageSoft = await probePageSpecificSoft(page, findings);
    pageSoftClicks += pageSoft;
    session.softClicks += pageSoft;
  }

  // --- Buton adayları ---
  const probe = await page
    .evaluate(
      ({ dangerousSource, chromeSource, softSource, chromeDone }) => {
        const dangerous = new RegExp(dangerousSource, "i");
        const chromeRe = new RegExp(chromeSource, "i");
        const softRe = new RegExp(softSource, "i");

        const candidates = Array.from(
          document.querySelectorAll(
            "button:not([disabled]), [role='button']:not([aria-disabled='true'])",
          ),
        ) as HTMLElement[];

        const isChromeEl = (el: HTMLElement, label: string) => {
          if (chromeRe.test(label)) return true;
          if (el.closest("header, [role='banner'], nav, [role='navigation']")) {
            if (
              label.length <= 12 ||
              /menu|menü|nav|sidebar|drawer|☰|≡/i.test(label) ||
              el.getAttribute("aria-expanded") != null ||
              el.getAttribute("aria-controls") != null
            ) {
              return true;
            }
          }
          return false;
        };

        const inMain = (el: HTMLElement) =>
          !!(
            el.closest("main, [role='main'], [role='tabpanel'], article, section") ||
            (!el.closest(
              "header, nav, [role='navigation'], aside, [role='complementary']",
            ) &&
              el.closest("body"))
          );

        const scored: {
          index: number;
          label: string;
          kind: "chrome" | "page";
          score: number;
          soft: boolean;
        }[] = [];

        candidates.forEach((el, index) => {
          const label = (
            el.getAttribute("aria-label") ||
            el.textContent ||
            el.getAttribute("title") ||
            el.getAttribute("name") ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim();
          if (!label && el.getAttribute("aria-expanded") == null) return;
          const lab = label || "[toggle]";
          if (dangerous.test(lab)) return;
          if (el.closest("form") && /submit|kaydet|gönder|save|login|giriş/i.test(lab))
            return;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) return;

          const chrome = isChromeEl(el, lab);
          if (chrome && chromeDone) return;

          const soft = softRe.test(lab) || el.getAttribute("aria-expanded") != null;
          let score = 0;
          if (!chrome && inMain(el)) score += 40;
          if (soft && !chrome) score += 30;
          if (el.getAttribute("role") === "tab") score += 25;
          if (chrome) score += 5;
          if (/filtre|filter|tab|sekme|detay|daha/i.test(lab)) score += 15;
          if (r.top >= 0 && r.top < window.innerHeight) score += 10;

          scored.push({
            index,
            label: lab.slice(0, 50),
            kind: chrome ? "chrome" : "page",
            score,
            soft,
          });
        });

        scored.sort((a, b) => b.score - a.score);

        const picked: typeof scored = [];
        let chromePick = 0;
        let pagePick = 0;
        for (const c of scored) {
          if (c.kind === "chrome") {
            if (chromeDone || chromePick >= 1) continue;
            if (!c.soft && !/menu|menü|nav|sidebar|drawer/i.test(c.label)) continue;
            picked.push(c);
            chromePick += 1;
          } else {
            if (pagePick >= 3) continue;
            if (!c.soft && c.score < 45) continue;
            picked.push(c);
            pagePick += 1;
          }
          if (picked.length >= 4) break;
        }

        return {
          total: candidates.length,
          safe: picked.map(({ index, label, kind, score }) => ({
            index,
            label,
            kind,
            score,
          })),
        };
      },
      {
        dangerousSource: DANGEROUS.source,
        chromeSource: CHROME_TOGGLE.source,
        softSource: SOFT_PAGE.source,
        chromeDone: session.chromeMenuProbed,
      },
    )
    .catch(() => ({
      total: 0,
      safe: [] as ProbeCandidate[],
    }));

  let probed = 0;
  let failed = 0;
  const btnSel =
    "button:not([disabled]), [role='button']:not([aria-disabled='true'])";

  for (const item of probe.safe) {
    if (pageSoftClicks >= MAX_SOFT_CLICKS_PER_PAGE) break;
    if (Date.now() - started > PAGE_BUDGET_MS) break;

    const locator = page.locator(btnSel).nth(item.index);
    try {
      const visible = await locator.isVisible({ timeout: 800 }).catch(() => false);
      if (!visible) {
        // Önceki soft click DOM’u değiştirdiyse stale aday — yanlış pozitif üretme
        continue;
      }

      await locator.scrollIntoViewIfNeeded({ timeout: 2_000 });
      await locator.hover({ timeout: 2_000 }).catch(() => undefined);
      await page.waitForTimeout(100);

      const shouldClick =
        item.kind === "chrome" ||
        SOFT_PAGE.test(item.label) ||
        item.score >= 50;

      if (shouldClick) {
        const urlBefore = page.url();
        const before = await snapshotErrors(page);
        const expandedBefore = await locator
          .getAttribute("aria-expanded")
          .catch(() => null);

        await locator.click({ timeout: 2_000 }).catch(() => undefined);
        await page.waitForTimeout(450);
        session.softClicks += 1;
        pageSoftClicks += 1;
        probed += 1;

        const after = await snapshotErrors(page);
        if (
          after.consoleCount > before.consoleCount ||
          after.networkBad > before.networkBad
        ) {
          findings.push({
            severity: "warn",
            code: "interaction_error",
            message: `Etkileşim sonrası hata sinyali: ${item.label}`,
          });
        }

        if (item.kind === "chrome") {
          session.chromeMenuProbed = true;
          const expandedAfter = await locator
            .getAttribute("aria-expanded")
            .catch(() => null);
          if (expandedAfter === "true" || expandedBefore === "false") {
            await locator.click({ timeout: 2_000 }).catch(() => undefined);
            await page.waitForTimeout(280);
          } else {
            await page.keyboard.press("Escape").catch(() => undefined);
            await page.waitForTimeout(200);
          }
        }

        if (page.url() !== urlBefore) {
          await page
            .goBack({ waitUntil: "domcontentloaded", timeout: 15_000 })
            .catch(() => undefined);
          await page.waitForTimeout(300);
        } else if (item.kind !== "chrome") {
          // Soft page toggles (Select, tabs) — leave UI closed for axe
          const expandedAfter = await locator
            .getAttribute("aria-expanded")
            .catch(() => null);
          if (expandedAfter === "true") {
            await page.keyboard.press("Escape").catch(() => undefined);
            await page.waitForTimeout(200);
          }
        }
      } else {
        probed += 1;
      }
    } catch {
      failed += 1;
      findings.push({
        severity: "warn",
        code: "button_unusable",
        message: `Buton etkileşimi başarısız: ${item.label || `#${item.index}`}`,
      });
    }
  }

  // --- Form: focus-only veya fillForms ---
  if (metrics.hasForm) {
    findings.push(...(await probeForms(page, fillForms)));
  }

  // --- Klavye odak akışı (hafif) ---
  findings.push(...(await probeKeyboardFocus(page)));

  if (metrics.hasTable) {
    await page
      .locator("main table, [role='main'] table, table")
      .first()
      .scrollIntoViewIfNeeded({ timeout: 1_500 })
      .catch(() => undefined);
    await page.waitForTimeout(120);
  }

  // Radix Select/Dialog leave aria-hidden on .min-h-dvh while open — close before axe
  await dismissOpenOverlays(page);

  findings.push({
    severity: failed > 0 ? "warn" : "pass",
    code: "explore_summary",
    message: [
      steps > 0 ? `Kaydırma ${steps} adım` : "Kısa sayfa",
      `${probe.total} buton`,
      `${probed} etkileşim`,
      fillForms ? "form-doldur" : "form-odak",
      session.chromeMenuProbed ? "menü✓" : "menü—",
      metrics.hasForm ? "form✓" : null,
      metrics.hasTable ? "tablo✓" : null,
      metrics.horizontalOverflow ? "taşma!" : null,
      `~${metrics.textLen} karakter`,
    ]
      .filter(Boolean)
      .join(" · "),
  });

  return findings;
}

/** Escape open Select/Dialog so axe does not see aria-hidden shell + focusables */
async function dismissOpenOverlays(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(120);
  }
  await page
    .evaluate(() => {
      const open = document.querySelector(
        "[data-state='open'][role='listbox'], [data-state='open'][role='dialog'], [role='listbox']",
      );
      if (open) {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      // Clear stuck aria-hidden from Radix hideOthers if overlay already gone
      const stuck = document.querySelectorAll("[aria-hidden='true'].min-h-dvh, .min-h-dvh[aria-hidden='true']");
      stuck.forEach((el) => {
        if (!document.querySelector("[role='listbox'], [role='dialog'][data-state='open']")) {
          el.removeAttribute("aria-hidden");
        }
      });
      // Also clear aria-hidden on ancestors that wrap the app shell
      document.querySelectorAll("[aria-hidden='true']").forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        if (el.querySelector("main, [role='main']") && !el.closest("[role='dialog'], [role='listbox']")) {
          const hasOpenOverlay = document.querySelector(
            "[data-radix-popper-content-wrapper], [role='listbox'], [data-state='open'][role='dialog']",
          );
          if (!hasOpenOverlay && el.classList.contains("min-h-dvh")) {
            el.removeAttribute("aria-hidden");
          }
        }
      });
    })
    .catch(() => undefined);
  await page.waitForTimeout(100);
}

async function probeForms(page: Page, fillForms: boolean): Promise<Finding[]> {
  const findings: Finding[] = [];

  const formProbe = await page
    .evaluate((dangerousFormSource) => {
      const dangerousForm = new RegExp(dangerousFormSource, "i");
      const forms = Array.from(
        document.querySelectorAll("main form, [role='main'] form, form"),
      ) as HTMLFormElement[];

      const safeForms = forms.filter((form) => {
        const txt = (form.textContent || form.getAttribute("aria-label") || "").slice(
          0,
          200,
        );
        return !dangerousForm.test(txt);
      });

      const form = safeForms[0];
      if (!form) return { skip: true as const, inputs: 0, unlabeled: 0, fields: [] as never[] };

      const inputs = Array.from(
        form.querySelectorAll(
          "input:not([type='hidden']):not([disabled]):not([type='submit']):not([type='button']):not([type='file']), select:not([disabled]), textarea:not([disabled])",
        ),
      ) as HTMLElement[];

      const unlabeled = inputs.filter((el) => {
        // Radix SelectBubbleInput etc. — hidden from AT; not product label gaps
        if (el.closest("[aria-hidden='true']")) return false;
        const id = el.getAttribute("id");
        const aria =
          el.getAttribute("aria-label") || el.getAttribute("aria-labelledby");
        const lab = id
          ? document.querySelector(`label[for="${CSS.escape(id)}"]`)
          : null;
        const wrap = el.closest("label");
        return !aria && !lab && !wrap;
      }).length;

      const fields = inputs.slice(0, 8).map((el, index) => {
        const tag = el.tagName.toLowerCase();
        const type = (el.getAttribute("type") || "text").toLowerCase();
        const name = el.getAttribute("name") || el.getAttribute("id") || "";
        return { index, tag, type, name };
      });

      return { skip: false as const, inputs: inputs.length, unlabeled, fields };
    }, DANGEROUS_FORM.source)
    .catch(() => null);

  if (!formProbe || formProbe.skip || formProbe.inputs === 0) return findings;

  if (formProbe.unlabeled > 0) {
    findings.push({
      severity: "warn",
      code: "explore_form_labels",
      message: `Formda ${formProbe.unlabeled}/${formProbe.inputs} alan etiketsiz görünüyor`,
    });
  }

  const fieldSel =
    "main form input:not([type='hidden']):not([disabled]):not([type='submit']):not([type='button']):not([type='file']), main form select:not([disabled]), main form textarea:not([disabled]), [role='main'] form input:not([type='hidden']):not([disabled]):not([type='submit']):not([type='button']):not([type='file']), form input:not([type='hidden']):not([disabled]):not([type='submit']):not([type='button']):not([type='file']), form select:not([disabled]), form textarea:not([disabled])";

  if (fillForms) {
    let filled = 0;
    for (const field of formProbe.fields) {
      const loc = page.locator(fieldSel).nth(field.index);
      try {
        const sample = sampleValueForField(field.type, field.name, field.tag);
        if (!sample) continue;
        if (field.tag === "select") {
          const options = loc.locator("option:not([disabled]):not([value=''])");
          if ((await options.count()) > 0) {
            const val = await options.first().getAttribute("value");
            if (val) await loc.selectOption(val, { timeout: 1_500 }).catch(() => undefined);
          }
        } else {
          await loc.fill(sample, { timeout: 1_500 }).catch(() => undefined);
        }
        filled += 1;
      } catch {
        /* skip field */
      }
    }
    if (filled > 0) {
      findings.push({
        severity: "pass",
        code: "explore_form_fill",
        message: `${filled} forma alanına örnek veri yazıldı (gönderilmedi)`,
      });
    }
  } else {
    const first = page.locator(fieldSel).first();
    await first.focus({ timeout: 1_500 }).catch(() => undefined);
    await page.waitForTimeout(100);
    await page.keyboard.press("Tab").catch(() => undefined);
    await page.waitForTimeout(80);
    await page.keyboard.press("Tab").catch(() => undefined);
    await page.waitForTimeout(80);
  }

  return findings;
}

function sampleValueForField(type: string, name: string, tag: string): string | null {
  if (tag === "select") return "__select__";
  const n = `${type} ${name}`.toLowerCase();
  if (/password|şifre/.test(n)) return null; // şifre yazma
  if (/email|e-?posta/.test(n) || type === "email") return "test@example.com";
  if (/tel|phone|gsm|mobil/.test(n) || type === "tel") return "5551234567";
  if (/number|adet|miktar|qty/.test(n) || type === "number") return "1";
  if (/date|tarih/.test(n) || type === "date") return "2026-01-15";
  if (/url|website/.test(n) || type === "url") return "https://example.com";
  if (/search|ara/.test(n) || type === "search") return "test";
  if (type === "checkbox" || type === "radio") return null;
  return "Test";
}

async function probeKeyboardFocus(page: Page): Promise<Finding[]> {
  const findings: Finding[] = [];
  try {
    // main içine odaklanıp birkaç Tab
    await page.locator("main, [role='main'], body").first().focus({ timeout: 1_000 }).catch(() => undefined);
    const before = await page.evaluate(() => document.activeElement?.tagName ?? "");
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(60);
    }
    const after = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { tag: "BODY", visible: false };
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        visible: r.width > 0 && r.height > 0,
      };
    });
    if (after.tag === "BODY" && before === "BODY") {
      findings.push({
        severity: "warn",
        code: "keyboard_focus",
        message: "Tab ile odaklanabilir öğe bulunamadı veya odak body’de kaldı",
      });
    }
  } catch {
    /* klavye opsiyonel */
  }
  return findings;
}

async function probePageSpecificSoft(
  page: Page,
  findings: Finding[],
): Promise<number> {
  let clicks = 0;

  const details = page.locator("main details:not([open]), details:not([open])").first();
  if ((await details.count().catch(() => 0)) > 0) {
    try {
      await details.scrollIntoViewIfNeeded({ timeout: 1_500 });
      await details.locator("summary").first().click({ timeout: 2_000 });
      await page.waitForTimeout(350);
      clicks += 1;
    } catch {
      findings.push({
        severity: "warn",
        code: "details_unusable",
        message: "Details/accordion açılamadı",
      });
    }
  }

  const tab = page
    .locator(
      "main [role='tab']:not([aria-selected='true']), [role='main'] [role='tab']:not([aria-selected='true'])",
    )
    .first();
  if ((await tab.count().catch(() => 0)) > 0 && clicks < MAX_SOFT_CLICKS_PER_PAGE) {
    try {
      await tab.scrollIntoViewIfNeeded({ timeout: 1_500 });
      await tab.click({ timeout: 2_000 });
      await page.waitForTimeout(400);
      clicks += 1;
    } catch {
      /* sekme opsiyonel */
    }
  }

  return clicks;
}

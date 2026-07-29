import type { Page } from "playwright";

/**
 * İlk giriş overlay / PWA / çerez / “uygulamayı ekle” uyarılarını bir kez kapatır.
 * Sonraki sayfalarda aynı banner’ların videoya/screenshot’a düşmesini önler.
 */
export async function dismissFirstVisitOverlays(page: Page): Promise<number> {
  let dismissed = 0;

  // Escape ile modal/drawer kapatmayı dene
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(200);

  dismissed += await page
    .evaluate(() => {
      let n = 0;
      const textRe =
        /pwa|uygulama(yı|ya)?\s*(ekle|yükle|kur)|ana\s*ekran|install\s*app|add\s*to\s*(home|homescreen)|cookie|çerez|bildirim|notification|izin\s*ver|kabul\s*et|anladım|tamam|kapat|vazgeç|daha\s*sonra|şimdi\s*değil|not\s*now|got\s*it|dismiss|close/i;

      const clickables = Array.from(
        document.querySelectorAll(
          "button, [role='button'], a, [aria-label], input[type='button']",
        ),
      ) as HTMLElement[];

      const preferClose = (el: HTMLElement) => {
        const label = (
          el.getAttribute("aria-label") ||
          el.getAttribute("title") ||
          el.textContent ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (!label || label.length > 80) return false;
        return (
          /kapat|close|dismiss|✕|×|x\b|vazgeç|hayır|şimdi\s*değil|daha\s*sonra|not\s*now|got\s*it|anladım|tamam|kabul|reject|decline|skip/i.test(
            label,
          ) || textRe.test(label)
        );
      };

      // Önce dialog / overlay içindeki kapat düğmeleri
      const roots = [
        ...document.querySelectorAll(
          "[role='dialog'], [role='alertdialog'], [aria-modal='true'], .modal, .overlay, [data-state='open']",
        ),
        document.body,
      ];

      for (const root of roots) {
        const buttons = Array.from(
          root.querySelectorAll(
            "button, [role='button'], a, [aria-label]",
          ),
        ) as HTMLElement[];
        for (const el of buttons) {
          if (!preferClose(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          try {
            el.click();
            n += 1;
            if (n >= 4) return n;
          } catch {
            /* skip */
          }
        }
      }

      // Görünür fixed/sticky banner’larda “X / Kapat / Daha sonra”
      for (const el of clickables) {
        if (n >= 4) break;
        const style = window.getComputedStyle(el);
        const fixed =
          style.position === "fixed" ||
          style.position === "sticky" ||
          !!el.closest("[style*='fixed'], .fixed, .sticky");
        if (!fixed && !el.closest("[role='dialog'], [aria-modal='true']")) continue;
        if (!preferClose(el)) continue;
        try {
          el.click();
          n += 1;
        } catch {
          /* skip */
        }
      }

      return n;
    })
    .catch(() => 0);

  await page.waitForTimeout(350);
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(150);

  // Playwright locator fallback — yaygın kapat metinleri
  const closeLabels = [
    /kapat/i,
    /vazgeç/i,
    /daha sonra/i,
    /şimdi değil/i,
    /anladım/i,
    /tamam/i,
    /kabul et/i,
    /not now/i,
    /dismiss/i,
    /close/i,
    /got it/i,
    /skip/i,
  ];

  for (const re of closeLabels) {
    if (dismissed >= 5) break;
    const btn = page.getByRole("button", { name: re }).first();
    if ((await btn.count().catch(() => 0)) === 0) continue;
    try {
      if (await btn.isVisible({ timeout: 400 }).catch(() => false)) {
        await btn.click({ timeout: 1_200 }).catch(() => undefined);
        dismissed += 1;
        await page.waitForTimeout(200);
      }
    } catch {
      /* skip */
    }
  }

  return dismissed;
}

const VIDEO_CAPTURE_STYLE_ID = "bdigi-video-capture-style";

/**
 * Video kaydı için sayfayı stabilize et:
 * - açık menü/dropdown kapat
 * - sticky header backdrop-blur kapat (Chromium kayıtta menü gibi uzayıp örtüyor)
 * - yatay taşma / sahte zoom engelle
 */
async function preparePageForVideoCapture(page: Page): Promise<void> {
  await page
    .evaluate((styleId) => {
      const root = document.documentElement as HTMLElement;
      root.setAttribute("data-bdigi-video", "1");
      root.style.zoom = "1";
      root.style.transform = "none";
      root.style.touchAction = "pan-y";

      if (!document.getElementById(styleId)) {
        const style = document.createElement("style");
        style.id = styleId;
        style.textContent = `
          html[data-bdigi-video], html[data-bdigi-video] body {
            overflow-x: hidden !important;
            max-width: 100vw !important;
          }
          html[data-bdigi-video] [class*="backdrop-blur"],
          html[data-bdigi-video] .backdrop-blur,
          html[data-bdigi-video] .backdrop-blur-md,
          html[data-bdigi-video] .backdrop-blur-sm,
          html[data-bdigi-video] .backdrop-blur-lg {
            -webkit-backdrop-filter: none !important;
            backdrop-filter: none !important;
          }
          html[data-bdigi-video] header.sticky,
          html[data-bdigi-video] header[class*="sticky"] {
            background-color: #ffffff !important;
            background-image: none !important;
            max-height: 5rem !important;
            overflow: hidden !important;
            transform: none !important;
            will-change: auto !important;
          }
          /* Kaydırma sırasında sticky snap titremesini kes */
          html[data-bdigi-video][data-bdigi-scrolling] header.sticky,
          html[data-bdigi-video][data-bdigi-scrolling] header[class*="sticky"],
          html[data-bdigi-video][data-bdigi-scrolling] .sticky.top-0 {
            position: relative !important;
            top: auto !important;
          }
        `;
        document.head.appendChild(style);
      }

      // Açık dropdown / menüleri kapat (Modüller vb.)
      const expanded = Array.from(
        document.querySelectorAll<HTMLElement>('[aria-expanded="true"]'),
      );
      for (const el of expanded) {
        try {
          el.click();
        } catch {
          el.setAttribute("aria-expanded", "false");
        }
      }

      window.scrollTo(0, 0);
    }, VIDEO_CAPTURE_STYLE_ID)
    .catch(() => undefined);

  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(120);
  await page.keyboard.press("Escape").catch(() => undefined);
}

/**
 * Sayfa layout + font oturana kadar bekle; scroll/zoom sıfırla.
 * Hareket, oturmadan başlamasın.
 */
async function settleShowcasePage(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);

  await page
    .evaluate(async () => {
      try {
        if ("fonts" in document) {
          await (document as Document & { fonts: FontFaceSet }).fonts.ready;
        }
      } catch {
        /* ignore */
      }
      window.scrollTo(0, 0);
    })
    .catch(() => undefined);

  await preparePageForVideoCapture(page);

  // scrollHeight + genişlik stabilize
  let prevH = -1;
  let prevW = -1;
  for (let i = 0; i < 10; i++) {
    const m = await page
      .evaluate(() => ({
        h: Math.max(
          document.documentElement.scrollHeight,
          document.body?.scrollHeight ?? 0,
        ),
        w: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }))
      .catch(() => ({ h: 0, w: 0, iw: 0 }));
    if (m.h > 0 && m.h === prevH && m.w === prevW && i >= 2) break;
    prevH = m.h;
    prevW = m.w;
    await page.waitForTimeout(200);
  }

  await page
    .evaluate(() => {
      window.scrollTo(0, 0);
    })
    .catch(() => undefined);

  // Üst kare net — sticky header boyutu otursun
  await page.waitForTimeout(900);
}

/**
 * Tek akışlı kaydırma: sayfa içi rAF + sabit hız.
 * (mouse.wheel adımları titreme/atlama üretiyordu)
 */
async function continuousPageScroll(page: Page, maxY: number): Promise<void> {
  await page
    .evaluate(
      async ({ maxY: initialMaxY, pxPerSec, maxMs, minMs }) => {
        const root = document.documentElement;
        root.setAttribute("data-bdigi-scrolling", "1");

        const measureMax = () =>
          Math.max(
            0,
            Math.max(
              root.scrollHeight,
              document.body?.scrollHeight ?? 0,
            ) - (window.innerHeight || 800),
          );

        try {
          let endY = Math.max(initialMaxY, measureMax());
          if (endY < 48) return;

          const duration = Math.min(
            maxMs,
            Math.max(minMs, (endY / pxPerSec) * 1000),
          );
          const start = performance.now();
          const startY = window.scrollY || 0;
          let lastRemeasure = start;

          await new Promise<void>((resolve) => {
            const frame = (now: number) => {
              // Lazy içerik için seyrek ölç — her karede ölçmek zıplatır
              if (now - lastRemeasure > 600) {
                endY = Math.max(endY, measureMax());
                lastRemeasure = now;
              }
              const t = Math.min(1, (now - start) / duration);
              // Lineer: sabit kamera hızı (ease-in-out yavaş/hızlı salınım yapıyordu)
              const y = startY + (endY - startY) * t;
              window.scrollTo(0, y);
              if (t < 1) {
                requestAnimationFrame(frame);
              } else {
                window.scrollTo(0, endY);
                resolve();
              }
            };
            requestAnimationFrame(frame);
          });
        } finally {
          root.removeAttribute("data-bdigi-scrolling");
        }
      },
      {
        maxY,
        pxPerSec: 520,
        maxMs: 9_000,
        minMs: 1_400,
      },
    )
    .catch(() => undefined);
}

/**
 * Video / ürün tanıtımı: üstte dur → tüm sayfayı akıcı kaydır → altta kısa dur.
 */
export async function showcasePageTour(page: Page): Promise<void> {
  await settleShowcasePage(page);

  const metrics = await page
    .evaluate(() => {
      const scrollH = Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight ?? 0,
      );
      const viewH = window.innerHeight || 800;
      const maxY = Math.max(0, scrollH - viewH);
      return { scrollH, viewH, maxY };
    })
    .catch(() => ({ scrollH: 800, viewH: 800, maxY: 0 }));

  if (metrics.maxY < 48) {
    await page.waitForTimeout(800);
    return;
  }

  await continuousPageScroll(page, metrics.maxY);
  await page.waitForTimeout(550);
}

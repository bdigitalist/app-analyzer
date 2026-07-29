import type { Page } from "playwright";
import path from "node:path";

/**
 * Screenshot öncesi: menü kapat, tepeye kaydır, font/görsel yerleştir, animasyon kes.
 */
export async function settleForScreenshot(page: Page): Promise<void> {
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(120);

  // Açık drawer / dialog kapatmayı dene
  await page
    .evaluate(() => {
      const open = document.querySelector(
        "button[aria-expanded='true'][aria-controls], [data-state='open'] button",
      ) as HTMLElement | null;
      open?.click();
    })
    .catch(() => undefined);

  await page
    .evaluate(() =>
      window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior }),
    )
    .catch(() => undefined);

  await page
    .evaluate(async () => {
      const style = document.createElement("style");
      style.setAttribute("data-aa-settle", "1");
      style.textContent = `
        *, *::before, *::after {
          animation: none !important;
          transition: none !important;
          caret-color: transparent !important;
        }
      `;
      document.head.appendChild(style);

      try {
        await document.fonts?.ready;
      } catch {
        /* ignore */
      }

      const imgs = Array.from(document.images);
      await Promise.all(
        imgs.slice(0, 40).map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete) {
                resolve();
                return;
              }
              img.addEventListener("load", () => resolve(), { once: true });
              img.addEventListener("error", () => resolve(), { once: true });
              setTimeout(() => resolve(), 1200);
            }),
        ),
      );

      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
    })
    .catch(() => undefined);

  await page.waitForTimeout(180);
}

export async function capturePageScreenshots(
  page: Page,
  shotDir: string,
  routeId: string,
): Promise<{ fullRel: string | null; foldRel: string | null }> {
  await settleForScreenshot(page);

  let fullRel: string | null = null;
  let foldRel: string | null = null;

  const fullName = `${routeId}.png`;
  const foldName = `${routeId}-fold.png`;

  try {
    await page.screenshot({
      path: path.join(shotDir, foldName),
      fullPage: false,
      type: "png",
    });
    foldRel = `screenshots/${foldName}`;
  } catch {
    /* fold opsiyonel */
  }

  try {
    await page.screenshot({
      path: path.join(shotDir, fullName),
      fullPage: true,
      type: "png",
    });
    fullRel = `screenshots/${fullName}`;
  } catch {
    /* full kritik — caller uyarır */
  }

  return { fullRel, foldRel };
}

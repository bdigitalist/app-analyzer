import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";

export type AxeViolationLite = {
  id: string;
  impact?: string | null;
  help: string;
  tags: string[];
  nodes: Array<{ target: string[] }>;
};

export type AxeScanResult = {
  violations: AxeViolationLite[];
  passes: unknown[];
};

/**
 * Turbopack `require.resolve("axe-core/...")` yolunu sahte `[project]/...`
 * stringine çeviriyor; Playwright path ile açamayınca ENOENT oluşuyor.
 * Bu yüzden axe.min.js içeriğini gerçek disk yolundan okuyup enjekte ediyoruz.
 */
let cachedAxeSource: string | null = null;

function resolveAxeMinJsPath(): string {
  const candidates = [
    path.join(process.cwd(), "node_modules", "axe-core", "axe.min.js"),
    path.join(
      process.cwd(),
      "node_modules",
      ".pnpm",
      "node_modules",
      "axe-core",
      "axe.min.js",
    ),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(
    `axe-core/axe.min.js bulunamadı (cwd=${process.cwd()}). npm install axe-core çalıştırın.`,
  );
}

function loadAxeSource(): string {
  if (cachedAxeSource) return cachedAxeSource;
  const filePath = resolveAxeMinJsPath();
  cachedAxeSource = readFileSync(filePath, "utf8");
  if (!cachedAxeSource.trim()) {
    throw new Error(`axe-core boş dosya: ${filePath}`);
  }
  return cachedAxeSource;
}

async function ensureAxeOnPage(page: Page): Promise<void> {
  const hasAxe = await page.evaluate(() => {
    const axe = (window as unknown as { axe?: { run?: unknown } }).axe;
    return typeof axe?.run === "function";
  });
  if (hasAxe) return;

  const source = loadAxeSource();

  // content enjeksiyonu — path kullanma (bundler yolu bozar)
  try {
    await page.addScriptTag({ content: source });
  } catch {
    // Bazı CSP / frame durumlarında addScriptTag başarısız olabilir
    await page.evaluate((src) => {
      // eslint-disable-next-line no-eval
      (0, eval)(src);
    }, source);
  }

  const ready = await page.evaluate(() => {
    const axe = (window as unknown as { axe?: { run?: unknown } }).axe;
    return typeof axe?.run === "function";
  });
  if (!ready) {
    throw new Error("axe-core sayfaya enjekte edildi ama window.axe.run yok");
  }
}

/**
 * axe-core tarama — tarayıcı build’ini içerik olarak enjekte eder.
 * (@axe-core/playwright ve Turbopack path resolve bu ortamda kırılıyor.)
 */
/**
 * Tarama öncesi sayfayı sabitle: animasyon/geçişleri kes, fontları bekle.
 * Geçiş ortasında örneklenen renkler contrast sonucunu koşudan koşuya
 * değiştiriyordu (flaky color-contrast).
 */
async function settleBeforeAxe(page: Page): Promise<void> {
  await page
    .evaluate(async () => {
      if (!document.querySelector("style[data-aa-axe-settle]")) {
        const style = document.createElement("style");
        style.setAttribute("data-aa-axe-settle", "1");
        style.textContent = `
          *, *::before, *::after {
            animation: none !important;
            transition: none !important;
          }
        `;
        document.head.appendChild(style);
      }
      try {
        await document.fonts?.ready;
      } catch {
        /* ignore */
      }
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
    })
    .catch(() => undefined);
  await page.waitForTimeout(150);
}

export async function runAxeAccessibilityScan(
  page: Page,
): Promise<AxeScanResult> {
  await ensureAxeOnPage(page);
  await settleBeforeAxe(page);

  const raw = await page.evaluate(async () => {
    const axe = (window as unknown as {
      axe: {
        run: (
          context?: unknown,
          options?: unknown,
        ) => Promise<{
          violations: Array<{
            id: string;
            impact?: string | null;
            help: string;
            tags: string[];
            nodes: Array<{ target: string[] }>;
          }>;
          passes: unknown[];
        }>;
      };
    }).axe;

    const result = await axe.run(document, {
      runOnly: {
        type: "tag",
        // Yalnızca WCAG A/AA — best-practice WCAG kriteri değildir (uluslararası hizalama)
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
    });

    return {
      violations: result.violations.map((v) => ({
        id: v.id,
        impact: v.impact ?? null,
        help: v.help,
        tags: v.tags ?? [],
        nodes: (v.nodes ?? []).slice(0, 5).map((n) => ({
          target: Array.isArray(n.target)
            ? n.target.map(String)
            : [String(n.target)],
        })),
      })),
      passes: result.passes ?? [],
    };
  });

  return raw;
}

import { chromium, type Browser, type Page } from "playwright";
import { loginWithEmailPassword } from "./login";
import {
  globalLivePath,
  shouldCaptureLive,
  startLiveStream,
} from "./live-preview";
import {
  GLOBAL_LIVE_ID,
  registerLivePage,
  unregisterLivePage,
} from "./live-viewport";
import {
  labelFromPath,
  normalizePath,
  routeToCatalogItem,
  type TestCatalogItem,
} from "./catalog";

const MAX_PATHS = 60;
const MAX_BFS_VISITS = 12;
const MAX_DEPTH = 2;

const BROWSER_ARGS = ["--disable-dev-shm-usage", "--no-sandbox", "--disable-setuid-sandbox"];

async function launchBrowser(headless: boolean): Promise<Browser> {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  try {
    return await chromium.launch({
      headless,
      executablePath,
      args: BROWSER_ARGS,
    });
  } catch (launchErr) {
    const msg = launchErr instanceof Error ? launchErr.message : String(launchErr);
    if (!msg.includes("Executable doesn't exist")) throw launchErr;
    try {
      return await chromium.launch({
        channel: "chrome",
        headless,
        args: BROWSER_ARGS,
      });
    } catch {
      return await chromium.launch({
        channel: "msedge",
        headless,
        args: BROWSER_ARGS,
      });
    }
  }
}

export type DiscoverInput = {
  baseUrl: string;
  email: string;
  password: string;
  /** app = önce giriş · public = doğrudan siteyi tara */
  authMode?: "app" | "public";
  headless?: boolean;
  /** Optional start path after login (default: current post-login URL) */
  startPath?: string;
};

function isSkippablePath(path: string): boolean {
  if (/^\/(login|logout|signin|sign-in|signup|register|auth|giris)/i.test(path)) {
    return true;
  }
  if (/\.(png|jpg|jpeg|svg|css|js|ico|webp|woff2?|map)$/i.test(path)) return true;
  if (path.startsWith("/api/") || path.startsWith("/_next")) return true;
  return false;
}

async function collectAnchors(
  page: Page,
  origin: string,
): Promise<{ href: string; text: string }[]> {
  return page.evaluate((siteOrigin) => {
    const anchors = Array.from(document.querySelectorAll("a[href]"));
    const out: { href: string; text: string }[] = [];
    for (const a of anchors) {
      const el = a as HTMLAnchorElement;
      const href = el.href;
      if (!href || href.startsWith("javascript:") || href.startsWith("mailto:")) continue;
      try {
        const u = new URL(href);
        if (u.origin !== siteOrigin) continue;
        const text = (el.innerText || el.getAttribute("aria-label") || "").trim();
        out.push({ href: u.pathname + u.search, text });
      } catch {
        /* skip */
      }
    }
    return out;
  }, origin);
}

/** Hamburger / nav drawer — keşifte bir kez aç, link topla, kapat. */
async function openNavChromeOnce(page: Page): Promise<void> {
  const toggle = page
    .locator(
      [
        "button[aria-label*='menu' i]",
        "button[aria-label*='menü' i]",
        "button[aria-label*='navigation' i]",
        "button[aria-controls]",
        "[data-testid*='menu' i]",
        "header button",
        "nav button",
      ].join(", "),
    )
    .first();

  const count = await toggle.count().catch(() => 0);
  if (count === 0) return;

  try {
    const label = (
      (await toggle.getAttribute("aria-label")) ||
      (await toggle.textContent()) ||
      ""
    ).toLowerCase();
    const expanded = await toggle.getAttribute("aria-expanded");
    // Sadece menü benzeri veya aria-expanded taşıyanları dene
    const looksLikeMenu =
      /menu|menü|nav|sidebar|drawer|☰|≡/.test(label) ||
      expanded != null ||
      (await toggle.getAttribute("aria-controls")) != null;
    if (!looksLikeMenu && label.length > 20) return;

    await toggle.click({ timeout: 2_500 }).catch(() => undefined);
    await page.waitForTimeout(450);
  } catch {
    /* ignore */
  }
}

async function closeNavChrome(page: Page): Promise<void> {
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(200);
  // Açık kalan drawer toggle'ını kapat
  const openToggle = page.locator("button[aria-expanded='true']").first();
  if ((await openToggle.count().catch(() => 0)) > 0) {
    await openToggle.click({ timeout: 1_500 }).catch(() => undefined);
    await page.waitForTimeout(200);
  }
}

/**
 * Login → sığ BFS ile same-origin path toplama.
 * Derinlik ≤ 2, max 12 ziyaret, max 60 path. Liste UI’da seçilir.
 */
export async function discoverRoutes(input: DiscoverInput): Promise<{
  tests: TestCatalogItem[];
  landedAt: string;
}> {
  const baseUrl = input.baseUrl.replace(/\/$/, "");
  const live = shouldCaptureLive(input);
  let browser: Browser | undefined;
  let stream: ReturnType<typeof startLiveStream> | null = null;

  try {
    browser = await launchBrowser(true);
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "tr-TR",
    });
    const page = await context.newPage();
    registerLivePage(GLOBAL_LIVE_ID, page, "desktop");
    stream = live
      ? startLiveStream(page, globalLivePath(), 500, {
          controlId: GLOBAL_LIVE_ID,
          initialMode: "desktop",
        })
      : null;

    const isPublic = input.authMode === "public";
    if (isPublic) {
      const start =
        input.startPath != null
          ? `${baseUrl}${normalizePath(input.startPath)}`
          : baseUrl;
      await page.goto(start, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
    } else {
      await loginWithEmailPassword(page, baseUrl, input.email, input.password);
      if (input.startPath) {
        await page.goto(`${baseUrl}${normalizePath(input.startPath)}`, {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        });
      }
    }

    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(500);

    const origin = new URL(baseUrl).origin;
    const landedAt = page.url();

    type QueueItem = { path: string; depth: number; label: string };
    const pathMeta = new Map<string, string>(); // path → best label
    const queue: QueueItem[] = [];
    const visited = new Set<string>();

    const addPath = (rawHref: string, text: string, depth: number) => {
      const path = normalizePath(rawHref.split("?")[0] ?? rawHref);
      if (isSkippablePath(path)) return;
      const label = text.replace(/\s+/g, " ").trim().slice(0, 80) || labelFromPath(path);
      if (!pathMeta.has(path)) {
        pathMeta.set(path, label);
        if (depth < MAX_DEPTH && pathMeta.size <= MAX_PATHS) {
          queue.push({ path, depth, label });
        }
      } else if (label.length > (pathMeta.get(path)?.length ?? 0)) {
        pathMeta.set(path, label);
      }
    };

    // Landing path
    try {
      const cur = new URL(landedAt);
      if (cur.origin === origin) {
        addPath(cur.pathname, labelFromPath(cur.pathname), 0);
      }
    } catch {
      /* skip */
    }

    // Menüyü bir kez aç, link topla
    await openNavChromeOnce(page);
    await page.evaluate(() => window.scrollBy(0, 400)).catch(() => undefined);
    await page.waitForTimeout(250);

    let links = await collectAnchors(page, origin);
    for (const item of links) addPath(item.href, item.text, 0);

    await closeNavChrome(page);
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);

    // BFS: ziyaret et, yeni link topla
    let visits = 0;
    while (queue.length > 0 && visits < MAX_BFS_VISITS && pathMeta.size < MAX_PATHS) {
      const next = queue.shift()!;
      if (visited.has(next.path)) continue;
      if (next.depth >= MAX_DEPTH) continue;
      visited.add(next.path);
      visits += 1;

      // Landing zaten açık — aynı path ise tekrar gitme
      const currentPath = normalizePath(new URL(page.url()).pathname);
      if (currentPath !== next.path || visits > 1) {
        try {
          await page.goto(`${baseUrl}${next.path}`, {
            waitUntil: "domcontentloaded",
            timeout: 45_000,
          });
          await page
            .waitForLoadState("networkidle", { timeout: 12_000 })
            .catch(() => undefined);
          await page.waitForTimeout(350);
        } catch {
          continue;
        }
      }

      links = await collectAnchors(page, origin);
      for (const item of links) {
        addPath(item.href, item.text, next.depth + 1);
        if (pathMeta.size >= MAX_PATHS) break;
      }
    }

    const tests: TestCatalogItem[] = [];
    let i = 0;
    for (const [path, label] of pathMeta) {
      tests.push(
        routeToCatalogItem({ path, label, group: "Keşfedilen" }, "discover", i++),
      );
      if (tests.length >= MAX_PATHS) break;
    }

    await context.close();
    return { tests, landedAt };
  } finally {
    if (stream) await stream.stop().catch(() => undefined);
    unregisterLivePage(GLOBAL_LIVE_ID);
    await browser?.close().catch(() => undefined);
  }
}

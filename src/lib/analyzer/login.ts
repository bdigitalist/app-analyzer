import type { Locator, Page } from "playwright";

const LOGIN_PATHS = ["/login", "/signin", "/sign-in", "/giris"];

async function firstVisible(
  page: Page,
  selectors: string[],
  timeoutMs: number,
): Promise<Locator | null> {
  const per = Math.max(1_500, Math.floor(timeoutMs / selectors.length));
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    try {
      await loc.waitFor({ state: "visible", timeout: per });
      return loc;
    } catch {
      /* next */
    }
  }
  return null;
}

async function gotoLoginPage(page: Page, baseUrl: string): Promise<void> {
  let lastErr: unknown;
  for (const path of LOGIN_PATHS) {
    try {
      await page.goto(`${baseUrl}${path}`, {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      const email = await firstVisible(
        page,
        [
          "#email",
          "input[type='email']",
          "input[name*='email' i]",
          "input[autocomplete='username']",
          "input[autocomplete='email']",
        ],
        8_000,
      );
      if (email) return;
    } catch (err) {
      lastErr = err;
    }
  }
  // Son çare: base URL üzerinde form ara
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
  const email = await firstVisible(
    page,
    ["#email", "input[type='email']", "input[name*='email' i]"],
    12_000,
  );
  if (!email) {
    throw lastErr instanceof Error
      ? lastErr
      : new Error("Giriş formu bulunamadı (/login, /signin veya ana sayfa).");
  }
}

/** Generic email/password login with selector fallbacks. */
export async function loginWithEmailPassword(
  page: Page,
  baseUrl: string,
  email: string,
  password: string,
): Promise<void> {
  const root = baseUrl.replace(/\/$/, "");
  await gotoLoginPage(page, root);

  const emailInput = await firstVisible(
    page,
    [
      "#email",
      "input[type='email']",
      "input[name*='email' i]",
      "input[autocomplete='username']",
      "input[autocomplete='email']",
      "input[type='text']",
    ],
    20_000,
  );
  if (!emailInput) throw new Error("E-posta alanı bulunamadı");

  const passwordInput = await firstVisible(
    page,
    [
      "#password",
      "input[type='password']",
      "input[name*='password' i]",
      "input[autocomplete='current-password']",
    ],
    15_000,
  );
  if (!passwordInput) throw new Error("Şifre alanı bulunamadı");

  await emailInput.fill(email);
  await passwordInput.fill(password);

  const submitByRole = page.getByRole("button", {
    name: /Giriş Yap|Giriş yapılıyor|Sign in|Log in|Login|Oturum/i,
  });
  const submitFallback = page.locator("button[type='submit'], input[type='submit']").first();

  const clickSubmit = async () => {
    if ((await submitByRole.count().catch(() => 0)) > 0) {
      await submitByRole.first().click({ timeout: 10_000 });
      return;
    }
    await submitFallback.click({ timeout: 10_000 });
  };

  await Promise.all([
    page.waitForURL(
      (url) => {
        const p = url.pathname.toLowerCase();
        return !LOGIN_PATHS.some((lp) => p === lp || p.startsWith(`${lp}/`));
      },
      { timeout: 60_000 },
    ),
    clickSubmit(),
  ]);

  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
}

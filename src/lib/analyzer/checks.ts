import type { Page } from "playwright";
import type { Finding, Severity } from "./types";

const ERROR_TEXT_PATTERNS: RegExp[] = [
  /application error/i,
  /this page couldn'?t load/i,
  /something went wrong/i,
  /bir hata oluştu/i,
  /beklenmeyen bir hata/i,
  /internal server error/i,
  /uncaught (exception|error)/i,
  /chunkloaderror/i,
];

const NOISE_CONSOLE =
  /Download the React DevTools|\[Fast Refresh\]|hydrat|third-party|favicon\.ico|net::ERR_ABORTED|Minified React error #418|Minified React error #423|Minified React error #425/i;

export function isNoisyConsole(msg: string): boolean {
  return NOISE_CONSOLE.test(msg);
}

export function isNoisyNetwork(url: string, errorText?: string): boolean {
  if (url.includes("?_rsc=") || url.includes("&_rsc=")) return true;
  if (errorText && /ERR_ABORTED|ERR_FAILED/i.test(errorText) && /_rsc=/.test(url)) {
    return true;
  }
  // Playwright navigation race — document abort is not a product defect
  if (errorText && /ERR_ABORTED/i.test(errorText)) return true;
  return false;
}

export function isNoisyPageError(msg: string): boolean {
  return /Minified React error #(418|423|425)/i.test(msg);
}

export function worstSeverity(
  findings: Finding[],
  opts?: { includeTool?: boolean },
): Severity {
  const includeTool = opts?.includeTool ?? false;
  const relevant = includeTool
    ? findings
    : findings.filter((f) => {
        if (f.origin === "tool") return false;
        if (f.origin === "target") return true;
        return (
          f.code !== "axe_error" &&
          f.code !== "axe_tool_error" &&
          f.code !== "explore_failed"
        );
      });
  if (relevant.some((f) => f.severity === "fail")) return "fail";
  if (relevant.some((f) => f.severity === "warn")) return "warn";
  return "pass";
}

export async function collectDomFindings(
  page: Page,
  expectSelector?: string,
  opts?: { authRequired?: boolean },
): Promise<Finding[]> {
  const findings: Finding[] = [];

  const bodyText = await page
    .locator("body")
    .innerText({ timeout: 5_000 })
    .catch(() => "");

  for (const re of ERROR_TEXT_PATTERNS) {
    if (re.test(bodyText)) {
      findings.push({
        severity: "fail",
        code: "dom_error_text",
        message: `Sayfada hata metni: ${re.source}`,
      });
      break;
    }
  }

  const nextOverlay = await page
    .locator("nextjs-portal, [data-nextjs-dialog-overlay]")
    .count()
    .catch(() => 0);
  if (nextOverlay > 0) {
    findings.push({
      severity: "fail",
      code: "nextjs_overlay",
      message: "Next.js hata overlay görünür",
    });
  }

  if (expectSelector) {
    const count = await page.locator(expectSelector).count().catch(() => 0);
    if (count === 0) {
      findings.push({
        severity: "warn",
        code: "missing_selector",
        message: `Beklenen içerik yok: ${expectSelector}`,
      });
    }
  }

  const authRequired = opts?.authRequired !== false;
  const pathname = new URL(page.url()).pathname;
  if (authRequired && pathname.includes("/login")) {
    findings.push({
      severity: "fail",
      code: "auth_redirect",
      message: "Sayfa login’e yönlendirdi (oturum/yetki)",
    });
  }

  return findings;
}

export function findingsFromConsole(errors: string[]): Finding[] {
  return errors.slice(0, 12).map((message) => ({
    severity: "warn" as const,
    code: "console_error",
    message: message.slice(0, 400),
  }));
}

export function findingsFromPageErrors(errors: string[]): Finding[] {
  return errors.slice(0, 8).map((message) => ({
    severity: "fail" as const,
    code: "page_error",
    message: message.slice(0, 400),
  }));
}

export function findingsFromNetwork(
  failures: { url: string; status?: number; errorText?: string }[],
): Finding[] {
  return failures
    .filter((f) => !isNoisyNetwork(f.url, f.errorText))
    .slice(0, 15)
    .map((f) => ({
      severity: (f.status && f.status >= 500 ? "fail" : "warn") as Severity,
      code: "network",
      message: `${f.status ?? "ERR"} ${f.url.slice(0, 180)}${f.errorText ? ` — ${f.errorText}` : ""}`,
    }));
}

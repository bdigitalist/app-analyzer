import { NextResponse } from "next/server";

const RATE_LIMIT_WINDOW_MS = 60_000;
const requests = new Map<string, { count: number; resetsAt: number }>();

export function noStoreJson(
  body: unknown,
  init?: { status?: number },
): NextResponse {
  return NextResponse.json(body, {
    status: init?.status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
    },
  });
}

export function rejectCrossOriginRequest(req: Request): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;

  const expectedHost =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host");

  try {
    if (expectedHost && new URL(origin).host === expectedHost) return null;
  } catch {
    // Invalid origins are rejected below.
  }

  return noStoreJson(
    { error: "Güvenlik doğrulaması başarısız." },
    { status: 403 },
  );
}

export function enforceRateLimit(
  req: Request,
  scope: string,
  maxRequests: number,
): NextResponse | null {
  const forwardedFor = req.headers.get("x-forwarded-for");
  const clientAddress = forwardedFor?.split(",")[0]?.trim() || "local";
  const key = `${scope}:${clientAddress}`;
  const now = Date.now();
  const current = requests.get(key);

  if (!current || current.resetsAt <= now) {
    requests.set(key, { count: 1, resetsAt: now + RATE_LIMIT_WINDOW_MS });
    return null;
  }

  if (current.count >= maxRequests) {
    return noStoreJson(
      { error: "Çok fazla istek gönderildi. Bir dakika sonra tekrar deneyin." },
      { status: 429 },
    );
  }

  current.count += 1;
  return null;
}

/**
 * "bdigital.ist", "www.bdigital.ist" veya "https://bdigital.ist" kabul eder.
 * Şema yoksa https:// ekler.
 */
export function normalizeSecureBaseUrl(value: string): string {
  let raw = value.trim().replace(/\/$/, "");
  if (!raw) {
    throw new Error("Geçersiz Base URL.");
  }

  // Şema yoksa https:// ekle (bdigital.ist, www.bdigital.ist)
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    raw = `https://${raw}`;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Geçersiz Base URL.");
  }

  if (url.username || url.password) {
    throw new Error("URL içinde kullanıcı adı veya şifre kullanmayın.");
  }

  const localHostnames = new Set(["localhost", "127.0.0.1", "::1"]);
  const isSecure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && localHostnames.has(url.hostname));

  if (!isSecure) {
    throw new Error(
      "Kimlik bilgilerinin korunması için hedef adres HTTPS kullanmalıdır.",
    );
  }

  if (!url.hostname || !url.hostname.includes(".")) {
    // localhost hariç host adı nokta içermeli (ornek.com)
    if (!localHostnames.has(url.hostname)) {
      throw new Error("Geçersiz Base URL.");
    }
  }

  return url.toString().replace(/\/$/, "");
}

export function validateCredentials(
  email: string,
  password: string,
  authMode: "app" | "public" = "app",
): string | null {
  if (authMode === "public") {
    if (email.length > 254) return "E-posta adresi çok uzun.";
    if (password.length > 1_024) return "Şifre çok uzun.";
    return null;
  }
  if (!email || !password) return "E-posta ve şifre gerekli.";
  if (email.length > 254) return "E-posta adresi çok uzun.";
  if (password.length > 1_024) return "Şifre çok uzun.";
  return null;
}

export function redactSecrets(
  error: unknown,
  secrets: Array<string | undefined>,
): string {
  let message = error instanceof Error ? error.message : String(error);

  for (const secret of secrets) {
    if (secret) message = message.replaceAll(secret, "[gizlendi]");
  }

  return message.slice(0, 1_000);
}

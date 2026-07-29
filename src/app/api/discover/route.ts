import { discoverRoutes } from "@/lib/analyzer/discover";
import {
  enforceRateLimit,
  noStoreJson,
  normalizeSecureBaseUrl,
  redactSecrets,
  rejectCrossOriginRequest,
  validateCredentials,
} from "@/lib/analyzer/request-security";

export const runtime = "nodejs";
export const maxDuration = 180;

export async function POST(req: Request) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;

  const rateLimitError = enforceRateLimit(req, "discover", 6);
  if (rateLimitError) return rateLimitError;

  const body = (await req.json()) as {
    baseUrl?: string;
    email?: string;
    password?: string;
    authMode?: "app" | "public";
    headless?: boolean;
    startPath?: string;
  };

  let baseUrl: string;
  const email = (body.email ?? "").trim();
  const password = body.password ?? "";
  const authMode = body.authMode === "public" ? "public" : "app";

  const credentialError = validateCredentials(email, password, authMode);
  if (!(body.baseUrl ?? "").trim() || credentialError) {
    return noStoreJson(
      { error: credentialError ?? "Base URL gerekli." },
      { status: 400 },
    );
  }

  try {
    baseUrl = normalizeSecureBaseUrl(body.baseUrl ?? "");
  } catch (error) {
    return noStoreJson(
      { error: error instanceof Error ? error.message : "Geçersiz Base URL." },
      { status: 400 },
    );
  }

  try {
    const result = await discoverRoutes({
      baseUrl,
      email,
      password,
      authMode,
      headless: body.headless !== false,
      startPath: body.startPath?.trim() || undefined,
    });
    return noStoreJson(result);
  } catch (err) {
    return noStoreJson(
      {
        error: redactSecrets(err, [email, password]),
      },
      { status: 500 },
    );
  }
}

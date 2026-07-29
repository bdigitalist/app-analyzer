import {
  applyLiveViewport,
  GLOBAL_LIVE_ID,
} from "@/lib/analyzer/live-viewport";
import {
  noStoreJson,
  rejectCrossOriginRequest,
} from "@/lib/analyzer/request-security";
import type { ViewportMode } from "@/lib/analyzer/types";

export const runtime = "nodejs";

/** Keşif / global canlı oturum için anlık masaüstü↔mobil */
export async function POST(req: Request) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;

  const body = (await req.json().catch(() => ({}))) as {
    viewportMode?: string;
  };
  const viewportMode: ViewportMode =
    body.viewportMode === "mobile" ? "mobile" : "desktop";

  const result = await applyLiveViewport(GLOBAL_LIVE_ID, viewportMode);
  return noStoreJson(result);
}

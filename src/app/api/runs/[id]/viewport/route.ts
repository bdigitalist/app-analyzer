import { applyLiveViewport } from "@/lib/analyzer/live-viewport";
import {
  noStoreJson,
  rejectCrossOriginRequest,
} from "@/lib/analyzer/request-security";
import { readRunRecord } from "@/lib/analyzer/store";
import type { ViewportMode } from "@/lib/analyzer/types";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;

  const { id } = await params;
  const record = await readRunRecord(id);
  if (!record) {
    return noStoreJson({ error: "Run bulunamadı" }, { status: 404 });
  }

  if (
    record.status !== "running" &&
    record.status !== "queued"
  ) {
    return noStoreJson(
      { error: "Koşu aktif değil — viewport değiştirilemez" },
      { status: 409 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    viewportMode?: string;
  };
  const viewportMode: ViewportMode =
    body.viewportMode === "mobile" ? "mobile" : "desktop";

  const result = await applyLiveViewport(id, viewportMode);
  return noStoreJson(result);
}

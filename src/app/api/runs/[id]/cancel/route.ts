import { NextResponse } from "next/server";
import { requestCancel } from "@/lib/analyzer/run-control";
import { patchRunWithLog } from "@/lib/analyzer/run-log";
import { readRunRecord } from "@/lib/analyzer/store";
import { noStoreJson, rejectCrossOriginRequest } from "@/lib/analyzer/request-security";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;

  const { id } = await params;
  const record = await readRunRecord(id);
  if (!record) {
    return NextResponse.json({ error: "Run bulunamadı" }, { status: 404 });
  }

  if (
    record.status === "completed" ||
    record.status === "failed" ||
    record.status === "cancelled"
  ) {
    return noStoreJson(record);
  }

  const result = await requestCancel(id);

  // Orphan / ölü süreç: bayrak yeterli değil, kaydı hemen kapat
  if (result === "flagged") {
    const next = await patchRunWithLog(
      record,
      {
        status: "cancelled",
        error: "Kullanıcı tarafından durduruldu",
        progress: {
          ...record.progress,
          currentLabel: "Durduruldu",
        },
      },
      [
        {
          level: "warn",
          message: `Durduruldu · ${record.progress.current}/${record.progress.total || "—"} (süreç yanıt vermiyordu)`,
        },
      ],
    );
    return noStoreJson(next);
  }

  const live = await readRunRecord(id);
  return noStoreJson({
    ...(live ?? record),
    cancelRequested: true,
  });
}

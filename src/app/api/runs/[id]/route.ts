import { NextResponse } from "next/server";
import { readRunRecord } from "@/lib/analyzer/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  const record = await readRunRecord(id);
  if (!record) {
    return NextResponse.json({ error: "Run bulunamadı" }, { status: 404 });
  }
  return NextResponse.json(record);
}

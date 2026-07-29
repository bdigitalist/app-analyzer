import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { runLivePath } from "@/lib/analyzer/live-preview";
import { isValidRunId } from "@/lib/analyzer/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  if (!isValidRunId(id)) {
    return NextResponse.json({ error: "Geçersiz id" }, { status: 400 });
  }
  try {
    const buf = await fs.readFile(runLivePath(id));
    if (!buf.length) {
      return new NextResponse(null, { status: 204 });
    }
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store, max-age=0",
        "Content-Length": String(buf.length),
      },
    });
  } catch {
    return new NextResponse(null, { status: 204 });
  }
}

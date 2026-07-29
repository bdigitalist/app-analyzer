import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isValidRunId, screenshotsDir } from "@/lib/analyzer/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; name: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { id, name } = await params;
  if (!isValidRunId(id)) {
    return NextResponse.json({ error: "Geçersiz id" }, { status: 400 });
  }
  if (!/^[a-z0-9_-]+\.png$/i.test(name)) {
    return NextResponse.json({ error: "Geçersiz dosya" }, { status: 400 });
  }
  const filePath = path.join(screenshotsDir(id), name);
  try {
    const buf = await fs.readFile(filePath);
    return new NextResponse(buf, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Screenshot yok" }, { status: 404 });
  }
}

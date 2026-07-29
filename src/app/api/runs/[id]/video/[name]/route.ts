import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isValidRunId, runDir } from "@/lib/analyzer/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; name: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { id, name } = await params;
  if (!isValidRunId(id)) {
    return NextResponse.json({ error: "Geçersiz id" }, { status: 400 });
  }
  if (
    !/^capture-(desktop|mobile)\.webm$/i.test(name) &&
    !/^[a-z0-9][a-z0-9.-]{0,80}-(desktop|mobile)\.webm$/i.test(name)
  ) {
    return NextResponse.json({ error: "Geçersiz dosya" }, { status: 400 });
  }
  const filePath = path.join(runDir(id), name);
  try {
    const buf = await fs.readFile(filePath);
    return new NextResponse(buf, {
      headers: {
        "Content-Type": "video/webm",
        "Content-Disposition": `inline; filename="${name.replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Video yok" }, { status: 404 });
  }
}

import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { globalLivePath } from "@/lib/analyzer/live-preview";

export const runtime = "nodejs";

export async function GET() {
  try {
    const buf = await fs.readFile(globalLivePath());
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

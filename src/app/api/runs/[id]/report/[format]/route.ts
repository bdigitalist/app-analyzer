import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  buildReportPdf,
  buildStandaloneHtml,
  readReportJson,
} from "@/lib/analyzer/report-html";
import { runDir } from "@/lib/analyzer/store";

export const runtime = "nodejs";
export const maxDuration = 120;

type Params = { params: Promise<{ id: string; format: string }> };

function fileSafeSlug(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function siteNameFromUrl(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "site";
  }
}

function pdfFilename(report: { baseUrl: string; generatedAt: string }): string {
  const site = fileSafeSlug(siteNameFromUrl(report.baseUrl)) || "site";
  const date = report.generatedAt.slice(0, 10) || new Date().toISOString().slice(0, 10);
  return `${site}-bdigi-uygulama-denetcisi-${date}.pdf`;
}

export async function GET(_req: Request, { params }: Params) {
  const { id, format } = await params;

  if (format === "json") {
    try {
      const raw = await fs.readFile(path.join(runDir(id), "report.json"), "utf8");
      return new NextResponse(raw, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="bdigi-uygulama-denetcisi-${id}.json"`,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return NextResponse.json({ error: "Rapor yok" }, { status: 404 });
    }
  }

  if (format === "html") {
    const report = await readReportJson(id);
    if (!report) {
      return NextResponse.json({ error: "Rapor yok" }, { status: 404 });
    }
    const html = await buildStandaloneHtml(report);
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="bdigi-uygulama-denetcisi-${id}.html"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (format === "pdf") {
    const report = await readReportJson(id);
    if (!report) {
      return NextResponse.json({ error: "Rapor yok" }, { status: 404 });
    }
    try {
      const pdf = await buildReportPdf(report);
      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${pdfFilename(report)}"`,
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? `PDF oluşturulamadı: ${err.message}`
              : "PDF oluşturulamadı",
        },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ error: "Geçersiz format" }, { status: 400 });
}

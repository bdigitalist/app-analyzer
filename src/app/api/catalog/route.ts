import { NextResponse } from "next/server";
import { TEST_CATEGORIES } from "@/lib/analyzer/catalog";

export const runtime = "nodejs";

/** Generic categories only — no product-specific default tests. */
export async function GET() {
  return NextResponse.json({
    categories: TEST_CATEGORIES,
    tests: [],
    estimateAllSec: 0,
  });
}

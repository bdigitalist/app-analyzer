import type { AuditRoute } from "./routes";

export type TestCategoryId = "discovered" | "custom" | "core";

export type TestCatalogItem = AuditRoute & {
  description: string;
  categoryId: TestCategoryId;
  estimatedSec: number;
  accent: string;
  chip: string;
  source?: "discover" | "manual";
};

export type TestCategoryMeta = {
  id: TestCategoryId;
  label: string;
  blurb: string;
  accent: string;
};

export const TEST_CATEGORIES: TestCategoryMeta[] = [
  {
    id: "discovered",
    label: "Keşfedilen",
    blurb: "Giriş sonrası siteden otomatik bulunan ekranlar",
    accent: "#2dd4bf",
  },
  {
    id: "custom",
    label: "Özel",
    blurb: "Sizin eklediğiniz path’ler",
    accent: "#a78bfa",
  },
  {
    id: "core",
    label: "Genel",
    blurb: "Ortak / sınıflandırılmamış",
    accent: "#38bdf8",
  },
];

const ACCENTS = ["#2dd4bf", "#38bdf8", "#a78bfa", "#fbbf24", "#fb7185", "#34d399", "#f472b6"];

export function slugFromPath(path: string): string {
  const clean = path.replace(/^\//, "").replace(/\/+/g, "-").replace(/[^a-zA-Z0-9_-]/g, "") || "home";
  return clean.slice(0, 64);
}

export function labelFromPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return "Ana sayfa";
  const last = parts[parts.length - 1] ?? "sayfa";
  return last
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function routeToCatalogItem(
  route: Pick<AuditRoute, "path" | "label"> & { id?: string; group?: string },
  source: "discover" | "manual" = "manual",
  index = 0,
): TestCatalogItem {
  const path = normalizePath(route.path);
  const id = route.id || slugFromPath(path);
  const accent = ACCENTS[index % ACCENTS.length]!;
  return {
    id,
    path,
    label: route.label?.trim() || labelFromPath(path),
    group: route.group ?? (source === "discover" ? "Keşfedilen" : "Özel"),
    expectSelector: "main, body",
    description:
      source === "discover"
        ? `Keşfedilen ekran: ${path}`
        : `Manuel eklenen rota: ${path}`,
    categoryId: source === "discover" ? "discovered" : "custom",
    estimatedSec: 8,
    accent,
    chip: source === "discover" ? "teal" : "violet",
    source,
  };
}

export function normalizePath(raw: string): string {
  let p = raw.trim();
  if (!p) return "/";
  try {
    if (p.startsWith("http://") || p.startsWith("https://")) {
      p = new URL(p).pathname;
    }
  } catch {
    /* keep as-is */
  }
  if (!p.startsWith("/")) p = `/${p}`;
  // drop query/hash
  p = p.split("?")[0]!.split("#")[0]!;
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p || "/";
}

/** Resolve routes from client-supplied list (generic — no product defaults). */
export function resolveRoutesFromConfig(
  routes?: Array<{ id?: string; path: string; label?: string; group?: string }>,
): AuditRoute[] {
  if (!routes || routes.length === 0) return [];
  return routes.map((r, i) => {
    const path = normalizePath(r.path);
    return {
      id: r.id || slugFromPath(path) || `route-${i}`,
      path,
      label: r.label?.trim() || labelFromPath(path),
      group: r.group ?? "Genel",
      expectSelector: "main, body",
    };
  });
}

export function estimateSecondsForCount(count: number): number {
  return count > 0 ? 12 + count * 8 : 0;
}

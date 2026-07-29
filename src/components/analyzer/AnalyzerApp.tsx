"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AuditReport,
  Finding,
  RunLogLine,
  RunMode,
  RunRecord,
  Severity,
  StandardCheckResult,
  TargetAuthMode,
  VideoReport,
  ViewportMode,
} from "@/lib/analyzer/types";
import {
  AUDIT_METHODOLOGY,
  PRIORITY_LABELS,
  REPORT_SECTIONS,
  SEVERITY_GLOSSARY,
} from "@/lib/analyzer/methodology";
import {
  enrichSummary,
  formatHealthStatusDetail,
  formatHealthStatusHeadline,
  pageBadgeLabel,
  sortPagesByPriority,
} from "@/lib/analyzer/health-score";
import {
  checkCounts,
  collectToolNotes,
  displaySeverityLabel,
  findingTitle,
  groupChecks,
  groupResultLine,
  isToolOrigin,
  listCriticalPages,
  pageDisplayUrl,
  uniqueTargetIssues,
} from "@/lib/analyzer/report-display";

type CatalogTest = {
  id: string;
  path: string;
  label: string;
  group: string;
  description: string;
  categoryId: string;
  estimatedSec: number;
  accent: string;
  chip: string;
  source?: "discover" | "manual";
};

type CatalogCategory = {
  id: string;
  label: string;
  blurb: string;
  accent: string;
};

type RunListItem = {
  runId: string;
  status: string;
  mode?: RunMode;
  projectSlug?: string | null;
  storagePath?: string | null;
  createdAt: string;
  config: RunRecord["config"];
  progress: RunRecord["progress"];
  summary: AuditReport["summary"] | null;
  videoReport: {
    viewportMode: ViewportMode;
    routeCount: number;
    videoRel: string | null;
    durationMs: number;
  } | null;
  error: string | null;
};

type FilterSev = "all" | Severity;

/** Eski sürümün localStorage kaydı — açılışta temizlenir (bayat ekran listesi kalmasın) */
const LEGACY_STORAGE_KEY = "app-analyzer.routes.v1";

function runApiBase(runId: string): string {
  return `/api/runs/${encodeURIComponent(runId)}`;
}

const FALLBACK_CATEGORIES: CatalogCategory[] = [
  { id: "discovered", label: "Keşfedilen", blurb: "", accent: "#3dff8a" },
  { id: "custom", label: "Özel", blurb: "", accent: "#ff9a4d" },
];

const STATUS_TR: Record<string, string> = {
  queued: "Sırada",
  running: "Çalışıyor",
  completed: "Tamam",
  failed: "Hata",
  cancelled: "Durduruldu",
};

const HISTORY_PAGE_SIZE = 10;

/** Log satırlarından birikimli kritik / öneri (sayfa özeti + güncel faz) */
function tallyFindingsFromRunLogs(lines: RunLogLine[]): {
  critical: number;
  advice: number;
} {
  let critical = 0;
  let advice = 0;
  let phaseCritical = 0;
  let phaseAdvice = 0;

  for (const line of lines) {
    const msg = line.message;
    // Sayfa tamam: "... (3 öneri · 2 kritik) · 1234ms"
    const pageDone = msg.match(
      /\((\d+)\s*öneri\s*·\s*(\d+)\s*kritik\)\s*·\s*\d+ms/i,
    );
    if (pageDone) {
      advice += Number(pageDone[1]);
      critical += Number(pageDone[2]);
      phaseCritical = 0;
      phaseAdvice = 0;
      continue;
    }
    // Faz özeti: "HTML / WCAG yapısal: 10 uygun · 1 öneri · 2 kritik"
    const phase = msg.match(
      /:\s*\d+\s*uygun\s*·\s*(\d+)\s*öneri\s*·\s*(\d+)\s*kritik/i,
    );
    if (phase) {
      phaseAdvice += Number(phase[1]);
      phaseCritical += Number(phase[2]);
    }
  }

  return {
    critical: critical + phaseCritical,
    advice: advice + phaseAdvice,
  };
}

function HistoryRunsFold({
  history,
  onSelect,
}: {
  history: RunListItem[];
  onSelect: (run: RunListItem) => void;
}) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(history.length / HISTORY_PAGE_SIZE));

  useEffect(() => {
    setPage((p) => Math.min(p, pageCount));
  }, [history.length, pageCount]);

  const slice = history.slice(
    (page - 1) * HISTORY_PAGE_SIZE,
    page * HISTORY_PAGE_SIZE,
  );

  return (
    <div className="hud-panel hud-history-panel hud-aux-panel">
      <div className="hud-corners">
        <span className="tl" />
        <span className="tr" />
        <span className="bl" />
        <span className="br" />
      </div>
      <details className="hud-history-fold">
        <summary>
          <span>Önceki testler</span>
          <span className="hud-history-fold-meta">
            <span className="font-hud">{history.length}</span> kayıt
          </span>
        </summary>
        <div className="hud-history-fold-body hud-aux-scroll">
          {history.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-[var(--fg-muted)]">
              Henüz kayıt yok
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[var(--line-soft)]">
                {slice.map((r) => (
                  <li key={r.runId}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-[rgba(61,255,138,0.04)]"
                      onClick={() => onSelect(r)}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[var(--fg)]">
                          {r.projectSlug ||
                            r.config.baseUrl.replace(/^https?:\/\//, "")}
                        </p>
                        <p className="truncate text-xs text-[var(--fg-muted)]">
                          {(r.mode ?? "audit") === "video" ? "Video" : "Test"} ·{" "}
                          {r.storagePath || r.runId}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-xs font-medium ${
                          r.status === "failed"
                            ? "text-[var(--red)]"
                            : r.status === "cancelled"
                              ? "text-[var(--orange)]"
                              : r.status === "running" || r.status === "queued"
                                ? "text-[var(--green)]"
                                : "text-[var(--fg-muted)]"
                        }`}
                      >
                        {STATUS_TR[r.status] ?? r.status}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {pageCount > 1 ? (
                <div className="flex items-center justify-between gap-2 border-t border-[var(--line-soft)] px-3 py-2">
                  <button
                    type="button"
                    className="hud-btn px-2.5 py-1 text-xs"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Önceki
                  </button>
                  <span className="font-hud text-[11px] text-[var(--fg-muted)]">
                    {page} / {pageCount}
                  </span>
                  <button
                    type="button"
                    className="hud-btn px-2.5 py-1 text-xs"
                    disabled={page >= pageCount}
                    onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                  >
                    Sonraki
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </details>
    </div>
  );
}

function slugPath(path: string): string {
  return (
    path
      .replace(/^\//, "")
      .replace(/\/+/g, "-")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 64) || "home"
  );
}

function makeManualTest(path: string, label: string, index: number): CatalogTest {
  const p = path.startsWith("/") ? path : `/${path}`;
  const id = `manual-${slugPath(p)}-${Date.now().toString(36)}`;
  return {
    id,
    path: p,
    label: label.trim() || p,
    group: "Özel",
    description: `Manuel eklenen rota: ${p}`,
    categoryId: "custom",
    estimatedSec: 8,
    accent: ["#ff9a4d", "#3dff8a", "#7dd3fc", "#fbbf24"][index % 4]!,
    chip: "orange",
    source: "manual",
  };
}

function Panel({
  children,
  className = "",
  orange = false,
  title,
  right,
}: {
  children: React.ReactNode;
  className?: string;
  orange?: boolean;
  title?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className={`hud-panel relative min-w-0 ${orange ? "hud-panel-orange" : ""} ${className}`}>
      <div className="hud-corners">
        <span className="tl" />
        <span className="tr" />
        <span className="bl" />
        <span className="br" />
      </div>
      {(title || right) && (
        <div className="hud-panel-head flex min-w-0 items-center justify-between gap-3">
          {title ? (
            <p className={`hud-title min-w-0 ${orange ? "hud-title-orange" : ""}`}>{title}</p>
          ) : (
            <span />
          )}
          {right ? <div className="min-w-0 shrink-0">{right}</div> : null}
        </div>
      )}
      <div className="hud-panel-body">{children}</div>
    </div>
  );
}

export function AnalyzerApp() {
  const [mode, setMode] = useState<RunMode>("audit");
  const [authMode, setAuthMode] = useState<TargetAuthMode>("app");
  const [viewportMode, setViewportMode] = useState<ViewportMode>("desktop");
  const [fillForms, setFillForms] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  /** Canlı önizleme: tarayıcı penceresi açılmaz, panelde kareler gösterilir. */
  const [livePreview, setLivePreview] = useState(false);
  const [liveTick, setLiveTick] = useState(0);
  const [previewSize, setPreviewSize] = useState<"sm" | "md" | "lg">("md");
  const [sessionLog, setSessionLog] = useState<RunLogLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<RunRecord | null>(null);
  const [history, setHistory] = useState<RunListItem[]>([]);
  const [filter, setFilter] = useState<FilterSev>("all");
  const [group, setGroup] = useState("all");
  const [tests, setTests] = useState<CatalogTest[]>([]);
  const [categories, setCategories] = useState<CatalogCategory[]>(FALLBACK_CATEGORIES);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [catFilter, setCatFilter] = useState<string>("all");
  const [newPath, setNewPath] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [clock, setClock] = useState("--:--:--");
  const [reportOpen, setReportOpen] = useState(false);
  /** Analiz bittiğinde rapor butonu parıltısı — rapor açılınca söner */
  const [reportReadyPulse, setReportReadyPulse] = useState(false);
  const [matrixOpen, setMatrixOpen] = useState(false);
  /** setup = giriş ekranı · mission = süreç / telemetri ön plan */
  const [deckPhase, setDeckPhase] = useState<"setup" | "mission">("setup");
  const prevStatusRef = useRef<string | null>(null);
  const matrixCloseTimerRef = useRef<number | null>(null);

  const clearMatrixCloseTimer = useCallback(() => {
    if (matrixCloseTimerRef.current != null) {
      window.clearTimeout(matrixCloseTimerRef.current);
      matrixCloseTimerRef.current = null;
    }
  }, []);

  const flashMatrixOpen = useCallback(() => {
    /* Matris / geçmiş varsayılan kapalı kalır — kullanıcı isterse açar */
    clearMatrixCloseTimer();
  }, [clearMatrixCloseTimer]);

  const setMatrixOpenManual = useCallback(
    (open: boolean) => {
      clearMatrixCloseTimer();
      setMatrixOpen(open);
    },
    [clearMatrixCloseTimer],
  );

  const openReport = useCallback(() => {
    if (!active?.report && !active?.videoReport) return;
    setReportReadyPulse(false);
    setReportOpen(true);
  }, [active?.report, active?.videoReport]);

  const closeReport = useCallback(() => {
    setReportOpen(false);
  }, []);

  const scrollToReport = useCallback(() => {
    openReport();
  }, [openReport]);

  const pushSessionLog = useCallback((level: RunLogLine["level"], message: string) => {
    setSessionLog((prev) =>
      [
        ...prev,
        { at: new Date().toISOString(), level, message },
      ].slice(-200),
    );
  }, []);

  const refreshHistory = useCallback(async () => {
    const res = await fetch("/api/runs");
    if (!res.ok) return;
    const data = (await res.json()) as { runs: RunListItem[] };
    setHistory(data.runs);
  }, []);

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      const p = (n: number) => String(n).padStart(2, "0");
      setClock(`${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/catalog");
      if (res.ok) {
        const data = (await res.json()) as { categories: CatalogCategory[] };
        if (data.categories?.length) setCategories(data.categories);
      }
    })();
    // Ekran listesi artık kalıcı değil — her açılış temiz başlar, keşif yeniden yapılır
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    void refreshHistory();
  }, [refreshHistory]);

  useEffect(() => {
    if (!livePreview) return;
    // Açıldığında son kareyi hemen çek; koşu varken düzenli yenile
    setLiveTick((t) => t + 1);
    if (!busy && !discovering) return;
    const id = window.setInterval(() => setLiveTick((t) => t + 1), 550);
    return () => window.clearInterval(id);
  }, [livePreview, busy, discovering]);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    let intervalId: number | undefined;

    const stopPolling = () => {
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
      }
    };

    const tick = async () => {
      const res = await fetch(runApiBase(activeId));
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as RunRecord;
      setActive(data);
      if (
        data.status === "completed" ||
        data.status === "failed" ||
        data.status === "cancelled"
      ) {
        setBusy(false);
        setStopping(false);
        stopPolling();
        void refreshHistory();
      }
    };

    void tick();
    intervalId = window.setInterval(() => void tick(), 1400);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [activeId, refreshHistory]);

  useEffect(() => {
    if (!reportOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeReport();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [reportOpen, closeReport]);

  useEffect(() => {
    const status = active?.status ?? null;
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (!status || status === prev) return;
    if (status !== "completed" && status !== "failed" && status !== "cancelled") return;
    // Sadece canlı koşudan tamamlanmaya geçişte göster (geçmişten yüklerken değil)
    if (prev !== "running" && prev !== "queued") return;

    const isVideo = active?.mode === "video";
    if (status === "completed") {
      pushSessionLog(
        "ok",
        isVideo ? "Video hazır — skor / sonuç ekranda" : "Rapor hazır — sağlık skoru ekranda",
      );
      if (!isVideo && active?.report) {
        setReportReadyPulse(true);
      }
      if (isVideo && active?.videoReport) {
        setReportReadyPulse(true);
      }
    } else if (status === "cancelled") {
      pushSessionLog("warn", active?.error || "Koşu durduruldu");
    } else {
      pushSessionLog("fail", active?.error || "Koşu başarısız — detay terminalde");
    }
  }, [
    active?.status,
    active?.mode,
    active?.error,
    active?.report,
    active?.videoReport,
    pushSessionLog,
  ]);

  useEffect(() => {
    return () => clearMatrixCloseTimer();
  }, [clearMatrixCloseTimer]);

  const filteredTests = useMemo(() => {
    if (catFilter === "all") return tests;
    return tests.filter((t) => t.categoryId === catFilter);
  }, [tests, catFilter]);

  const selectedTests = useMemo(
    () => tests.filter((t) => selected.has(t.id)),
    [tests, selected],
  );
  const selectedCount = selectedTests.length;

  const progressPct =
    active && active.progress.total > 0
      ? Math.round((active.progress.current / active.progress.total) * 100)
      : 0;

  const terminalLines = useMemo(() => {
    const server = active?.log ?? [];
    if (sessionLog.length === 0) return server;
    if (server.length === 0) return sessionLog;
    return [...sessionLog, ...server].slice(-220);
  }, [sessionLog, active?.log]);

  /** Koşu sırasında kritik/öneri — progress alanı veya tam log birikimi */
  const liveFindingCounts = useMemo(() => {
    const fromProgress = active?.progress;
    const hasProgressCounts =
      typeof fromProgress?.criticalFindings === "number" ||
      typeof fromProgress?.adviceFindings === "number";

    // Tam log (terminal slice değil) — uzun koşularda erken sayfalar kaybolmasın
    const logSource =
      active?.log && active.log.length > 0 ? active.log : terminalLines;
    const fromLogs = tallyFindingsFromRunLogs(logSource);

    if (hasProgressCounts) {
      const critical = fromProgress?.criticalFindings ?? 0;
      const advice = fromProgress?.adviceFindings ?? 0;
      // Progress 0 iken logda birikim varsa (eski worker / gecikmeli yazım) logu kullan
      if (
        critical === 0 &&
        advice === 0 &&
        (fromLogs.critical > 0 || fromLogs.advice > 0)
      ) {
        return fromLogs;
      }
      return { critical, advice };
    }
    return fromLogs;
  }, [active?.progress, active?.log, terminalLines]);

  const showStage =
    busy || discovering || terminalLines.length > 0 || Boolean(active && (active.status === "running" || active.status === "queued"));

  const toggleTest = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(tests.map((t) => t.id)));
  const selectNone = () => setSelected(new Set());
  const selectCategory = (catId: string) => {
    setSelected(new Set(tests.filter((t) => t.categoryId === catId).map((t) => t.id)));
  };

  const addManualRoute = () => {
    const path = newPath.trim();
    if (!path) {
      setError("Path gerekli (ör. /dashboard)");
      return;
    }
    const item = makeManualTest(path, newLabel, tests.length);
    setTests((prev) => {
      if (prev.some((t) => t.path === item.path && t.source === "manual")) return prev;
      return [...prev, item];
    });
    setSelected((prev) => new Set(prev).add(item.id));
    setNewPath("");
    setNewLabel("");
    setError(null);
  };

  const removeTest = (id: string) => {
    setTests((prev) => prev.filter((t) => t.id !== id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const clearAllRoutes = () => {
    setTests([]);
    setSelected(new Set());
    setActiveId(null);
    setActive(null);
    setBusy(false);
    setDiscovering(false);
    setError(null);
    setSessionLog([]);
    setLiveTick(0);
    prevStatusRef.current = null;
    setFilter("all");
    setGroup("all");
    setCatFilter("all");
    setNewPath("");
    setNewLabel("");
  };

  const requireCredentials = () => {
    if (!baseUrl.trim()) {
      setError("Başlamak için Base URL gerekli");
      return false;
    }
    if (authMode === "app" && (!email.trim() || !password.trim())) {
      setError("Uygulama modunda e-posta ve şifre gerekli");
      return false;
    }
    return true;
  };

  /** Mevcut ekran listesi hangi hedef+kullanıcı için keşfedildi */
  const discoveredForRef = useRef<string | null>(null);
  const discoveryKey = () =>
    `${baseUrl.trim().replace(/\/$/, "")}::${authMode}::${
      authMode === "public" ? "public" : email.trim().toLowerCase()
    }`;

  const discoverRoutes = async (): Promise<CatalogTest[]> => {
    pushSessionLog("sys", "Keşif başlatıldı");
    pushSessionLog("info", `Hedef: ${baseUrl.trim()}`);
    pushSessionLog(
      "info",
      authMode === "public"
        ? "Açık site · link taraması…"
        : "Giriş ve link taraması…",
    );
    const res = await fetch("/api/discover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: baseUrl.trim(),
        email: email.trim(),
        password,
        authMode,
        headless: !livePreview,
      }),
    });
    const data = (await res.json()) as { tests?: CatalogTest[]; error?: string };
    if (!res.ok) throw new Error(data.error ?? "Keşif başarısız");
    const found = data.tests ?? [];
    if (found.length === 0) {
      throw new Error("Link bulunamadı. Manuel path ekleyebilirsiniz.");
    }
    setTests((prev) => {
      const manual = prev.filter((t) => t.source === "manual");
      const byPath = new Map<string, CatalogTest>();
      for (const t of found) byPath.set(t.path, t);
      for (const t of manual) byPath.set(t.path, t);
      return [...byPath.values()];
    });
    setSelected(new Set(found.map((t) => t.id)));
    setCatFilter("discovered");
    discoveredForRef.current = discoveryKey();
    pushSessionLog("ok", `${found.length} ekran bulundu`);
    return found;
  };

  const startRun = async (routes: CatalogTest[]) => {
    if (routes.length === 0) {
      throw new Error("Çalıştırılacak ekran yok");
    }
    setBusy(true);
    setStopping(false);
    setActive(null);
    setReportOpen(false);
    setReportReadyPulse(false);
    prevStatusRef.current = null;
    pushSessionLog(
      "sys",
      mode === "video"
        ? `Video başlatılıyor · ${routes.length} ekran`
        : `Test başlatılıyor · ${routes.length} ekran`,
    );
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        authMode,
        baseUrl: baseUrl.trim(),
        email: email.trim(),
        password,
        headless: !livePreview,
        routes: routes.map((t) => ({
          id: t.id,
          path: t.path,
          label: t.label,
          group: t.group,
        })),
        viewportMode,
        fillForms,
      }),
    });
    const data = (await res.json()) as { runId?: string; error?: string };
    if (!res.ok) throw new Error(data.error ?? "Başlatılamadı");
    setActiveId(data.runId!);
    setPassword("");
    if (fillForms) {
      pushSessionLog("warn", "Form doldurma açık — alanlara örnek veri yazılacak (gönderilmez)");
    }
    void refreshHistory();
  };

  /** Liste yoksa keşfeder, varsa seçili ekranlarla başlatır. */
  const startFlow = async () => {
    setError(null);
    if (!requireCredentials()) return;
    setSessionLog([]);
    setDeckPhase("mission");
    setLivePreview(true);

    try {
      let routes = selectedTests;
      // Hedef URL veya kullanıcı değiştiyse eski liste geçersiz:
      // temizle ve bu kimlikle yeniden keşfet (eski kullanıcının ekranları test edilmesin)
      const staleList =
        routes.length > 0 && discoveredForRef.current !== discoveryKey();
      if (staleList) {
        pushSessionLog(
          "warn",
          "Hedef / kullanıcı değişti — eski ekran listesi temizlendi, yeniden keşfediliyor",
        );
        setTests([]);
        setSelected(new Set());
        routes = [];
      }
      if (routes.length === 0) {
        setDiscovering(true);
        routes = await discoverRoutes();
        setDiscovering(false);
      }
      await startRun(routes);
    } catch (err) {
      setDiscovering(false);
      setBusy(false);
      const message = err instanceof Error ? err.message : String(err);
      pushSessionLog("fail", message);
      setError(message);
    }
  };

  const stopRun = async () => {
    if (!activeId || stopping) return;
    setStopping(true);
    pushSessionLog("warn", "Durduruluyor…");
    try {
      const res = await fetch(`${runApiBase(activeId)}/cancel`, {
        method: "POST",
      });
      const data = (await res.json()) as RunRecord & {
        error?: string;
        cancelRequested?: boolean;
      };
      if (!res.ok) throw new Error(data.error ?? "Durdurulamadı");
      setActive(data);
      if (data.status === "cancelled") {
        setBusy(false);
        setStopping(false);
        void refreshHistory();
      } else {
        pushSessionLog("info", "Durdurma isteği gönderildi · tamamlanması bekleniyor");
      }
    } catch (err) {
      setStopping(false);
      const message = err instanceof Error ? err.message : String(err);
      pushSessionLog("fail", message);
      setError(message);
    }
  };

  /** Canlı sahne: anlık masaüstü ↔ mobil (PWA viewport) */
  const switchLiveViewport = async (next: ViewportMode) => {
    // Video kaydı sırasında ortada değiştirmek zoom/kırpık karelere yol açıyordu
    const videoLocked =
      mode === "video" &&
      (busy ||
        discovering ||
        active?.status === "running" ||
        active?.status === "queued");
    if (videoLocked) {
      pushSessionLog(
        "warn",
        "Video kaydı sırasında görünüm kilitli — başlangıçtaki Masaüstü/Mobil geçerli",
      );
      return;
    }

    setViewportMode(next);
    const liveSession =
      discovering ||
      busy ||
      active?.status === "running" ||
      active?.status === "queued";
    if (!liveSession) return;

    const url =
      activeId && !discovering
        ? `${runApiBase(activeId)}/viewport`
        : "/api/live/viewport";
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ viewportMode: next }),
      });
      const data = (await res.json()) as { error?: string; ok?: boolean };
      if (!res.ok) {
        pushSessionLog("warn", data.error ?? "Viewport değiştirilemedi");
        return;
      }
      pushSessionLog(
        "info",
        next === "mobile"
          ? "Canlı görünüm → Mobil (PWA)"
          : "Canlı görünüm → Masaüstü",
      );
      setLiveTick((t) => t + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pushSessionLog("warn", message);
    }
  };

  const report = active?.report;
  const videoReport = active?.videoReport;
  const canOpenSavedReport =
    active?.status === "completed" &&
    Boolean(report || videoReport);
  const groups = useMemo(() => {
    if (!report) return [];
    return [...new Set(report.pages.map((p) => p.group))];
  }, [report]);

  const pages = useMemo(() => {
    if (!report) return [];
    return sortPagesByPriority(report.pages).filter((p) => {
      const okSev = filter === "all" || p.severity === filter;
      const okGroup = group === "all" || p.group === group;
      return okSev && okGroup;
    });
  }, [report, filter, group]);

  const statusLabel = discovering
    ? "Keşfediliyor"
    : stopping
      ? "Durduruluyor"
      : busy
        ? "Çalışıyor"
        : active?.status === "completed"
          ? "Hazır"
          : active?.status === "failed"
            ? "Hata"
            : active?.status === "cancelled"
              ? "Durduruldu"
              : "Beklemede";

  const headerBarActive =
    busy ||
    discovering ||
    stopping ||
    active?.status === "running" ||
    active?.status === "queued";
  const headerBarWidth = headerBarActive
    ? Math.max(progressPct, discovering ? 14 : 10)
    : active?.status === "completed"
      ? 100
      : 100;

  const inMission =
    deckPhase === "mission" ||
    busy ||
    discovering ||
    stopping ||
    active?.status === "running" ||
    active?.status === "queued";

  useEffect(() => {
    if (
      busy ||
      discovering ||
      active?.status === "running" ||
      active?.status === "queued"
    ) {
      setDeckPhase("mission");
    }
  }, [busy, discovering, active?.status]);

  useEffect(() => {
    if (inMission) setMatrixOpen(false);
  }, [inMission]);

  const setupBento = (
    <>
      <div className="hud-setup-tile hud-setup-tile-cred">
        <Panel
          title="Hedef bağlantı"
          className="relative overflow-hidden"
          right={<span className="hud-seg-label">1. adım</span>}
        >
          <div className="relative space-y-2.5 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="hud-seg-label">Hedef türü</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setAuthMode("app")}
                  aria-pressed={authMode === "app"}
                  className={`hud-chip ${authMode === "app" ? "active" : ""}`}
                >
                  Uygulama
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("public");
                    setPassword("");
                    setShowPassword(false);
                  }}
                  aria-pressed={authMode === "public"}
                  className={`hud-chip ${authMode === "public" ? "active" : ""}`}
                >
                  Açık site
                </button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--fg-muted)]">Base URL</span>
              <input
                className="hud-field"
                type="text"
                inputMode="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={
                  authMode === "public"
                    ? "ornek-site.com"
                    : "ornek-uygulama.com"
                }
                autoComplete="off"
                spellCheck={false}
              />
            </label>

            {/* Sabit yükseklik: mod değişince kart kaymasın */}
            <div className="hud-auth-slot">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--fg-muted)]">
                  E-posta
                  {authMode === "public" ? (
                    <span className="ml-1 font-normal opacity-70">(gerekli değil)</span>
                  ) : null}
                </span>
                <input
                  className="hud-field"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={
                    authMode === "public" ? "Açık site — boş bırakın" : "admin@ornek.com"
                  }
                  autoComplete="off"
                  maxLength={254}
                  spellCheck={false}
                  disabled={authMode === "public"}
                  aria-disabled={authMode === "public"}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--fg-muted)]">
                  Şifre
                  {authMode === "public" ? (
                    <span className="ml-1 font-normal opacity-70">(gerekli değil)</span>
                  ) : null}
                </span>
                <div className="relative">
                  <input
                    className="hud-field pr-11"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      authMode === "public" ? "Açık site — boş bırakın" : "••••••••"
                    }
                    autoComplete="off"
                    maxLength={1024}
                    spellCheck={false}
                    disabled={authMode === "public"}
                    aria-disabled={authMode === "public"}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[var(--fg-muted)] transition hover:bg-white/5 hover:text-[var(--green)] disabled:pointer-events-none disabled:opacity-40"
                    aria-label={showPassword ? "Şifreyi gizle" : "Şifreyi göster"}
                    title={showPassword ? "Şifreyi gizle" : "Şifreyi göster"}
                    disabled={authMode === "public"}
                  >
                    {showPassword ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M3 3l18 18" />
                        <path d="M10.6 10.6a2 2 0 002.8 2.8" />
                        <path d="M9.9 5.1A10.5 10.5 0 0112 5c5 0 9.3 3.1 11 7.5a11.8 11.8 0 01-4.2 5.1" />
                        <path d="M6.7 6.7A11.8 11.8 0 001 12.5C2.7 16.9 7 20 12 20c1.6 0 3.1-.3 4.5-.9" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M1 12.5C2.7 8.1 7 5 12 5s9.3 3.1 11 7.5c-1.7 4.4-6 7.5-11 7.5S2.7 16.9 1 12.5z" />
                        <circle cx="12" cy="12.5" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </label>
            </div>

            <p className="hud-secure-note">
              {authMode === "public" ? (
                <>
                  <span className="font-semibold text-[var(--green)]">Açık site:</span>{" "}
                  Giriş yapılmaz; herkese açık sayfalar taranır. HTTPS gerekir.
                </>
              ) : (
                <>
                  <span className="font-semibold text-[var(--green)]">Güvenli:</span>{" "}
                  Şifre sistemde kaydedilmez; HTTPS gerekir. Gerçek / kritik hesap
                  yerine test kullanıcısı veya denetim için açılmış hesap kullanın.
                </>
              )}
            </p>

            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                addManualRoute();
              }}
            >
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--fg-muted)]">
                  Manuel path
                </span>
                <input
                  className="hud-field"
                  placeholder="/dashboard"
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                  aria-label="Path"
                />
              </label>
              <div className="flex items-end gap-2">
                <label className="block min-w-0 flex-1 space-y-1">
                  <span className="text-xs font-medium text-[var(--fg-muted)]">
                    Etiket
                  </span>
                  <input
                    className="hud-field"
                    placeholder="Opsiyonel"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    aria-label="Etiket (opsiyonel)"
                  />
                </label>
                <button
                  type="submit"
                  className="hud-btn hud-btn-orange shrink-0 px-3 py-2 text-xs"
                >
                  Path ekle
                </button>
              </div>
            </form>
          </div>
        </Panel>
      </div>

      <div className="hud-setup-tile hud-setup-tile-mode">
        <Panel
          title="Çalışma modu"
          orange={mode === "video"}
          right={<span className="hud-seg-label">2. adım</span>}
        >
          <div className="space-y-2 p-2.5">
            <div className="hud-mode-pick">
              <button
                type="button"
                onClick={() => setMode("audit")}
                aria-pressed={mode === "audit"}
                className={`hud-mode ${mode === "audit" ? "hud-mode-active" : ""}`}
              >
                <span className="hud-mode-ico">◎</span>
                <span className="hud-mode-title">Uygulama testi</span>
                <span className="hud-mode-desc">Tarar · raporlar</span>
              </button>
              <button
                type="button"
                onClick={() => setMode("video")}
                aria-pressed={mode === "video"}
                className={`hud-mode hud-mode-orange ${mode === "video" ? "hud-mode-active" : ""}`}
              >
                <span className="hud-mode-ico">▶</span>
                <span className="hud-mode-title">Video üret</span>
                <span className="hud-mode-desc">Gezer · kaydeder</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="hud-seg-label">Görünüm</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void switchLiveViewport("desktop")}
                  className={`hud-chip ${viewportMode === "desktop" ? "active" : ""}`}
                >
                  Masaüstü
                </button>
                <button
                  type="button"
                  onClick={() => void switchLiveViewport("mobile")}
                  className={`hud-chip ${viewportMode === "mobile" ? "active" : ""}`}
                >
                  Mobil
                </button>
              </div>
            </div>

            <label
              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 transition ${
                fillForms
                  ? "border-[var(--red)]/55 bg-[var(--red)]/10"
                  : "border-[var(--red)]/25 bg-[var(--red)]/5"
              }`}
            >
              <input
                type="checkbox"
                checked={fillForms}
                onChange={(e) => setFillForms(e.target.checked)}
                disabled={busy || discovering}
                className="h-3.5 w-3.5 shrink-0 accent-[var(--red)]"
              />
              <span className="min-w-0 text-xs font-semibold text-[var(--red)]">
                Formları doldur
                <span className="ml-1 font-normal text-[var(--fg-muted)]">
                  · örnek veri (göndermez)
                </span>
              </span>
            </label>
          </div>
        </Panel>
      </div>

      <div className="hud-setup-tile hud-setup-tile-start">
        <Panel title="Başlat" right={<span className="hud-seg-label">3. adım</span>}>
          <div className="space-y-2 p-2.5">
            <button
              type="button"
              disabled={busy || discovering}
              onClick={() => void startFlow()}
              className={`hud-btn w-full py-2.5 text-sm ${
                mode === "video" ? "hud-btn-orange-fill" : "hud-btn-fill"
              }`}
            >
              {discovering
                ? "Ekranlar bulunuyor…"
                : busy
                  ? "Çalışıyor…"
                  : mode === "video"
                    ? selectedCount > 0
                      ? `Videoyu başlat (${selectedCount})`
                      : "Keşfet ve video üret"
                    : selectedCount > 0
                      ? `Testi başlat (${selectedCount})`
                      : "Keşfet ve testi başlat"}
            </button>
            {(busy ||
              active?.status === "running" ||
              active?.status === "queued") && (
              <button
                type="button"
                disabled={stopping || !activeId}
                onClick={() => void stopRun()}
                className="hud-btn hud-btn-orange w-full py-2 text-xs font-semibold"
              >
                {stopping ? "Durduruluyor…" : "Durdur · yarıda bırak"}
              </button>
            )}
            <div className="flex gap-2">
              {canOpenSavedReport ? (
                <button
                  type="button"
                  disabled={busy || discovering}
                  onClick={openReport}
                  className={`hud-btn hud-btn-fill flex-1 text-xs${
                    reportReadyPulse ? " hud-btn-report-pulse" : ""
                  }`}
                >
                  {videoReport && !report ? "Videoyu aç" : "Raporu aç"}
                </button>
              ) : null}
              <button
                type="button"
                disabled={tests.length === 0 || busy || discovering}
                onClick={clearAllRoutes}
                className={`hud-btn text-xs${
                  canOpenSavedReport ? " flex-1" : " w-full"
                }`}
              >
                Listeyi temizle
              </button>
            </div>
          </div>
        </Panel>
      </div>

      {error && (
        <div className="hud-setup-tile hud-setup-tile-error">
          <Panel title="Uyarı" orange>
            <p className="p-4 text-sm leading-relaxed text-[var(--orange)]">{error}</p>
          </Panel>
        </div>
      )}
    </>
  );

  return (
    <div className={`hud-app-shell ${inMission ? "is-mission" : "is-setup"}`}>
      <div className="hud-grid" />

      <div className="hud-app-frame">
        <div
          className={`hud-chrome-row ${inMission ? "is-mission" : "is-setup"}`}
        >
          <motion.div
            layout
            className="hud-chrome-header"
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="hud-panel hud-header-strip">
              <div className="hud-corners">
                <span className="tl" />
                <span className="tr" />
                <span className="bl" />
                <span className="br" />
              </div>
              <div className="relative z-10">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="hud-header-brand">
                      <img
                        src="/bdigi-logo.png"
                        alt=""
                        width={28}
                        height={28}
                        className="hud-header-logo"
                        decoding="async"
                      />
                      <span className="hud-blink">●</span>
                      <span>Bdigi Uygulama Denetçisi</span>
                      <a
                        href="https://bdigital.ist"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hud-powered-by"
                      >
                        by bdigital.ist
                      </a>
                    </p>
                    <p className="hud-header-meta truncate">
                      {baseUrl
                        ? baseUrl.replace(/^https?:\/\//, "").slice(0, 48)
                        : "Hedef URL girilmedi"}{" "}
                      · {authMode === "public" ? "Açık site" : "Uygulama"} ·{" "}
                      {mode === "video" ? "Video" : "Test"} · {statusLabel}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="hud-clock">{clock}</span>
                    {headerBarActive && active && active.progress.total > 0 ? (
                      <span className="hud-clock-pct">%{progressPct}</span>
                    ) : null}
                  </div>
                </div>

                <div
                  className={`hud-bar hud-bar-header ${headerBarActive ? "" : "is-idle"}`}
                  role="progressbar"
                  aria-valuenow={headerBarWidth}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Koşu ilerlemesi"
                  hidden={!headerBarActive}
                >
                  <motion.span
                    initial={false}
                    animate={{ width: `${headerBarWidth}%` }}
                    transition={{ duration: 0.4, ease: "easeOut" }}
                  />
                </div>

                {headerBarActive && active?.progress.currentLabel ? (
                  <p className="hud-header-progress-label truncate">
                    <strong>
                      {active.progress.current}/{active.progress.total || "—"}
                    </strong>{" "}
                    · {active.progress.currentLabel}
                  </p>
                ) : null}
              </div>
            </div>
          </motion.div>

          <motion.div
            layout
            className="hud-chrome-standards"
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          >
            <MethodologyStandardsFold compact={inMission} />
          </motion.div>
        </div>

        <div className="hud-app-main">
        {/* Mission bay — canlı süreç (sistem özeti + ilerleme + sahne) */}
        <AnimatePresence>
          {inMission && (
            <motion.section
              key="mission-bay"
              layout
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.35, ease: "easeOut" }}
              className="hud-mission-bay"
            >
              <div className="hud-mission-bay-head">
                <p className="hud-mission-bay-title">Mission control · canlı süreç</p>
                <button
                  type="button"
                  className="hud-btn px-3 py-1.5 text-xs"
                  disabled={busy || discovering || stopping}
                  onClick={() => setDeckPhase("setup")}
                >
                  Kuruluma dön
                </button>
              </div>

              <div className="hud-mission-grid hud-mission-grid-scroll">
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.05, duration: 0.3 }}
                  className="hud-mission-card min-w-0 min-h-0"
                >
                  <Panel
                    title={
                      active?.status === "completed" && active?.report
                        ? "Denetim sonucu"
                        : active?.status === "completed" && active?.videoReport
                          ? "Video sonucu"
                          : "Sistem özeti"
                    }
                  >
                    {(() => {
                      const lastReport = active?.report;
                      const lastSummary = lastReport ? enrichSummary(lastReport) : null;
                      const lastVideo = active?.videoReport;
                      const isLive =
                        active?.status === "running" ||
                        active?.status === "queued" ||
                        discovering;
                      const auditResultMode =
                        !isLive && Boolean(lastSummary) && active?.status === "completed";
                      const videoResultMode =
                        !isLive &&
                        !lastSummary &&
                        Boolean(lastVideo) &&
                        active?.status === "completed";

                      if (auditResultMode && lastSummary) {
                        return (
                          <AnimatePresence mode="wait">
                            <SystemResultView
                              key={active?.runId ?? "result"}
                              summary={lastSummary}
                              onViewReport={scrollToReport}
                              pulseReport={reportReadyPulse}
                            />
                          </AnimatePresence>
                        );
                      }

                      if (videoResultMode && lastVideo) {
                        return (
                          <AnimatePresence mode="wait">
                            <VideoResultView
                              key={`${active?.runId ?? "video"}-result`}
                              report={lastVideo}
                              onViewVideo={scrollToReport}
                              pulseOpen={reportReadyPulse}
                            />
                          </AnimatePresence>
                        );
                      }

                      const groupCounts = selectedTests.reduce<Record<string, number>>(
                        (acc, t) => {
                          const g = t.group || "Genel";
                          acc[g] = (acc[g] ?? 0) + 1;
                          return acc;
                        },
                        {}
                      );
                      const groupEntries = Object.entries(groupCounts).sort(
                        (a, b) => b[1] - a[1]
                      );

                      return (
                        <AnimatePresence mode="wait">
                          <motion.div
                            key="setup"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="space-y-2.5 p-2.5"
                          >
                            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
                              <div className="min-w-0">
                                {isLive ||
                                liveFindingCounts.critical > 0 ||
                                liveFindingCounts.advice > 0 ||
                                typeof active?.progress.criticalFindings ===
                                  "number" ? (
                                  <>
                                    <p className="text-[11px] text-[var(--fg-muted)]">
                                      Kritik bulgu
                                    </p>
                                    <p className="hud-big hud-big-sm hud-big-fail mt-0.5">
                                      {String(liveFindingCounts.critical).padStart(
                                        2,
                                        "0"
                                      )}
                                    </p>
                                    <p className="mt-1 text-[11px] font-medium text-[var(--orange)]">
                                      Öneri{" "}
                                      <span className="font-hud">
                                        {String(liveFindingCounts.advice).padStart(
                                          2,
                                          "0"
                                        )}
                                      </span>
                                      <span className="ml-1.5 font-normal text-[var(--fg-muted)]">
                                        · {selectedCount} ekran
                                      </span>
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <p className="text-[11px] text-[var(--fg-muted)]">
                                      Seçili ekran
                                    </p>
                                    <p className="hud-big hud-big-sm mt-0.5">
                                      {String(selectedCount).padStart(2, "0")}
                                    </p>
                                    <p className="mt-1 break-words text-[11px] text-[var(--fg-muted)]">
                                      Toplam {tests.length} · Önizleme{" "}
                                      {livePreview ? "açık" : "kapalı"}
                                    </p>
                                  </>
                                )}
                              </div>
                              <div className="flex shrink-0 flex-col justify-between border-l border-[var(--line-soft)] pl-3">
                                <button
                                  type="button"
                                  className={`hud-btn text-xs ${livePreview ? "hud-btn-fill" : ""}`}
                                  onClick={() => setLivePreview((v) => !v)}
                                >
                                  {livePreview ? "Önizleme açık" : "Canlı önizleme"}
                                </button>
                                <p className="text-xs text-[var(--fg-muted)]">
                                  {livePreview ? "Panelde göster" : "Sadece arka plan"}
                                </p>
                              </div>
                            </div>

                            {selectedCount > 0 ? (
                              <div className="rounded-xl border border-[var(--line-soft)] bg-black/20 px-3 py-2.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
                                  Seçim dağılımı
                                </p>
                                <ul className="mt-1.5 space-y-1">
                                  {groupEntries.map(([group, count]) => (
                                    <li
                                      key={group}
                                      className="flex items-center justify-between gap-2 text-xs"
                                    >
                                      <span className="min-w-0 truncate text-[var(--fg)]">
                                        {group}
                                      </span>
                                      <span className="font-hud text-[var(--green)]">
                                        {String(count).padStart(2, "0")}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                                <div className="mt-2 border-t border-[var(--line-soft)] pt-2">
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="text-[11px] text-[var(--fg-muted)]">
                                      İlerleme
                                    </span>
                                    <span className="font-hud text-[11px] text-[var(--green)]">
                                      %
                                      {headerBarActive || active?.status === "completed"
                                        ? headerBarWidth
                                        : 0}
                                    </span>
                                  </div>
                                  <div
                                    className={`hud-bar hud-bar-header ${headerBarActive ? "" : "is-idle"}`}
                                    style={{ height: 6, marginTop: 0 }}
                                    role="progressbar"
                                    aria-valuenow={
                                      headerBarActive || active?.status === "completed"
                                        ? headerBarWidth
                                        : 0
                                    }
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-label="Seçim ilerlemesi"
                                  >
                                    <motion.span
                                      initial={false}
                                      animate={{
                                        width: `${
                                          headerBarActive || active?.status === "completed"
                                            ? headerBarWidth
                                            : 0
                                        }%`,
                                      }}
                                      transition={{ duration: 0.4, ease: "easeOut" }}
                                    />
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="rounded-xl border border-dashed border-[var(--line-soft)] px-3 py-2.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
                                  Seçim dağılımı
                                </p>
                                <p className="mt-1 text-xs leading-snug text-[var(--fg-muted)]">
                                  Henüz ekran seçilmedi. Keşfet veya listeden seçim yapın.
                                </p>
                              </div>
                            )}

                            {isLive ? (
                              <div className="rounded-xl border border-[var(--line-soft)] bg-black/20 px-3 py-2.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--green)]">
                                  Aktif koşu
                                </p>
                                <p className="mt-1 text-sm text-[var(--fg)]">
                                  {discovering
                                    ? "Ekranlar keşfediliyor…"
                                    : active?.progress.currentLabel ||
                                      STATUS_TR[active?.status ?? ""] ||
                                      "Çalışıyor"}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                                  {active?.progress.total
                                    ? `${active.progress.current}/${active.progress.total} · %${progressPct}`
                                    : "İlerleme bekleniyor"}
                                </p>
                              </div>
                            ) : lastVideo && active?.status === "completed" ? (
                              <div className="rounded-xl border border-[var(--line-soft)] bg-black/20 px-3 py-2.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--orange)]">
                                  Son video
                                </p>
                                <p className="mt-1 text-sm text-[var(--fg)]">
                                  {lastVideo.routeCount} ekran ·{" "}
                                  {lastVideo.viewportMode === "mobile" ? "Mobil" : "Masaüstü"}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                                  {Math.round(lastVideo.durationMs / 1000)}s kayıt
                                </p>
                              </div>
                            ) : (
                              <div className="rounded-xl border border-dashed border-[var(--line-soft)] px-3 py-2.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
                                  Son koşu
                                </p>
                                <p className="mt-1 text-xs leading-snug text-[var(--fg-muted)]">
                                  Henüz rapor yok. Bir koşu bitince skor göstergesi burada açılır.
                                </p>
                              </div>
                            )}
                          </motion.div>
                        </AnimatePresence>
                      );
                    })()}
                  </Panel>
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.12, duration: 0.3 }}
                  className="hud-mission-card min-w-0 min-h-0"
                >
                  <Panel title="İlerleme" orange>
                    <div className="hud-progress-panel space-y-2 p-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div
                            className={`hud-bar hud-bar-header hud-bar-orange hud-bar-slim ${headerBarActive ? "" : "is-idle"}`}
                            role="progressbar"
                            aria-valuenow={headerBarWidth}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label="Rota ilerlemesi"
                          >
                            <motion.span
                              initial={false}
                              animate={{ width: `${headerBarWidth}%` }}
                              transition={{ duration: 0.4, ease: "easeOut" }}
                            />
                          </div>
                          <p className="mt-1 truncate text-[10px] text-[var(--fg-muted)]">
                            {headerBarActive && active?.progress.total
                              ? `${active.progress.current}/${active.progress.total} · ${active.progress.currentLabel || statusLabel}`
                              : active?.status === "completed"
                                ? "Koşu tamamlandı"
                                : selectedCount > 0
                                  ? `${selectedCount} rota seçili · henüz başlamadı`
                                  : "Rota seçilince ilerleme burada görünür"}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="hud-big hud-big-orange hud-big-sm leading-none">
                            %
                            {headerBarActive || active?.status === "completed"
                              ? headerBarWidth
                              : 0}
                          </p>
                        </div>
                      </div>

                      <div className="hud-route-track rounded-lg border border-[rgba(255,154,77,0.24)] bg-black/20 p-2 text-left">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--orange)]">
                            Rota süreci
                          </p>
                          <span className="font-hud text-[10px] text-[var(--fg-muted)]">
                            {active?.progress.total
                              ? `${active.progress.current}/${active.progress.total}`
                              : `${selectedCount} rota`}
                          </span>
                        </div>

                        {selectedTests.length === 0 ? (
                          <p className="rounded-md border border-dashed border-[rgba(255,154,77,0.2)] px-2 py-3 text-center text-[11px] text-[var(--fg-muted)]">
                            Rota seçilince takip listesi burada görünür.
                          </p>
                        ) : (
                          <div className="hud-route-track-list space-y-1 overflow-y-auto pr-0.5">
                            {selectedTests.map((route, index) => {
                              const current = active?.progress.current ?? 0;
                              const total = active?.progress.total ?? 0;
                              const running =
                                busy ||
                                discovering ||
                                active?.status === "running" ||
                                active?.status === "queued";
                              const done =
                                active?.status === "completed" ||
                                (total > 0 && current > index + 1);
                              const currentRoute =
                                running && total > 0 && current === index + 1;
                              const tone = done
                                ? "border-[var(--green)]/35 bg-[var(--green)]/8 text-[var(--green)]"
                                : currentRoute
                                  ? "border-[var(--orange)]/45 bg-[var(--orange)]/10 text-[var(--orange)]"
                                  : "border-[var(--line-soft)] bg-white/[0.02] text-[var(--fg-muted)]";

                              return (
                                <div
                                  key={route.id}
                                  className={`grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-1.5 rounded-md border px-1.5 py-1 ${tone}`}
                                >
                                  <span className="font-hud text-[9px]">
                                    {String(index + 1).padStart(2, "0")}
                                  </span>
                                  <span className="min-w-0 truncate text-[11px] font-medium">
                                    {route.label || route.path}
                                  </span>
                                  <span className="text-[9px]">
                                    {done
                                      ? "Tamam"
                                      : currentRoute
                                        ? "İşleniyor"
                                        : "Bekliyor"}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </Panel>
                </motion.div>

                {showStage && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.2, duration: 0.3 }}
                    className="hud-mission-stage min-w-0 min-h-0"
                  >
                    <LiveStage
                      livePreview={livePreview}
                      liveTick={liveTick}
                      previewSize={previewSize}
                      setPreviewSize={setPreviewSize}
                      viewportMode={viewportMode}
                      onViewportModeChange={(m) => void switchLiveViewport(m)}
                      previewSrc={
                        activeId && !discovering
                          ? `${runApiBase(activeId)}/live`
                          : `/api/live`
                      }
                      mode={mode}
                      discovering={discovering}
                      busy={busy}
                      stopping={stopping}
                      active={active}
                      progressPct={progressPct}
                      lines={terminalLines}
                      onStop={() => void stopRun()}
                    />
                  </motion.div>
                )}
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Setup bay — mod / hedef / başlat */}
        <section
          className={`hud-setup-bay ${inMission ? "is-docked" : "is-primary"}`}
        >
          {inMission ? (
            <details className="hud-setup-dock">
              <summary>Kurulum · hedef / mod / başlat</summary>
              <div className="hud-setup-bento">{setupBento}</div>
            </details>
          ) : (
            <div className="hud-setup-bento">{setupBento}</div>
          )}
        </section>

        {/* Aux — test matrisi + geçmiş */}
        <div className="hud-app-aux min-w-0">
          <div className="hud-panel hud-history-panel hud-aux-panel hud-matrix-panel">
            <div className="hud-corners">
              <span className="tl" />
              <span className="tr" />
              <span className="bl" />
              <span className="br" />
            </div>
            <details className="hud-history-fold" open={matrixOpen}>
              <summary
                onClick={(e) => {
                  e.preventDefault();
                  setMatrixOpenManual(!matrixOpen);
                }}
              >
                <span>
                  {mode === "audit" ? "Test matrisi" : "Kayıt ekranları"}
                </span>
                <span className="hud-history-fold-meta flex items-center gap-2">
                  <span className="font-hud">
                    {selectedCount}/{tests.length}
                  </span>
                  seçili
                  {matrixOpen ? (
                    <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="hud-chip"
                        onClick={selectAll}
                      >
                        Tümü
                      </button>
                      <button
                        type="button"
                        className="hud-chip"
                        onClick={selectNone}
                      >
                        Hiçbiri
                      </button>
                    </span>
                  ) : null}
                </span>
              </summary>
              <div className="hud-history-fold-body hud-aux-scroll p-3">
                {tests.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--line-soft)] px-3 py-6 text-center">
                    <p className="text-sm font-semibold text-[var(--green)]">
                      Henüz ekran yok
                    </p>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--fg-muted)]">
                      Başlat ile keşfedin veya{" "}
                      <strong className="text-[var(--green)]">Sadece listele</strong>{" "}
                      kullanın.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="mb-2 hud-chip-row">
                      <button
                        type="button"
                        className={`hud-chip ${catFilter === "all" ? "active" : ""}`}
                        onClick={() => setCatFilter("all")}
                      >
                        Hepsi
                      </button>
                      {categories.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`hud-chip ${catFilter === c.id ? "active" : ""}`}
                          onClick={() => setCatFilter(c.id)}
                          onDoubleClick={() => selectCategory(c.id)}
                          title="Çift tık: yalnızca bu kategori"
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                    <div className="hud-matrix-list grid gap-1.5 sm:grid-cols-2">
                      {filteredTests.map((t) => {
                        const on = selected.has(t.id);
                        return (
                          <div
                            key={t.id}
                            className={`relative rounded-lg border bg-black/25 ${
                              on
                                ? "border-[var(--green)]/45 shadow-[0_0_18px_-10px_rgba(61,255,138,0.5)]"
                                : "border-[var(--line-soft)] opacity-75"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleTest(t.id)}
                              className="w-full p-2 text-left"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold text-[var(--fg)]">
                                    {t.label}
                                  </p>
                                  <p className="hud-meta mt-0.5 truncate">
                                    {t.path} · ~{t.estimatedSec}s
                                  </p>
                                </div>
                                <span className="text-sm font-semibold text-[var(--green)]">
                                  {on ? "✓" : ""}
                                </span>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => removeTest(t.id)}
                              className="absolute right-1.5 top-1 px-1 text-sm text-[var(--fg-muted)] hover:text-[var(--orange)]"
                              aria-label="Kaldır"
                            >
                              ×
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </details>
          </div>

          <HistoryRunsFold
            history={history}
            onSelect={(r) => {
              setActive(null);
              setActiveId(r.runId);
              setBusy(r.status === "running" || r.status === "queued");
              setMode(r.mode === "video" ? "video" : "audit");
              setReportOpen(false);
              const ready =
                r.status === "completed" &&
                (Boolean(r.summary) || Boolean(r.videoReport));
              setReportReadyPulse(ready);
              if (ready || r.status === "running" || r.status === "queued") {
                setDeckPhase("mission");
              }
            }}
          />
        </div>

        <AnimatePresence>
          {reportOpen && report && (
            <ReportSpaceModal onClose={closeReport}>
              <ReportDeck
                report={report}
                filter={filter}
                setFilter={setFilter}
                group={group}
                setGroup={setGroup}
                groups={groups}
                pages={pages}
                onClose={closeReport}
                embedded
              />
            </ReportSpaceModal>
          )}
          {reportOpen && !report && videoReport && (
            <ReportSpaceModal onClose={closeReport}>
              <div className="p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-[var(--green)]">
                    Video sonucu
                  </p>
                  <button
                    type="button"
                    className="hud-btn hud-report-close px-2.5 py-1.5 text-xs"
                    onClick={closeReport}
                  >
                    ← Skora dön
                  </button>
                </div>
                <VideoDeck report={videoReport} />
              </div>
            </ReportSpaceModal>
          )}
        </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function formatLogTime(iso: string) {
  try {
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  } catch {
    return "--:--:--";
  }
}

/** Çift tampon: yeni kare decode edilmeden eski kareyi düşürmez — göz kırpmaz. */
function LiveFrame({
  sources,
  tick,
  running,
}: {
  sources: string[];
  tick: number;
  running: boolean;
}) {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const frameUrlRef = useRef<string | null>(null);
  const genRef = useRef(0);
  const sourcesKey = sources.join("|");

  useEffect(() => {
    const gen = ++genRef.current;
    let cancelled = false;

    const decodeBlob = (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const im = new window.Image();
        im.onload = () => resolve(url);
        im.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error("decode"));
        };
        im.src = url;
      });

    const tryOne = async (base: string): Promise<Blob | null> => {
      const res = await fetch(`${base}?t=${tick}`, { cache: "no-store" });
      if (!res.ok || res.status === 204) return null;
      const blob = await res.blob();
      if (!blob.size || blob.size < 32) return null;
      const type = blob.type || res.headers.get("content-type") || "";
      if (type && !type.includes("image") && !type.includes("octet-stream")) {
        return null;
      }
      return blob;
    };

    void (async () => {
      try {
        let blob: Blob | null = null;
        for (const base of sources) {
          if (!base) continue;
          blob = await tryOne(base);
          if (blob) break;
        }
        if (cancelled || gen !== genRef.current) return;
        if (!blob) {
          if (!frameUrlRef.current) setEmpty(true);
          return;
        }
        const nextUrl = await decodeBlob(blob);
        if (cancelled || gen !== genRef.current) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        const prev = frameUrlRef.current;
        frameUrlRef.current = nextUrl;
        setFrameUrl(nextUrl);
        setEmpty(false);
        if (prev) {
          window.setTimeout(() => URL.revokeObjectURL(prev), 800);
        }
      } catch {
        if (!cancelled && !frameUrlRef.current) setEmpty(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sourcesKey, tick, sources]);

  useEffect(() => {
    return () => {
      if (frameUrlRef.current) {
        URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = null;
      }
    };
  }, []);

  if (!frameUrl) {
    return (
      <div className="hud-live-empty">
        {running || !empty
          ? "Kare bekleniyor…"
          : "Önizleme karesi yok — denetim/keşif çalışırken üretilir."}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={frameUrl}
      alt="Canlı önizleme"
      decoding="sync"
      className="hud-live-img"
    />
  );
}

function LiveStage({
  livePreview,
  liveTick,
  previewSize,
  setPreviewSize,
  viewportMode,
  onViewportModeChange,
  previewSrc,
  mode,
  discovering,
  busy,
  stopping,
  active,
  progressPct,
  lines,
  onStop,
}: {
  livePreview: boolean;
  liveTick: number;
  previewSize: "sm" | "md" | "lg";
  setPreviewSize: (s: "sm" | "md" | "lg") => void;
  viewportMode: ViewportMode;
  onViewportModeChange: (mode: ViewportMode) => void;
  previewSrc: string;
  mode: RunMode;
  discovering: boolean;
  busy: boolean;
  stopping: boolean;
  active: RunRecord | null;
  progressPct: number;
  lines: RunLogLine[];
  onStop: () => void;
}) {
  const termRef = useRef<HTMLDivElement>(null);
  const running = busy || discovering || active?.status === "running" || active?.status === "queued";
  const canStop =
    !discovering &&
    (busy || active?.status === "running" || active?.status === "queued");
  const previewSources = useMemo(() => {
    const primary = (previewSrc.split("?")[0] ?? previewSrc).replace(/\/$/, "");
    const sources = [primary];
    if (primary !== "/api/live") sources.push("/api/live");
    return sources;
  }, [previewSrc]);

  useEffect(() => {
    const el = termRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  return (
    <Panel
      title="Canlı sahne"
      orange={mode === "video"}
      right={
        <div className="flex items-center gap-1.5">
          {running && (
            <span className="hud-seg-label">
              <span className="hud-blink">●</span> canlı
            </span>
          )}
          {active?.runId && <span className="hud-meta">{active.runId}</span>}
        </div>
      }
    >
      <div className="hud-live-stage-body p-2.5">
        {(busy || active) && (
          <div className="hud-live-progress-block">
            <div className="hud-live-status-row">
              <p className="hud-live-status-label truncate">
                {active?.status === "failed"
                  ? active.error
                  : active?.status === "cancelled"
                    ? active.error || "Durduruldu"
                    : discovering
                    ? "Ekranlar keşfediliyor…"
                    : active?.progress.currentLabel ??
                      STATUS_TR[active?.status ?? ""] ??
                      "Hazırlanıyor"}
              </p>
              <span className="hud-live-status-state">
                {discovering
                  ? "Keşif"
                  : STATUS_TR[active?.status ?? ""] ?? (busy ? "Çalışıyor" : "—")}
              </span>
              {canStop && (
                <button
                  type="button"
                  disabled={stopping}
                  onClick={onStop}
                  className="hud-btn hud-btn-orange hud-live-stop-btn"
                >
                  {stopping ? "…" : "Durdur"}
                </button>
              )}
              {active ? (
                <span className="hud-live-status-meta">
                  {active.progress.current}/{active.progress.total || "—"} · %{progressPct}
                </span>
              ) : null}
            </div>
            <div className="hud-bar hud-bar-slim">
              <motion.span
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(progressPct, running ? 8 : 0)}%` }}
                transition={{ duration: 0.35 }}
              />
            </div>
          </div>
        )}

        <div
          className={`hud-live-split ${livePreview ? "has-preview" : "term-only"}`}
        >
          {livePreview && (
            <div className="hud-live-preview-block">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--fg-muted)]">Önizleme</p>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="hud-chip-row" role="group" aria-label="Görünüm">
                    <button
                      type="button"
                      title="Masaüstü"
                      aria-label="Masaüstü görünümü"
                      aria-pressed={viewportMode === "desktop"}
                      className={`hud-chip hud-chip-icon ${viewportMode === "desktop" ? "active" : ""}`}
                      onClick={() => onViewportModeChange("desktop")}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <rect x="2.5" y="4" width="19" height="13" rx="1.5" />
                        <path d="M8 20h8M12 17v3" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      title="Mobil"
                      aria-label="Mobil görünümü"
                      aria-pressed={viewportMode === "mobile"}
                      className={`hud-chip hud-chip-icon ${viewportMode === "mobile" ? "active" : ""}`}
                      onClick={() => onViewportModeChange("mobile")}
                    >
                      <svg width="14" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <rect x="7" y="2.5" width="10" height="19" rx="2" />
                        <path d="M11 18h2" />
                      </svg>
                    </button>
                  </div>
                  <div className="hud-chip-row" role="group" aria-label="Boyut">
                    {(
                      [
                        ["sm", "Küçük"],
                        ["md", "Orta"],
                        ["lg", "Büyük"],
                      ] as const
                    ).map(([size, label]) => (
                      <button
                        key={size}
                        type="button"
                        className={`hud-chip ${previewSize === size ? "active" : ""}`}
                        onClick={() => setPreviewSize(size)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div
                className={`hud-stage-preview size-${previewSize} frame-${viewportMode}`}
              >
                {viewportMode === "mobile" ? (
                  <div className="hud-phone-screen">
                    <LiveFrame sources={previewSources} tick={liveTick} running={running} />
                  </div>
                ) : (
                  <LiveFrame sources={previewSources} tick={liveTick} running={running} />
                )}
              </div>
            </div>
          )}

          <div className="hud-live-term-block">
            <p className="mb-1.5 text-xs font-medium text-[var(--fg-muted)]">
              Terminal akışı
            </p>
            <div ref={termRef} className="hud-term">
              {lines.length === 0 ? (
                <p className="text-[var(--fg-muted)]">Bekleniyor…</p>
              ) : (
                lines.map((line, i) => (
                  <div
                    key={`${line.at}-${i}`}
                    className={`hud-term-line ${line.level}${
                      running && i === lines.length - 1 ? " hud-term-cursor" : ""
                    }`}
                  >
                    <span className="hud-term-time">{formatLogTime(line.at)}</span>
                    <span>{line.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function SeverityBadge({
  severity,
  variant = "item",
}: {
  severity: Severity;
  variant?: "item" | "page";
}) {
  const tone =
    severity === "fail"
      ? "border-[var(--red)]/40 bg-[var(--red)]/15 text-[var(--red)]"
      : severity === "warn"
        ? "border-[var(--orange)]/40 bg-[var(--orange)]/15 text-[var(--orange)]"
        : "border-[var(--green)]/40 bg-[var(--green)]/15 text-[var(--green)]";
  const label =
    variant === "page" ? pageBadgeLabel(severity) : displaySeverityLabel(severity);
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 font-hud text-[10px] font-bold tracking-wide ${tone}`}
    >
      {variant === "item" ? label.toUpperCase() : label}
    </span>
  );
}

function healthScoreTone(score: number): string {
  if (score >= 90) return "text-[var(--green)]";
  if (score >= 70) return "text-[#5eead4]";
  if (score >= 40) return "text-[var(--orange)]";
  return "text-[var(--red)]";
}

function healthScoreColor(score: number): string {
  if (score >= 90) return "var(--green)";
  if (score >= 70) return "#5eead4";
  if (score >= 40) return "var(--orange)";
  return "var(--red)";
}

function useCountUp(target: number, durationMs = 1100): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(Math.round(from + (target - from) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return value;
}

function HealthScoreGauge({
  score,
  label,
  size = "md",
}: {
  score: number;
  label: string;
  size?: "sm" | "md";
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const display = useCountUp(clamped);
  const dim = size === "sm" ? 118 : 148;
  const r = size === "sm" ? 44 : 52;
  const stroke = size === "sm" ? 8 : 11;
  const c = 2 * Math.PI * r;
  const color = healthScoreColor(clamped);
  /** Halka kalınlığı + nefes payı — yazılar ring içindeki boşluğa sığsın */
  const contentInset = stroke * 0.5 + (size === "sm" ? 10 : 14);

  return (
    <div className="hud-score-gauge mx-auto flex w-full flex-col items-center">
      <div className="relative shrink-0" style={{ width: dim, height: dim }}>
        <svg
          width={dim}
          height={dim}
          viewBox={`0 0 ${dim} ${dim}`}
          className="absolute inset-0 -rotate-90"
          aria-hidden
        >
          <circle
            cx={dim / 2}
            cy={dim / 2}
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.07)"
            strokeWidth={stroke}
          />
          <motion.circle
            cx={dim / 2}
            cy={dim / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={{ strokeDashoffset: c }}
            animate={{ strokeDashoffset: c - (clamped / 100) * c }}
            transition={{ duration: 1.25, ease: [0.22, 1, 0.36, 1] }}
            style={{ filter: `drop-shadow(0 0 10px ${color})` }}
          />
        </svg>
        <div
          className="pointer-events-none absolute flex flex-col items-center justify-center text-center"
          style={{ inset: contentInset }}
        >
          <p
            className={`font-hud font-bold leading-none tracking-tight tabular-nums ${
              size === "sm" ? "text-[1.45rem]" : "text-[2.2rem]"
            } ${healthScoreTone(clamped)}`}
          >
            {display}
          </p>
          <p
            className={`mt-1 max-w-full truncate font-semibold uppercase leading-none tracking-[0.12em] text-[var(--fg-muted)] ${
              size === "sm" ? "text-[8px]" : "text-[10px]"
            }`}
          >
            Sağlık
          </p>
        </div>
      </div>
      <p
        className={`text-center font-semibold leading-snug text-[var(--fg)] ${
          size === "sm" ? "mt-1.5 text-[12px]" : "mt-3 text-[13px]"
        }`}
      >
        {label}
      </p>
    </div>
  );
}

function ResultMetric({
  label,
  value,
  suffix = "",
  tone,
  delay = 0,
}: {
  label: string;
  value: number;
  suffix?: string;
  tone?: "fail" | "warn" | "neutral";
  delay?: number;
}) {
  const display = useCountUp(value, 900 + delay * 200);
  const toneClass =
    tone === "fail"
      ? "text-[var(--red)]"
      : tone === "warn"
        ? "text-[var(--orange)]"
        : "text-[var(--fg)]";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.35 + delay * 0.08, duration: 0.4 }}
      className="rounded-xl border border-[var(--line-soft)] bg-black/30 px-2.5 py-2.5 text-center"
    >
      <p className={`font-hud text-lg font-bold leading-none ${toneClass}`}>
        {display}
        {suffix}
      </p>
      <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--fg-muted)]">
        {label}
      </p>
    </motion.div>
  );
}

function SystemResultView({
  summary,
  onViewReport,
  pulseReport = false,
}: {
  summary: ReturnType<typeof enrichSummary>;
  onViewReport: () => void;
  pulseReport?: boolean;
}) {
  const score = summary.healthScore ?? 0;
  const critical = summary.criticalFindings ?? summary.fail;
  const advice = summary.adviceFindings ?? summary.warn;
  const pagesCritical = summary.pagesWithCritical ?? summary.fail;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="hud-score-result flex h-full min-h-0 flex-col gap-2 p-2"
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--green)]">
          Analiz tamamlandı
        </p>
        <span className="rounded-md border border-[var(--line-soft)] px-1.5 py-0.5 font-hud text-[10px] text-[var(--fg-muted)]">
          SONUÇ
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)]">
        <HealthScoreGauge
          score={score}
          label={summary.healthLabel ?? healthLabelFallback(score)}
          size="sm"
        />

        <div className="min-w-0 space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <ResultMetric label="Kritik" value={critical} tone="fail" delay={0} />
            <ResultMetric label="Öneri" value={advice} tone="warn" delay={1} />
            <ResultMetric label="Sayfa" value={summary.total} delay={2} />
            <ResultMetric
              label="Süre"
              value={Math.round(summary.durationMs / 1000)}
              suffix="s"
              delay={3}
            />
          </div>
          <p className="text-center text-[11px] leading-snug text-[var(--fg-muted)] sm:text-left">
            {pagesCritical > 0
              ? `Kritik sayfa ${pagesCritical}/${summary.total}`
              : "Kritik sayfa yok"}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onViewReport}
        className={`hud-btn hud-btn-fill mt-auto w-full shrink-0 text-xs${
          pulseReport ? " hud-btn-report-pulse" : ""
        }`}
      >
        Raporu aç
      </button>
    </motion.div>
  );
}

function VideoResultView({
  report,
  onViewVideo,
  pulseOpen = false,
}: {
  report: VideoReport;
  onViewVideo: () => void;
  pulseOpen?: boolean;
}) {
  const host = report.baseUrl.replace(/^https?:\/\//, "");
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="hud-score-result flex h-full min-h-0 flex-col gap-2 p-2"
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--orange)]">
          Video hazır
        </p>
        <span className="rounded-md border border-[var(--orange)]/35 px-1.5 py-0.5 font-hud text-[10px] text-[var(--orange)]">
          KAYIT
        </span>
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <p className="truncate font-hud text-sm font-semibold text-[var(--fg)]">
          {host}
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-xl border border-[var(--line-soft)] bg-black/30 px-2.5 py-2.5 text-center">
            <p className="font-hud text-lg font-bold leading-none text-[var(--orange)]">
              {report.routeCount}
            </p>
            <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--fg-muted)]">
              Ekran
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line-soft)] bg-black/30 px-2.5 py-2.5 text-center">
            <p className="font-hud text-lg font-bold leading-none text-[var(--fg)]">
              {Math.round(report.durationMs / 1000)}
              <span className="text-sm">s</span>
            </p>
            <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--fg-muted)]">
              Süre
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line-soft)] bg-black/30 px-2.5 py-2.5 text-center">
            <p className="font-hud text-lg font-bold leading-none text-[var(--fg)]">
              {report.viewportMode === "mobile" ? "Mobil" : "PC"}
            </p>
            <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--fg-muted)]">
              Görünüm
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line-soft)] bg-black/30 px-2.5 py-2.5 text-center">
            <p className="font-hud text-lg font-bold leading-none text-[var(--fg)]">
              {report.viewport.width}×{report.viewport.height}
            </p>
            <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--fg-muted)]">
              Çözünürlük
            </p>
          </div>
        </div>
        {report.videoRel ? (
          <p className="truncate text-[11px] text-[var(--fg-muted)]">
            {report.videoRel}
          </p>
        ) : null}
      </div>

      <button
        type="button"
        onClick={onViewVideo}
        className={`hud-btn hud-btn-orange-fill mt-auto w-full shrink-0 text-xs${
          pulseOpen ? " hud-btn-report-pulse" : ""
        }`}
      >
        Videoyu aç
      </button>
    </motion.div>
  );
}

function healthLabelFallback(score: number): string {
  if (score >= 90) return "Sağlam";
  if (score >= 70) return "İyileştirilebilir";
  if (score >= 40) return "Dikkat gerektirir";
  return "Öncelikli iyileştirme";
}

function MetaRows({
  observed,
  threshold,
  acceptanceReason,
  method,
}: {
  observed?: string;
  threshold?: string;
  acceptanceReason?: string;
  method?: string;
}) {
  const rows = [
    ["Gözlem", observed],
    ["Eşik", threshold],
    ["Kabul", acceptanceReason],
    ["Yöntem", method],
  ].filter(([, v]) => Boolean(v)) as [string, string][];
  if (rows.length === 0) return null;
  return (
    <dl className="hud-read-meta mt-2 space-y-1.5">
      {rows.map(([k, v]) => (
        <div key={k} className="grid gap-1 sm:grid-cols-[72px_1fr] sm:gap-3">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
            {k}
          </dt>
          <dd className="min-w-0 break-words text-[12px] leading-relaxed text-[var(--fg)]">
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function FindingCard({ finding }: { finding: Finding }) {
  const rich = Boolean(
    finding.criterionId || finding.acceptanceReason || finding.observed,
  );
  const tool = isToolOrigin(finding);
  const tone = tool
    ? "border-[var(--line)] bg-white/[0.03]"
    : finding.severity === "fail"
      ? "border-[var(--red)]/35 bg-[var(--red)]/8"
      : "border-[var(--orange)]/35 bg-[var(--orange)]/8";
  return (
    <article className={`hud-read-card rounded-lg border p-3 ${tone}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {tool && (
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
              Denetçi notu · ürün hatası değil
            </p>
          )}
          {rich ? (
            <>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
                {finding.framework ?? (tool ? "Denetçi aracı" : "Bulgu")}
              </p>
              <p className="text-[13px] font-semibold text-[var(--fg)]">
                {findingTitle(finding)}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-[var(--fg)]">
              <code className="mr-1.5 rounded bg-white/5 px-1.5 py-0.5 font-hud text-[11px]">
                {finding.code}
              </code>
              {finding.message}
            </p>
          )}
        </div>
        {tool ? (
          <span className="shrink-0 rounded-md border border-[var(--line-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
            Araç
          </span>
        ) : (
          <SeverityBadge severity={finding.severity} />
        )}
      </div>
      {rich && (
        <MetaRows
          observed={finding.observed ?? finding.message}
          threshold={finding.threshold}
          acceptanceReason={finding.acceptanceReason}
          method={finding.method}
        />
      )}
    </article>
  );
}

function ToolNoteCard({
  note,
}: {
  note: Finding | StandardCheckResult;
}) {
  if ("code" in note && !("standard" in note)) {
    return <FindingCard finding={note as Finding} />;
  }
  const check = note as StandardCheckResult;
  const title =
    check.criterionId && check.criterionName
      ? `${check.criterionId} — ${check.criterionName}`
      : check.title;
  return (
    <article className="rounded-lg border border-[var(--line)] bg-white/[0.03] p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
            Denetçi notu · ürün hatası değil
          </p>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
            {check.standard}
          </p>
          <p className="text-[13px] font-semibold text-[var(--fg)]">{title}</p>
        </div>
        <span className="shrink-0 rounded-md border border-[var(--line-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
          Araç
        </span>
      </div>
      <MetaRows
        observed={check.observed ?? check.message}
        threshold={check.threshold}
        acceptanceReason={check.acceptanceReason}
        method={check.method}
      />
    </article>
  );
}

function CheckCard({ check }: { check: StandardCheckResult }) {
  const tone =
    check.severity === "fail"
      ? "border-[var(--red)]/35 bg-[var(--red)]/8"
      : check.severity === "warn"
        ? "border-[var(--orange)]/35 bg-[var(--orange)]/8"
        : "border-[var(--green)]/30 bg-[var(--green)]/8";
  const title =
    check.criterionId && check.criterionName
      ? `${check.criterionId} — ${check.criterionName}`
      : check.title;
  return (
    <article className={`hud-read-card rounded-lg border p-3 ${tone}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
            {check.standard}
          </p>
          <p className="text-[13px] font-semibold text-[var(--fg)]">{title}</p>
        </div>
        <SeverityBadge severity={check.severity} />
      </div>
      <MetaRows
        observed={check.observed ?? check.message}
        threshold={check.threshold}
        acceptanceReason={check.acceptanceReason}
        method={check.method}
      />
    </article>
  );
}

function PageResultCard({
  page,
  runId,
}: {
  page: AuditReport["pages"][number];
  runId: string;
}) {
  const checks = page.checks ?? [];
  const issues = uniqueTargetIssues(page.findings, checks);
  const toolNotes = collectToolNotes(page.findings, checks);
  const counts = checkCounts(checks);
  const groups = groupChecks(checks);

  return (
    <article
      className={`hud-space-page overflow-hidden ${
        page.severity === "fail"
          ? "is-fail"
          : page.severity === "warn"
            ? "is-warn"
            : "is-pass"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line-soft)] bg-black/20 px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-semibold leading-snug text-[var(--fg)]">
              {page.label}
            </p>
            <SeverityBadge severity={page.severity} variant="page" />
          </div>
          <p className="hud-meta mt-1 break-all text-[12px] leading-relaxed opacity-90">
            {pageDisplayUrl(page)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5 font-hud text-[11px] text-[var(--fg-muted)]">
          <span>HTTP {page.httpStatus ?? "—"}</span>
          <span>{page.durationMs} ms</span>
          <span>{page.group}</span>
        </div>
      </div>

      <div className="grid min-w-0 gap-4 p-4 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
        {page.screenshotRel || page.screenshotFoldRel ? (
          // eslint-disable-next-line @next/next/no-img-element
          <a
            href={`${runApiBase(runId)}/screenshots/${page.id}.png`}
            target="_blank"
            rel="noreferrer"
            className="block min-w-0 overflow-hidden rounded-lg border border-[var(--line-soft)]"
          >
            <img
              src={`${runApiBase(runId)}/screenshots/${
                page.screenshotFoldRel ? `${page.id}-fold.png` : `${page.id}.png`
              }`}
              alt={page.label}
              className="w-full object-cover object-top"
            />
          </a>
        ) : (
          <div className="grid min-h-24 place-items-center rounded-lg border border-dashed border-[var(--line-soft)] text-sm text-[var(--fg-muted)]">
            Screenshot yok
          </div>
        )}

        <div className="min-w-0 space-y-5">
          <section className="hud-read-section">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h4 className="hud-space-section-label">{REPORT_SECTIONS.issues.title}</h4>
              <span className="font-hud text-[11px] text-[var(--fg-muted)]">
                {issues.length}
              </span>
            </div>
            <p className="mb-3 text-[12px] leading-relaxed text-[var(--fg-muted)]">
              {REPORT_SECTIONS.issues.meaning}
            </p>
            {issues.length === 0 ? (
              <p className="rounded-lg border border-[var(--line-soft)] bg-black/20 px-3 py-2 text-xs text-[var(--fg-muted)]">
                Ek sorun kaydı yok — kriter sonuçları aşağıda.
              </p>
            ) : (
              <div className="space-y-2">
                {issues.map((f, i) => (
                  <FindingCard key={`${f.code}-${i}`} finding={f} />
                ))}
              </div>
            )}
          </section>

          {toolNotes.length > 0 && (
            <section className="hud-read-section">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h4 className="hud-space-section-label">
                  {REPORT_SECTIONS.toolNotes.title}
                </h4>
                <span className="font-hud text-[11px] text-[var(--fg-muted)]">
                  {toolNotes.length}
                </span>
              </div>
              <p className="mb-3 text-[12px] leading-relaxed text-[var(--fg-muted)]">
                {REPORT_SECTIONS.toolNotes.meaning}
              </p>
              <div className="space-y-2">
                {toolNotes.map((n, i) => (
                  <ToolNoteCard
                    key={`${"code" in n ? n.code : n.id}-${i}`}
                    note={n}
                  />
                ))}
              </div>
            </section>
          )}

          <section className="hud-read-section">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="hud-space-section-label">
                {REPORT_SECTIONS.standards.title}
              </h4>
              <span className="font-hud text-[11px] text-[var(--fg-muted)]">
                {counts.pass}/{counts.total} geçti
              </span>
            </div>
            <p className="mb-3 text-[12px] leading-relaxed text-[var(--fg-muted)]">
              {REPORT_SECTIONS.standards.meaning}
            </p>

            {checks.length === 0 ? (
              <p className="text-xs text-[var(--fg-muted)]">
                Standart kontrol çalıştırılmadı.
              </p>
            ) : (
              <div className="space-y-3">
                {groups.map((g) => {
                  const failChecks = g.checks.filter((c) => c.severity === "fail");
                  const warnChecks = g.checks.filter((c) => c.severity === "warn");
                  const passChecks = g.checks.filter((c) => c.severity === "pass");
                  const toneBorder =
                    g.counts.fail > 0
                      ? "border-[var(--red)]/30"
                      : g.counts.warn > 0
                        ? "border-[var(--orange)]/30"
                        : "border-[var(--green)]/25";
                  return (
                    <div
                      key={g.id}
                      className={`rounded-lg border bg-black/20 p-2.5 ${toneBorder}`}
                    >
                      <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
                        <p className="text-[13px] font-semibold text-[var(--fg)]">
                          {g.title}
                        </p>
                        <span
                          className={`text-[10px] font-medium ${
                            g.counts.fail > 0
                              ? "text-[var(--red)]"
                              : g.counts.warn > 0
                                ? "text-[var(--orange)]"
                                : "text-[var(--green)]"
                          }`}
                        >
                          {groupResultLine(g.counts)}
                        </span>
                      </div>
                      <p className="mb-2 text-[11px] leading-snug text-[var(--fg-muted)]">
                        {g.meaning}
                      </p>
                      <div className="space-y-2">
                        {failChecks.map((c) => (
                          <CheckCard key={c.id} check={c} />
                        ))}
                        {warnChecks.map((c) => (
                          <CheckCard key={c.id} check={c} />
                        ))}
                        {passChecks.length > 0 && (
                          <details
                            className="rounded-md border border-[var(--line-soft)] bg-black/15"
                            open={
                              failChecks.length === 0 && warnChecks.length === 0
                            }
                          >
                            <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] font-semibold text-[var(--fg)]">
                              Geçen kriterler ({passChecks.length})
                            </summary>
                            <div className="max-h-52 space-y-2 overflow-y-auto px-1.5 pb-2">
                              {passChecks.map((c) => (
                                <CheckCard key={c.id} check={c} />
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </article>
  );
}

function MethodologyStandardsFold({
  compact = false,
}: {
  compact?: boolean;
}) {
  const [detailOpen, setDetailOpen] = useState(false);
  const preview = AUDIT_METHODOLOGY.map((m) => m.framework).join(" · ");
  const shortNames = AUDIT_METHODOLOGY.map(
    (m) => m.framework.split(/[\s/]/)[0] ?? m.framework,
  );
  const visible = shortNames.slice(0, 3);
  const rest = shortNames.length - visible.length;

  return (
    <>
      <div
        className={`hud-panel hud-standards-strip ${compact ? "is-compact" : ""}`}
      >
        <div className="hud-corners">
          <span className="tl" />
          <span className="tr" />
          <span className="bl" />
          <span className="br" />
        </div>
        <button
          type="button"
          className="hud-standards-trigger"
          onClick={() => setDetailOpen(true)}
          aria-expanded={detailOpen}
          aria-haspopup="dialog"
        >
          <div className="min-w-0 flex-1">
            <p className="hud-standards-fold-title">Standartlar</p>
            <p className="hud-standards-fold-line" title={preview}>
              {visible.join(" · ")}
              {rest > 0 ? ` +${rest}` : ""}
            </p>
          </div>
          <span className="hud-standards-trigger-ico" aria-hidden>
            ▸
          </span>
        </button>
      </div>

      <AnimatePresence>
        {detailOpen ? (
          <StandardsDetailModal onClose={() => setDetailOpen(false)} />
        ) : null}
      </AnimatePresence>
    </>
  );
}

function StandardsDetailModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <motion.div
      className="hud-standards-modal-root"
      role="dialog"
      aria-modal="true"
      aria-label="Denetim standartları"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      <button
        type="button"
        className="hud-standards-modal-backdrop"
        aria-label="Kapat"
        onClick={onClose}
      />
      <motion.div
        className="hud-standards-modal-panel"
        initial={{ opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="hud-standards-modal-head">
          <div>
            <p className="hud-standards-fold-title">Denetim standartları</p>
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--fg-muted)]">
              Denetçi aşağıdaki uluslararası çerçevelere göre ölçüm yapar; her
              bulgu ilgili standardın eşiğiyle yorumlanır.
            </p>
          </div>
          <button
            type="button"
            className="hud-btn px-2.5 py-1 text-xs"
            onClick={onClose}
          >
            Kapat
          </button>
        </div>
        <div className="hud-standards-modal-body">
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {AUDIT_METHODOLOGY.map((m) => (
              <li key={m.id} className="hud-standards-card">
                <p className="text-[13px] font-semibold text-[var(--fg)]">
                  {m.framework}
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--fg-muted)]">
                  {m.meaning}
                </p>
                <p className="mt-2 font-hud text-[10px] tracking-wide text-[var(--green)]">
                  Yöntem · {m.method}
                </p>
                <p className="mt-1 text-[11px] leading-snug text-[var(--fg-muted)] opacity-80">
                  {m.reference}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-[var(--line-soft)] pt-3 text-[12px] leading-relaxed text-[var(--fg-muted)]">
            Sonuç etiketleri:{" "}
            <span className="text-[var(--green)]">{PRIORITY_LABELS.pass}</span> —{" "}
            {SEVERITY_GLOSSARY.pass} ·{" "}
            <span className="text-[var(--orange)]">{PRIORITY_LABELS.warn}</span> —{" "}
            {SEVERITY_GLOSSARY.warn} ·{" "}
            <span className="text-[var(--red)]">{PRIORITY_LABELS.fail}</span> —{" "}
            {SEVERITY_GLOSSARY.fail}
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
}

function ReportSpaceModal({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      className="hud-report-modal-root"
      role="dialog"
      aria-modal="true"
      aria-label="Denetim raporu"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <button
        type="button"
        className="hud-report-modal-backdrop"
        aria-label="Skora dön"
        onClick={onClose}
      />
      <div className="hud-report-modal-vignette" aria-hidden />
      <motion.div
        className="hud-report-modal-shell"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 6 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="hud-report-modal-frame" aria-hidden>
          <span className="tl" />
          <span className="tr" />
          <span className="bl" />
          <span className="br" />
        </div>
        <div className="hud-report-modal-scan" aria-hidden />
        <div className="hud-report-modal-scroll">{children}</div>
      </motion.div>
    </motion.div>
  );
}

function ReportDeck({
  report,
  filter,
  setFilter,
  group,
  setGroup,
  groups,
  pages,
  onClose,
  embedded = false,
}: {
  report: AuditReport;
  filter: FilterSev;
  setFilter: (f: FilterSev) => void;
  group: string;
  setGroup: (g: string) => void;
  groups: string[];
  pages: AuditReport["pages"];
  onClose?: () => void;
  embedded?: boolean;
}) {
  const summary = enrichSummary(report);
  const pagesCritical = summary.pagesWithCritical ?? summary.fail;
  const criticalPages = listCriticalPages(report.pages);
  const score = summary.healthScore ?? 0;
  const host = report.baseUrl.replace(/^https?:\/\//, "");

  const deck = (
    <section
      className={`hud-space-deck ${embedded ? "hud-space-deck-modal" : ""}`}
      aria-label="Denetim raporu"
    >
      <div className="hud-space-deck-aura" aria-hidden />
      <div className="hud-space-deck-stars" aria-hidden />
      <div className="hud-space-deck-scan" aria-hidden />
      <div className="hud-corners">
        <span className="tl" />
        <span className="tr" />
        <span className="bl" />
        <span className="br" />
      </div>

      <div className={embedded ? "hud-space-deck-sticky-top" : undefined}>
      <header className="hud-space-deck-head">
        <div className="min-w-0 flex-1">
          <p className="hud-space-deck-eyebrow">
            <span className="hud-blink">●</span> Mission debrief · Denetim raporu
          </p>
          <h2 className="hud-space-deck-title">
            {formatHealthStatusHeadline(summary)}
          </h2>
          <p className="hud-space-deck-sub">
            <span className="font-hud">{host}</span>
            <span className="opacity-40"> · </span>
            {formatHealthStatusDetail(summary)}
            {pagesCritical > 0 ? (
              <>
                <span className="opacity-40"> · </span>
                kritik sayfa {pagesCritical}/{summary.total}
              </>
            ) : null}
          </p>
          <p className="mt-1 font-hud text-[10px] tracking-wide text-[var(--fg-muted)] opacity-70">
            RUN {report.runId} · {report.generatedAt}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <a
            href={`${runApiBase(report.runId)}/report/pdf`}
            className="hud-btn hud-btn-fill px-2.5 py-1.5 text-xs"
            target="_blank"
            rel="noreferrer"
          >
            PDF
          </a>
          <a
            href={`${runApiBase(report.runId)}/report/html`}
            className="hud-btn px-2.5 py-1.5 text-xs"
            target="_blank"
            rel="noreferrer"
          >
            HTML
          </a>
          <a
            href={`${runApiBase(report.runId)}/report/json`}
            className="hud-btn px-2.5 py-1.5 text-xs"
            target="_blank"
            rel="noreferrer"
          >
            JSON
          </a>
          {onClose ? (
            <button
              type="button"
              className="hud-btn hud-report-close px-2.5 py-1.5 text-xs"
              onClick={onClose}
              aria-label="Skora dön"
            >
              ← Skora dön
            </button>
          ) : null}
        </div>
      </header>

      <div className="hud-space-telemetry">
        {(
          [
            ["SKOR", summary.healthScore ?? "—", "score"],
            ["KRİTİK", summary.criticalFindings ?? summary.fail, "fail"],
            ["ÖNERİ", summary.adviceFindings ?? summary.warn, "warn"],
            ["SAYFA", summary.total, "neutral"],
            ["SÜRE", `${Math.round(summary.durationMs / 1000)}s`, "neutral"],
          ] as const
        ).map(([label, value, tone], i) => {
          const telemClass = `hud-space-telem ${tone}`;
          const valueClass = `hud-space-telem-n ${
            tone === "score"
              ? healthScoreTone(Number(score))
              : tone === "fail"
                ? "text-[var(--red)]"
                : tone === "warn"
                  ? "text-[var(--orange)]"
                  : "text-[var(--fg)]"
          }`;
          const inner = (
            <>
              <p className={valueClass}>{value}</p>
              <p className="hud-space-telem-l">{label}</p>
            </>
          );
          /* Modal içinde stagger + parent animasyonu titreme yapıyordu */
          if (embedded) {
            return (
              <div key={label} className={telemClass}>
                {inner}
              </div>
            );
          }
          return (
            <motion.div
              key={label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.12 + i * 0.06, duration: 0.4 }}
              className={telemClass}
            >
              {inner}
            </motion.div>
          );
        })}
      </div>
      </div>

      <div className="hud-space-deck-body space-y-4 p-4 md:p-5">
        <div className="hud-space-critical">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--red)]">
              Kritik sinyal · sayfalar
            </p>
            <span className="font-hud text-[11px] text-[var(--fg-muted)]">
              {String(criticalPages.length).padStart(2, "0")}
            </span>
          </div>
          {criticalPages.length === 0 ? (
            <p className="rounded-lg border border-[var(--green)]/25 bg-[var(--green)]/[0.05] px-3 py-2.5 text-xs text-[var(--green)]">
              Kritik sayfa yok — tarama temiz sinyal verdi.
            </p>
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {criticalPages.map((p, i) => {
                const item = (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-hud text-[10px] text-[var(--red)]">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <p className="text-[13px] font-semibold text-[var(--fg)]">
                        {p.label}
                      </p>
                      <SeverityBadge severity="fail" variant="page" />
                    </div>
                    <p className="mt-1 break-all font-hud text-[10px] text-[var(--fg-muted)]">
                      {p.url}
                    </p>
                    <p className="mt-1 text-[11px] text-[var(--fg-muted)]">
                      {p.group} · {p.critical} kritik · {p.advice} öneri
                    </p>
                  </>
                );
                if (embedded) {
                  return (
                    <li key={p.id} className="hud-space-critical-item">
                      {item}
                    </li>
                  );
                }
                return (
                  <motion.li
                    key={p.id}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.2 + i * 0.05 }}
                    className="hud-space-critical-item"
                  >
                    {item}
                  </motion.li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="hud-space-filter-bar sticky top-0 z-20 flex flex-wrap items-center gap-2 py-3">
          <p className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--fg-muted)]">
            Filtre
          </p>
          {(
            [
              ["all", "Tümü"],
              ["fail", "Kritik"],
              ["warn", "Öneri"],
              ["pass", "Uygun"],
            ] as [FilterSev, string][]
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              className={`hud-chip ${filter === s ? "active" : ""}`}
              onClick={() => setFilter(s)}
            >
              {label}
            </button>
          ))}
          <select
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            className="hud-field ml-auto max-w-full min-w-0 py-1.5 text-sm sm:max-w-[200px]"
          >
            <option value="all">Tüm gruplar</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="hud-space-section-label">Sayfa telemetrisi</p>
            <span className="font-hud text-[11px] text-[var(--fg-muted)]">
              {pages.length} kayıt
            </span>
          </div>
          {pages.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--line-soft)] px-4 py-10 text-center text-sm text-[var(--fg-muted)]">
              Bu filtreye uygun sayfa yok.
            </p>
          ) : (
            pages.map((p) => (
              <PageResultCard key={p.id} page={p} runId={report.runId} />
            ))
          )}
        </div>
      </div>
    </section>
  );

  if (embedded) return deck;

  return (
    <motion.div
      initial={{ opacity: 0, y: 28 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
    >
      {deck}
    </motion.div>
  );
}

function VideoDeck({ report }: { report: VideoReport }) {
  const src = report.videoRel
    ? `${runApiBase(report.runId)}/video/${report.videoRel}`
    : null;
  return (
    <Panel
      title="Video sonucu"
      orange
      right={
        src ? (
          <a
            href={src}
            download={report.videoRel ?? true}
            className="hud-btn hud-btn-orange px-2.5 py-1.5 text-xs"
          >
            Videoyu indir
          </a>
        ) : null
      }
    >
      <div className="space-y-3 p-4">
        <p className="text-sm text-[var(--orange)]">
          {report.viewportMode === "mobile" ? "Mobil" : "Masaüstü"} ·{" "}
          {report.viewport.width}×{report.viewport.height} · {report.routeCount} ekran ·{" "}
          {Math.round(report.durationMs / 1000)} sn
        </p>
        {src ? (
          <video
            src={src}
            controls
            className="w-full rounded-lg border border-[rgba(255,154,77,0.35)] bg-black"
          />
        ) : (
          <p className="text-sm text-[var(--fg-muted)]">Video dosyası yok</p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {report.screensVisited.map((s) => (
            <span key={s.id} className="hud-chip">
              {s.label}
            </span>
          ))}
        </div>
      </div>
    </Panel>
  );
}

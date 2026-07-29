export type Severity = "pass" | "warn" | "fail";

/** Bulgu kaynağı: hedef uygulama vs denetçi aracı */
export type FindingOrigin = "target" | "tool";

export type RunMode = "audit" | "video";
export type ViewportMode = "desktop" | "mobile";

export type Finding = {
  severity: Severity;
  code: string;
  message: string;
  /** Örn. WCAG 2.2, OWASP Secure Headers, Web Vitals */
  framework?: string;
  /** Resmi kriter kimliği (1.1.1, V14.4.3, FCP) */
  criterionId?: string;
  /** Resmi kriter adı */
  criterionName?: string;
  /** Ölçüm / test yöntemi */
  method?: string;
  /** Gözlenen değer */
  observed?: string;
  /** Kabul eşiği */
  threshold?: string;
  /** Neden pass/warn/fail kabul edildi */
  acceptanceReason?: string;
  /**
   * target = test edilen uygulama (varsayılan)
   * tool = denetçi aracı / altyapı — ürün hatası gibi sayılmaz
   */
  origin?: FindingOrigin;
};

export type StandardCheckResult = {
  id: string;
  /** Kısa çerçeve etiketi (WCAG 2.2, OWASP, Web Vitals…) */
  standard: string;
  /** Resmi kriter kimliği */
  criterionId?: string;
  /** Resmi / kabul gören kriter adı */
  criterionName?: string;
  /** Kullanılan yöntem (axe-core, Navigation Timing API…) */
  method?: string;
  /** Metrik adı (varsa) */
  metric?: string;
  /** Gözlenen değer */
  observed?: string;
  /** Kabul edilebilirlik eşiği */
  threshold?: string;
  /** Bu sonucun neden kabul / uyarı / red olduğu */
  acceptanceReason?: string;
  /** Liste başlığı (genelde criterionId + criterionName) */
  title: string;
  severity: Severity;
  /** Kısa özet satırı */
  message: string;
  /** target | tool — tool skor/ürün hatasına girmez */
  origin?: FindingOrigin;
};

export type NetworkFailure = {
  url: string;
  method: string;
  status?: number;
  errorText?: string;
};

export type PageAuditResult = {
  id: string;
  label: string;
  group: string;
  path: string;
  finalUrl: string;
  httpStatus: number | null;
  durationMs: number;
  severity: Severity;
  findings: Finding[];
  /** Standart kontrol listesi (WCAG/HTML/Security/Perf) */
  checks?: StandardCheckResult[];
  consoleErrors: string[];
  pageErrors: string[];
  networkFailures: NetworkFailure[];
  screenshotRel: string | null;
  /** Viewport (above-the-fold) karesi; yoksa eski raporlar */
  screenshotFoldRel?: string | null;
};

export type AuditReport = {
  runId: string;
  generatedAt: string;
  baseUrl: string;
  emailMasked: string;
  viewport: { width: number; height: number };
  summary: {
    total: number;
    /** Uygun sayfa sayısı (geriye uyumluluk: pass) */
    pass: number;
    /** Öneri içeren sayfa sayısı (geriye uyumluluk: warn) */
    warn: number;
    /** Kritik içeren sayfa sayısı (geriye uyumluluk: fail) */
    fail: number;
    durationMs: number;
    /** 0–100 ağırlıklı sağlık skoru */
    healthScore?: number;
    /** Sağlam | İyileştirilebilir | … */
    healthLabel?: string;
    /** Bulgu bazlı kritik adet */
    criticalFindings?: number;
    /** Bulgu bazlı öneri adet */
    adviceFindings?: number;
    pagesWithCritical?: number;
    pagesWithAdvice?: number;
    pagesSuitable?: number;
  };
  pages: PageAuditResult[];
};

export type VideoReport = {
  runId: string;
  generatedAt: string;
  baseUrl: string;
  emailMasked: string;
  viewportMode: ViewportMode;
  viewport: { width: number; height: number };
  durationMs: number;
  routeCount: number;
  videoRel: string | null;
  screensVisited: { id: string; label: string; path: string }[];
};

/** app = girişli uygulama denetimi · public = loginsiz açık site */
export type TargetAuthMode = "app" | "public";

export type AuditRunConfig = {
  baseUrl: string;
  email: string;
  password: string;
  /** Varsayılan: app (kimlik bilgisi zorunlu) */
  authMode?: TargetAuthMode;
  headless?: boolean;
  /** 0 = all routes (legacy) */
  limit?: number;
  /** @deprecated prefer routes */
  routeIds?: string[];
  /** Full route list from UI (discover + manual) */
  routes?: Array<{
    id: string;
    path: string;
    label: string;
    group?: string;
  }>;
  mode?: RunMode;
  viewportMode?: ViewportMode;
  /**
   * true → form alanlarına örnek veri yazar (submit etmez).
   * false/undefined → yalnızca odak/blur (varsayılan, güvenli).
   */
  fillForms?: boolean;
};

export type RunStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type RunProgress = {
  current: number;
  total: number;
  currentLabel?: string;
  /** Koşu sırasında biriken kritik bulgu (ürün) */
  criticalFindings?: number;
  /** Koşu sırasında biriken öneri / uyarı bulgu (ürün) */
  adviceFindings?: number;
};

export type RunLogLevel = "info" | "ok" | "warn" | "fail" | "sys";

export type RunLogLine = {
  at: string;
  level: RunLogLevel;
  message: string;
};

export type RunRecord = {
  runId: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  mode: RunMode;
  /** Proje klasör adı (ör. sporspec.net) */
  projectSlug?: string;
  config: {
    baseUrl: string;
    emailMasked: string;
    headless: boolean;
    limit: number;
    routeIds: string[];
    routeCount: number;
    viewportMode?: ViewportMode;
    fillForms?: boolean;
    authMode?: TargetAuthMode;
  };
  progress: RunProgress;
  log?: RunLogLine[];
  error?: string;
  report?: AuditReport;
  videoReport?: VideoReport;
};

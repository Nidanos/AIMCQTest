// Request-level security helpers. This file has no runtime imports, so its
// tests run with plain `node --test` and no extra packages.

// ---------------------------------------------------------------------------
// Response headers.
// ---------------------------------------------------------------------------

/**
 * Students type their Groq key here and the AI writes text that is shown as Markdown. So no other site may
 * frame the pages, only our own scripts run, and an image in AI text can't call another server.
 */
export const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
};

// ---------------------------------------------------------------------------
// Answer key: a running test must never carry the answers.
// ---------------------------------------------------------------------------

type AnswerKey = "correctAnswer" | "reasoning" | "markingPoints";

/** Removes the answer, its explanation and the marking points from a question before it is sent. */
export function toPublicQuestion<Q extends Record<AnswerKey, unknown>>(
  question: Q,
): Omit<Q, AnswerKey> {
  const { correctAnswer: _answer, reasoning: _reasoning, markingPoints: _points, ...rest } = question;
  return rest;
}

// ---------------------------------------------------------------------------
// Cross-site request check (CSRF).
// ---------------------------------------------------------------------------

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface CrossSiteInput {
  method: string;
  /** Value of the Sec-Fetch-Site header, if the browser sent one. */
  secFetchSite?: string;
  /** Value of the Origin header, if any. */
  origin?: string;
  /** The origin this server is reached at, e.g. https://aimcqtest.nidanos.com */
  selfOrigin?: string;
  /** Extra origins allowed to call the API (ALLOWED_ORIGINS). */
  allowedOrigins?: string[];
}

/**
 * True when a state-changing request comes from another site and must be
 * refused. Reads and requests without any browser origin signal pass, because
 * a cross-site attack needs a browser and every current browser sends at
 * least one of the two headers on a cross-site POST.
 */
export function isCrossSiteRequest(input: CrossSiteInput): boolean {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return false;

  const site = input.secFetchSite?.toLowerCase();
  if (site) {
    return !(site === "same-origin" || site === "none");
  }

  if (input.origin === undefined) return false;
  if (input.origin === "null") return true;

  const allowed = new Set(
    [input.selfOrigin, ...(input.allowedOrigins ?? [])]
      .filter((o): o is string => Boolean(o))
      .map(normalizeOrigin),
  );
  return !allowed.has(normalizeOrigin(input.origin));
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "").toLowerCase();
}

/** Parses a comma-separated ALLOWED_ORIGINS value. */
export function parseOriginList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Test generation limits.
// ---------------------------------------------------------------------------

export interface GenerationLimits {
  /** Generations a user may start within one window. */
  maxPerWindow: number;
  windowMs: number;
  /** Generations a user may have running at the same time. */
  maxConcurrent: number;
  /** Tests a user may create in 24 hours (counted from the database). */
  maxPerDay: number;
}

export const DEFAULT_GENERATION_LIMITS: GenerationLimits = {
  maxPerWindow: 5,
  windowMs: 10 * 60 * 1000,
  maxConcurrent: 1,
  maxPerDay: 25,
};

/** Reads limits from env, falling back to the defaults for missing or bad values. */
export function generationLimitsFromEnv(
  env: Record<string, string | undefined>,
): GenerationLimits {
  const num = (key: string, fallback: number) => {
    const n = Number(env[key]);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };
  const d = DEFAULT_GENERATION_LIMITS;
  return {
    maxPerWindow: num("GENERATION_MAX_PER_WINDOW", d.maxPerWindow),
    windowMs: num("GENERATION_WINDOW_MINUTES", d.windowMs / 60000) * 60000,
    maxConcurrent: num("GENERATION_MAX_CONCURRENT", d.maxConcurrent),
    maxPerDay: num("GENERATION_MAX_PER_DAY", d.maxPerDay),
  };
}

export type LimitDecision =
  | { allowed: true }
  | { allowed: false; reason: string; retryAfterSeconds: number };

/**
 * Per-user sliding-window limiter for test generation, kept in memory.
 * It resets when the server restarts, which is why the daily cap is
 * counted from the database instead.
 */
export class GenerationLimiter {
  private starts = new Map<string, number[]>();
  private limits: GenerationLimits;
  private now: () => number;

  constructor(limits: GenerationLimits, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
  }

  /**
   * Checks every limit and, when allowed, records the start.
   * `running` is how many jobs the user has pending right now;
   * `createdLastDay` is how many tests the database holds for them from the last 24 hours.
   */
  tryStart(userId: string, running: number, createdLastDay: number): LimitDecision {
    const { maxPerWindow, windowMs, maxConcurrent, maxPerDay } = this.limits;
    const t = this.now();

    if (running >= maxConcurrent) {
      return {
        allowed: false,
        reason: "A test is already being generated. Wait for it to finish.",
        retryAfterSeconds: 30,
      };
    }

    if (createdLastDay + running >= maxPerDay) {
      return {
        allowed: false,
        reason: `Daily limit of ${maxPerDay} tests reached. Try again tomorrow.`,
        retryAfterSeconds: 60 * 60,
      };
    }

    const recent = (this.starts.get(userId) ?? []).filter((s) => t - s < windowMs);
    if (recent.length >= maxPerWindow) {
      const retryAfterMs = windowMs - (t - recent[0]);
      this.starts.set(userId, recent);
      return {
        allowed: false,
        reason: "Too many tests generated recently. Please wait a few minutes.",
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }

    recent.push(t);
    this.starts.set(userId, recent);
    return { allowed: true };
  }

  /** Drops users with no starts left in the window, so memory stays bounded. */
  sweep(): void {
    const t = this.now();
    for (const [userId, list] of this.starts) {
      const recent = list.filter((s) => t - s < this.limits.windowMs);
      if (recent.length === 0) this.starts.delete(userId);
      else this.starts.set(userId, recent);
    }
  }
}


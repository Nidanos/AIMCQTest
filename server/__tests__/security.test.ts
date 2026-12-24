// Run with: npm test   (node --test, no extra packages)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toPublicQuestion,
  isCrossSiteRequest,
  parseOriginList,
  GenerationLimiter,
  generationLimitsFromEnv,
  DEFAULT_GENERATION_LIMITS,
} from "../security.ts";

test("toPublicQuestion drops the answer, the explanation and the marking points", () => {
  const q = {
    id: "q1",
    questionText: "2 + 2?",
    options: ["3", "4", "5", "6"],
    correctAnswer: 1,
    reasoning: "Because.",
    markingPoints: ["Says four"],
  };
  const pub = toPublicQuestion(q);
  assert.deepEqual(pub, { id: "q1", questionText: "2 + 2?", options: ["3", "4", "5", "6"] });
  assert.equal("correctAnswer" in pub, false);
  assert.equal("reasoning" in pub, false);
  assert.equal(JSON.stringify(pub).includes("Because"), false);
  assert.equal(JSON.stringify(pub).includes("Says four"), false);
});

const self = "https://aimcqtest.nidanos.com";

test("reads are never blocked", () => {
  for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
    assert.equal(
      isCrossSiteRequest({ method, secFetchSite: "cross-site", origin: "https://evil.example", selfOrigin: self }),
      false,
    );
  }
});

test("Sec-Fetch-Site decides when the browser sends it", () => {
  assert.equal(isCrossSiteRequest({ method: "POST", secFetchSite: "same-origin", selfOrigin: self }), false);
  assert.equal(isCrossSiteRequest({ method: "POST", secFetchSite: "none", selfOrigin: self }), false);
  assert.equal(isCrossSiteRequest({ method: "POST", secFetchSite: "cross-site", selfOrigin: self }), true);
  assert.equal(isCrossSiteRequest({ method: "POST", secFetchSite: "same-site", selfOrigin: self }), true);
  // A matching Origin does not rescue a cross-site fetch.
  assert.equal(
    isCrossSiteRequest({ method: "POST", secFetchSite: "cross-site", origin: self, selfOrigin: self }),
    true,
  );
});

test("Origin is checked when Sec-Fetch-Site is missing", () => {
  assert.equal(isCrossSiteRequest({ method: "POST", origin: self, selfOrigin: self }), false);
  assert.equal(isCrossSiteRequest({ method: "POST", origin: self + "/", selfOrigin: self }), false);
  assert.equal(isCrossSiteRequest({ method: "POST", origin: "https://evil.example", selfOrigin: self }), true);
  assert.equal(isCrossSiteRequest({ method: "POST", origin: "null", selfOrigin: self }), true);
  assert.equal(
    isCrossSiteRequest({
      method: "DELETE",
      origin: "https://app.nidanos.com",
      selfOrigin: self,
      allowedOrigins: ["https://app.nidanos.com"],
    }),
    false,
  );
});

test("requests with no browser signal pass (curl, server-to-server)", () => {
  assert.equal(isCrossSiteRequest({ method: "POST", selfOrigin: self }), false);
});

test("parseOriginList splits and trims", () => {
  assert.deepEqual(parseOriginList(" https://a.com, https://b.com ,,"), ["https://a.com", "https://b.com"]);
  assert.deepEqual(parseOriginList(undefined), []);
});

test("limiter allows maxPerWindow starts, then refuses until the window passes", () => {
  let now = 0;
  const limiter = new GenerationLimiter(
    { maxPerWindow: 3, windowMs: 1000, maxConcurrent: 5, maxPerDay: 100 },
    () => now,
  );
  for (let i = 0; i < 3; i++) assert.equal(limiter.tryStart("u1", 0, 0).allowed, true);
  const refused = limiter.tryStart("u1", 0, 0);
  assert.equal(refused.allowed, false);
  if (!refused.allowed) assert.equal(refused.retryAfterSeconds, 1);
  // Another user has their own budget.
  assert.equal(limiter.tryStart("u2", 0, 0).allowed, true);
  now = 1001;
  assert.equal(limiter.tryStart("u1", 0, 0).allowed, true);
});

test("limiter refuses a second job while one is running", () => {
  const limiter = new GenerationLimiter({ ...DEFAULT_GENERATION_LIMITS, maxConcurrent: 1 });
  assert.equal(limiter.tryStart("u1", 1, 0).allowed, false);
  assert.equal(limiter.tryStart("u1", 0, 0).allowed, true);
});

test("limiter enforces the daily cap, counting running jobs", () => {
  const limiter = new GenerationLimiter({ ...DEFAULT_GENERATION_LIMITS, maxPerDay: 2, maxConcurrent: 5 });
  assert.equal(limiter.tryStart("u1", 0, 2).allowed, false);
  assert.equal(limiter.tryStart("u1", 1, 1).allowed, false);
  assert.equal(limiter.tryStart("u1", 0, 1).allowed, true);
});

test("refused attempts do not use up the window", () => {
  let now = 0;
  const limiter = new GenerationLimiter(
    { maxPerWindow: 1, windowMs: 1000, maxConcurrent: 1, maxPerDay: 100 },
    () => now,
  );
  assert.equal(limiter.tryStart("u1", 1, 0).allowed, false); // refused: running
  assert.equal(limiter.tryStart("u1", 0, 0).allowed, true);
});

test("sweep forgets users whose window has passed", () => {
  let now = 0;
  const limiter = new GenerationLimiter(
    { maxPerWindow: 1, windowMs: 1000, maxConcurrent: 1, maxPerDay: 100 },
    () => now,
  );
  limiter.tryStart("u1", 0, 0);
  now = 2000;
  limiter.sweep();
  assert.equal(limiter.tryStart("u1", 0, 0).allowed, true);
});

test("limits come from env with safe fallbacks", () => {
  const l = generationLimitsFromEnv({
    GENERATION_MAX_PER_WINDOW: "10",
    GENERATION_WINDOW_MINUTES: "2",
    GENERATION_MAX_CONCURRENT: "nope",
    GENERATION_MAX_PER_DAY: "-4",
  });
  assert.equal(l.maxPerWindow, 10);
  assert.equal(l.windowMs, 120000);
  assert.equal(l.maxConcurrent, DEFAULT_GENERATION_LIMITS.maxConcurrent);
  assert.equal(l.maxPerDay, DEFAULT_GENERATION_LIMITS.maxPerDay);
});

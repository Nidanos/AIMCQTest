import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { open, seal } from "../secretBox";

test("a sealed key opens only with the same secret and for the same student", () => {
  const secret = randomBytes(32);
  const sealed = seal("gsk_example", secret, "student-1");
  assert.equal(open(sealed, secret, "student-1"), "gsk_example");
  assert.ok(!sealed.includes("gsk_") && !Buffer.from(sealed.split(".")[2], "base64").includes("gsk_"));
  assert.notEqual(seal("gsk_example", secret, "student-1"), sealed, "never the same text twice");
  assert.throws(() => open(sealed, secret, "student-2"));
  assert.throws(() => open(sealed, randomBytes(32), "student-1"));
  const [iv, tag, body] = sealed.split(".");
  assert.throws(() => open([iv, tag, Buffer.from("tampered").toString("base64")].join("."), secret, "student-1"));
  assert.ok(body);
});

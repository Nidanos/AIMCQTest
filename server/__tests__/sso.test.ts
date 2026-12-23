// Run with: npm test   (node --test, no extra packages)
// Sign-in to AIMCQTest is only through a GradPlacifyr ticket. These tests cover the
// exchange with a fake GradPlacifyr and a fake user store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { exchangeSsoTicket, type SsoDeps } from "../sso.ts";

type User = { id: string; email: string; firstName: string | null; lastName: string | null };

function setup(gp: { status?: number; body?: unknown } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const users = new Map<string, User>();
  const created: User[] = [];
  const deps: SsoDeps<User> = {
    verifyUrl: "https://gp.test/api/sso/verify-ticket",
    apiKey: "internal-key",
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(gp.body ?? {}), { status: gp.status ?? 200 });
    }) as typeof fetch,
    findUserByEmail: async (email) => users.get(email),
    createUser: async (data) => {
      const user = { id: `u${created.length + 1}`, ...data };
      created.push(user);
      users.set(user.email, user);
      return user;
    },
  };
  return { deps, calls, users, created };
}

const goodTicket = "a".repeat(32);
const vouched = { success: true, user: { email: "Asha@Example.com", firstName: "Asha", lastName: "Verma" } };

test("a missing or non-text ticket is refused without calling GradPlacifyr", async () => {
  for (const ticket of [undefined, "", 42, { ticket: "x" }]) {
    const { deps, calls } = setup({ body: vouched });
    const r = await exchangeSsoTicket(ticket, deps);
    assert.deepEqual(r, { ok: false, status: 400, message: "Ticket is required." });
    assert.equal(calls.length, 0);
  }
});

test("the ticket goes to GradPlacifyr's verify URL with the internal key", async () => {
  const { deps, calls } = setup({ body: vouched });
  await exchangeSsoTicket(goodTicket, deps);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://gp.test/api/sso/verify-ticket");
  assert.equal(calls[0].init.method, "POST");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["X-Internal-Api-Key"], "internal-key");
  assert.deepEqual(JSON.parse(calls[0].init.body as string), { ticket: goodTicket });
});

test("a ticket GradPlacifyr rejects signs nobody in", async () => {
  for (const status of [400, 401, 500]) {
    const { deps, created } = setup({ status, body: vouched });
    const r = await exchangeSsoTicket(goodTicket, deps);
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 401);
    assert.equal(created.length, 0);
  }
});

test("an answer without success or without an email signs nobody in", async () => {
  const answers = [
    { success: false, user: { email: "asha@example.com" } },
    { success: true },
    { success: true, user: { firstName: "Asha" } },
    { success: true, user: { email: "" } },
    {},
  ];
  for (const body of answers) {
    const { deps, created } = setup({ body });
    const r = await exchangeSsoTicket(goodTicket, deps);
    assert.equal(r.ok, false, JSON.stringify(body));
    assert.equal(created.length, 0);
  }
});

test("a first sign-in creates the account with the email in lower case", async () => {
  const { deps, created } = setup({ body: vouched });
  const r = await exchangeSsoTicket(goodTicket, deps);
  assert.ok(r.ok);
  assert.equal(r.created, true);
  assert.deepEqual(created, [{ id: "u1", email: "asha@example.com", firstName: "Asha", lastName: "Verma" }]);
});

test("missing names are stored as empty, not as the text 'undefined'", async () => {
  const { deps, created } = setup({ body: { success: true, user: { email: "x@example.com", firstName: "" } } });
  await exchangeSsoTicket(goodTicket, deps);
  assert.equal(created[0].firstName, null);
  assert.equal(created[0].lastName, null);
});

test("a returning student gets their existing account, and no new one is made", async () => {
  const { deps, users, created } = setup({ body: vouched });
  const existing = { id: "old", email: "asha@example.com", firstName: "Asha", lastName: "Verma" };
  users.set(existing.email, existing);
  const r = await exchangeSsoTicket(goodTicket, deps);
  assert.ok(r.ok);
  assert.equal(r.user, existing);
  assert.equal(r.created, false);
  assert.equal(created.length, 0);
});

test("if GradPlacifyr can't be reached the error is not swallowed", async () => {
  const { deps } = setup();
  deps.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(exchangeSsoTicket(goodTicket, deps), /fetch failed/);
});

// The GradPlacifyr ticket exchange behind POST /api/auth/sso, kept free of the
// database and Express so it can be tested on its own (server/__tests__/sso.test.ts).

export type SsoUser = { email: string };

export interface SsoDeps<U extends SsoUser> {
  /** GradPlacifyr's back-channel verify-ticket URL. */
  verifyUrl: string;
  /** Shared secret GradPlacifyr expects in X-Internal-Api-Key. */
  apiKey: string;
  fetch: typeof fetch;
  findUserByEmail(email: string): Promise<U | undefined>;
  createUser(user: { email: string; firstName: string | null; lastName: string | null }): Promise<U>;
}

export type SsoResult<U> =
  | { ok: true; user: U; created: boolean }
  | { ok: false; status: 400 | 401; message: string };

const INVALID = { ok: false, status: 401, message: "Invalid or expired SSO ticket." } as const;

/**
 * Asks GradPlacifyr whether a one-time ticket is valid and returns the local
 * account for the email it vouches for, creating one on first sign-in.
 * Network errors from fetch are not caught; the route turns them into a 500.
 */
export async function exchangeSsoTicket<U extends SsoUser>(
  ticket: unknown,
  deps: SsoDeps<U>,
): Promise<SsoResult<U>> {
  if (!ticket || typeof ticket !== "string") {
    return { ok: false, status: 400, message: "Ticket is required." };
  }

  const gpResponse = await deps.fetch(deps.verifyUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Internal-Api-Key": deps.apiKey,
    },
    body: JSON.stringify({ ticket }),
  });

  if (!gpResponse.ok) return INVALID;

  const gpData = (await gpResponse.json()) as {
    success?: boolean;
    user?: { email?: string; firstName?: string; lastName?: string };
  };

  if (!gpData.success || !gpData.user?.email) return INVALID;

  const email = gpData.user.email.toLowerCase();

  const existing = await deps.findUserByEmail(email);
  if (existing) return { ok: true, user: existing, created: false };

  const user = await deps.createUser({
    email,
    firstName: gpData.user.firstName || null,
    lastName: gpData.user.lastName || null,
  });
  return { ok: true, user, created: true };
}

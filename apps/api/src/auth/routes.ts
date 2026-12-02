import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { AppEnv } from "../app-env.ts";
import { createLimiter, type Limiter } from "../rate-limit.ts";
import type { Accounts, Principal } from "./accounts.ts";
import { requireSession } from "./session.ts";

// The session cookie Better Auth sets with the "relay" prefix. Over https it
// is sent as __Secure-relay.session_token.
export const SESSION_COOKIE = "relay.session_token";

export const securitySchemes = {
  session: { type: "apiKey" as const, in: "cookie" as const, name: SESSION_COOKIE },
};

const Me = z
  .object({
    user: z.object({ name: z.string(), email: z.email() }),
    organisation: z.object({ name: z.string() }),
  })
  .openapi("Me");

// Better Auth's defaults are 8 to 128 characters. Checked here first, so a bad
// password is a 400 like every other invalid field.
const Password = z.string().min(8).max(128);

const SignUpBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    email: z.email().max(254),
    password: Password,
    organisationName: z.string().trim().min(1).max(100),
  })
  .openapi("SignUp");

const SignInBody = z
  .object({ email: z.email().max(254), password: z.string().min(1).max(128) })
  .openapi("SignIn");

const status = <T extends string>(name: string, value: T) =>
  z.object({ status: z.literal(value) }).openapi(name);

export const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { "application/json": { schema } },
  description,
});

const InvalidRequest = z
  .object({ status: z.literal("invalid_request"), fields: z.array(z.string()) })
  .openapi("InvalidRequest");

const invalid = json(InvalidRequest, "A field is missing or invalid; fields names each one");
const forbidden = json(
  status("ForbiddenOrigin", "forbidden_origin"),
  "The request came from a page on another origin",
);
const rateLimited = {
  ...json(
    status("RateLimited", "rate_limited"),
    "Too many attempts; Retry-After says when to retry",
  ),
  headers: z.object({ "Retry-After": z.string() }),
};
export const unauthenticated = json(
  status("Unauthenticated", "unauthenticated"),
  "No valid session",
);
const NotFound = status("NotFound", "not_found");
export const notFound = (description: string) => json(NotFound, description);
const signedIn = (description: string) => ({
  ...json(Me, description),
  headers: z.object({ "Set-Cookie": z.string() }),
});

const signUpRoute = createRoute({
  method: "post",
  path: "/auth/sign-up",
  tags: ["Auth"],
  summary: "Sign up",
  description: "Creates a user and a new organisation for them, and signs the user in.",
  request: { body: { content: { "application/json": { schema: SignUpBody } }, required: true } },
  responses: {
    201: signedIn("Signed up and signed in; the session cookie is set"),
    400: invalid,
    403: forbidden,
    409: json(status("EmailTaken", "email_taken"), "A user with this email already exists"),
    429: rateLimited,
  },
});

const signInRoute = createRoute({
  method: "post",
  path: "/auth/sign-in",
  tags: ["Auth"],
  summary: "Sign in",
  description: "Signs in with email and password and sets the session cookie.",
  request: { body: { content: { "application/json": { schema: SignInBody } }, required: true } },
  responses: {
    200: signedIn("Signed in; the session cookie is set"),
    400: invalid,
    401: json(
      status("InvalidCredentials", "invalid_credentials"),
      "The email or the password is wrong",
    ),
    403: forbidden,
    429: rateLimited,
  },
});

const demoRoute = createRoute({
  method: "post",
  path: "/auth/demo",
  tags: ["Auth"],
  summary: "Sign in to the demo",
  description:
    "Signs in as the shared demo dispatcher of Northline Couriers, creating the account on " +
    "first use. Takes no body: the password never leaves the API.",
  responses: {
    200: signedIn("Signed in as the demo dispatcher; the session cookie is set"),
    403: forbidden,
    429: rateLimited,
    503: json(
      status("DemoUnavailable", "demo_unavailable"),
      "The demo account cannot be signed into right now",
    ),
  },
});

const signOutRoute = createRoute({
  method: "post",
  path: "/auth/sign-out",
  tags: ["Auth"],
  summary: "Sign out",
  description: "Ends the session in the cookie, if any, and clears the cookie.",
  responses: {
    204: { description: "Signed out" },
    403: forbidden,
  },
});

const meRoute = createRoute({
  method: "get",
  path: "/me",
  tags: ["Auth"],
  summary: "Current user",
  description: "The signed-in user and their organisation.",
  security: [{ session: [] }],
  responses: {
    200: json(Me, "The signed-in user"),
    401: unauthenticated,
  },
});

// Only the public fields: no user, organisation or session ids (invariant 8).
function toMe(principal: Principal): z.infer<typeof Me> {
  return { user: principal.user, organisation: principal.organisation };
}

// Best effort until 3.4. A proxy that appends puts the address it saw last,
// but Next's rewrite sets X-Forwarded-For only when the request has none, so
// behind it a client can choose its own key. The per-email limit does not rely
// on this. Without the header it is the socket's address. 3.4 picks the header
// the hosted chain sets.
function clientIp(c: Context<AppEnv>): string {
  const forwarded = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (forwarded) return forwarded;
  // Widened: app.request in tests passes no bindings at all.
  const bindings = c.env as AppEnv["Bindings"] | undefined;
  return bindings?.ip ?? "unknown";
}

// Counts the attempt against every key, so one key over its limit cannot hide
// attempts from the others. Returns the longest wait, or undefined.
function overLimit(checks: [Limiter, string][]): number | undefined {
  const waits = checks.map(([limiter, key]) => limiter.hit(key));
  const over = waits.filter((wait) => wait !== undefined);
  return over.length === 0 ? undefined : Math.max(...over);
}

const MINUTE = 60_000;

export function registerAuthRoutes(app: OpenAPIHono<AppEnv>, accounts: Accounts) {
  const limits = {
    signInByEmail: createLimiter({ max: 5, windowMs: MINUTE }),
    signInByIp: createLimiter({ max: 20, windowMs: MINUTE }),
    signUpByIp: createLimiter({ max: 5, windowMs: 60 * MINUTE }),
    // Per IP only: a limit on the one shared demo email would let anyone lock
    // everyone else out of the demo.
    demoByIp: createLimiter({ max: 10, windowMs: MINUTE }),
  };

  function setCookies(c: Context<AppEnv>, cookies: string[]) {
    for (const cookie of cookies) c.header("Set-Cookie", cookie, { append: true });
  }

  function tooMany(c: Context<AppEnv>, wait: number) {
    c.header("Retry-After", String(wait));
    return c.json({ status: "rate_limited" as const }, 429);
  }

  app.openapi(signUpRoute, async (c) => {
    const wait = overLimit([[limits.signUpByIp, clientIp(c)]]);
    if (wait !== undefined) return tooMany(c, wait);

    const result = await accounts.signUp(c.req.valid("json"), c.req.raw.headers);
    if (!result.ok) return c.json({ status: "email_taken" as const }, 409);
    setCookies(c, result.cookies);
    return c.json(toMe(result.principal), 201);
  });

  app.openapi(signInRoute, async (c) => {
    const body = c.req.valid("json");
    const wait = overLimit([
      [limits.signInByEmail, body.email.toLowerCase()],
      [limits.signInByIp, clientIp(c)],
    ]);
    if (wait !== undefined) return tooMany(c, wait);

    const result = await accounts.signIn(body, c.req.raw.headers);
    if (!result.ok) return c.json({ status: "invalid_credentials" as const }, 401);
    setCookies(c, result.cookies);
    return c.json(toMe(result.principal), 200);
  });

  app.openapi(demoRoute, async (c) => {
    const wait = overLimit([[limits.demoByIp, clientIp(c)]]);
    if (wait !== undefined) return tooMany(c, wait);

    const result = await accounts.signInDemo(c.req.raw.headers);
    if (!result.ok) return c.json({ status: "demo_unavailable" as const }, 503);
    setCookies(c, result.cookies);
    return c.json(toMe(result.principal), 200);
  });

  app.openapi(signOutRoute, async (c) => {
    setCookies(c, await accounts.signOut(c.req.raw.headers));
    return c.body(null, 204);
  });

  app.use(meRoute.getRoutingPath(), requireSession(accounts));
  app.openapi(meRoute, (c) => c.json(toMe(c.get("principal")), 200));
}

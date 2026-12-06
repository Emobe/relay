import { createDb } from "@relay/db/client";
import { databaseBytes, leedsDay, planSeed, seedOrg } from "@relay/db/seed";
import { loadRoutes } from "@relay/sim/routes";
import { createAccounts } from "./auth/accounts.ts";
import { createAuth } from "./auth/auth.ts";
import { DEMO_DISPATCHER, demoPassword } from "./auth/demo.ts";
import { seedEnv as env } from "./seed-env.ts";

// `bun run db:seed`: seeds the demo organisation, Northline Couriers, with
// today's working day in Leeds and the 90 days before it (roadmap 2.5). The
// demo account is made through the normal sign-up if it does not exist yet,
// which is why this lives in the API: only the API can make a login. Running
// it again replaces the data with the same content.

const { db, close } = createDb(env.DATABASE_URL);

// Better Auth needs a base URL. The seed's only session is signed out at once
// and never reaches a browser, so a fixed local origin does.
const SEED_ORIGIN = "http://localhost";

// The session cookie's name and value, out of each Set-Cookie header.
const cookieHeader = (setCookies: string[]) =>
  setCookies.map((cookie) => cookie.split(";")[0]).join("; ");

try {
  const auth = createAuth({ db, webOrigin: SEED_ORIGIN, secret: env.BETTER_AUTH_SECRET });
  const accounts = createAccounts(auth, db, {
    ...DEMO_DISPATCHER,
    password: demoPassword(env.BETTER_AUTH_SECRET),
  });
  const demo = await accounts.signInDemo(new Headers());
  if (!demo.ok) {
    console.error("seed: the demo account exists with another password; reset it first");
    process.exitCode = 1;
  } else {
    // Signing in made a session nobody will use.
    await accounts.signOut(new Headers({ cookie: cookieHeader(demo.cookies) }));
    const today = leedsDay(new Date());
    const plan = planSeed({ today, routes: await loadRoutes() });
    const counts = await seedOrg(db, demo.principal.orgId, plan, demo.principal.userId);
    const megabytes = (await databaseBytes(db)) / 1024 / 1024;
    console.log(
      `Seeded ${demo.principal.organisation.name} for ${today}: ${String(counts.drivers)} drivers, ` +
        `${String(counts.vehicles)} vans, ${String(counts.shifts)} shifts, ${String(counts.jobs)} jobs, ` +
        `${String(counts.events)} job events. Database size ${megabytes.toFixed(1)} MB.`,
    );
  }
} finally {
  await close();
}

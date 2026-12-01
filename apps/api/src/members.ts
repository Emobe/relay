import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import { findMember, listMembers, type Member as MemberRow } from "@relay/db/members";
import { Role } from "@relay/shared/auth";
import type { AppEnv } from "./app-env.ts";
import type { Accounts } from "./auth/accounts.ts";
import { json, notFound, unauthenticated } from "./auth/routes.ts";
import { requireSession } from "./auth/session.ts";

// The signed-in user's organisation's members. The organisation comes from the
// session only, so another organisation's member is a 404 like an unknown id
// (ADR 0003, invariant 2). Managing members comes with roles and invitations.

const Member = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.email(),
    role: Role,
    joinedAt: z.iso.datetime(),
  })
  .openapi("Member");

const MemberList = z.object({ members: z.array(Member) }).openapi("MemberList");

const listRoute = createRoute({
  method: "get",
  path: "/members",
  tags: ["Members"],
  summary: "List members",
  description: "Every member of the signed-in user's organisation, oldest first.",
  security: [{ session: [] }],
  responses: {
    200: json(MemberList, "The organisation's members"),
    401: unauthenticated,
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/members/{id}",
  tags: ["Members"],
  summary: "Get a member",
  description: "One member of the signed-in user's organisation.",
  security: [{ session: [] }],
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    200: json(Member, "The member"),
    401: unauthenticated,
    404: notFound("No member with this id in your organisation"),
  },
});

// Only the public fields, picked one by one (invariant 8).
function toMember(row: MemberRow): z.infer<typeof Member> {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: Role.parse(row.role),
    joinedAt: row.joinedAt.toISOString(),
  };
}

export function registerMemberRoutes(app: OpenAPIHono<AppEnv>, accounts: Accounts, db: Database) {
  app.use("/members", requireSession(accounts));
  app.use("/members/*", requireSession(accounts));

  app.openapi(listRoute, async (c) => {
    const rows = await listMembers(db, c.get("principal").orgId);
    return c.json({ members: rows.map(toMember) }, 200);
  });

  app.openapi(getRoute, async (c) => {
    const row = await findMember(db, c.get("principal").orgId, c.req.valid("param").id);
    if (row === undefined) return c.json({ status: "not_found" as const }, 404);
    return c.json(toMember(row), 200);
  });
}

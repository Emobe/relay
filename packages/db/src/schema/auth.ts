import { MEMBER_ROLE } from "@relay/shared/auth";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Better Auth's tables (ADR 0003), drafted with `bunx auth@1.7.29 generate` and
// edited: timestamps with time zone, one organisation per user, the active
// organisation as a real foreign key, org_id as the column name, and the one
// role the product has. The property names must stay as Better Auth expects
// them; only the column names are ours.

// Better Auth requires a role on every membership. It only ever holds MEMBER_ROLE.
const roleCheck = (role: AnyPgColumn) => sql`${role} = ${sql.raw(`'${MEMBER_ROLE}'`)}`;

const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();

const at = (name: string) => timestamp(name, { withTimezone: true });

const createdAt = () => at("created_at").defaultNow().notNull();

const updatedAt = () =>
  at("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

export const user = pgTable("user", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const organization = pgTable("organization", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  createdAt: createdAt(),
  metadata: text("metadata"),
});

export const session = pgTable(
  "session",
  {
    id: id(),
    expiresAt: at("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    activeOrganizationId: uuid("active_organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: at("access_token_expires_at"),
    refreshTokenExpiresAt: at("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

// One row per user: a user belongs to exactly one organisation (ADR 0003).
export const member = pgTable(
  "member",
  {
    id: id(),
    organizationId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").default(MEMBER_ROLE).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("member_org_id_idx").on(table.organizationId),
    check("member_role_check", roleCheck(table.role)),
  ],
);

// Nobody is invited (PRODUCT.md), so this stays empty and nothing reads it.
// It exists only because Better Auth's schema check fails at startup without
// it, and that check is worth keeping for the tables we do use.
export const invitation = pgTable(
  "invitation",
  {
    id: id(),
    organizationId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").default("pending").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("invitation_org_id_idx").on(table.organizationId),
    index("invitation_email_idx").on(table.email),
    check("invitation_role_check", roleCheck(table.role)),
  ],
);

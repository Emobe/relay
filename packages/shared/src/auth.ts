import { z } from "zod";

// The two signed-in roles (PRODUCT.md). The API stores them on the membership
// and the web app will show screens by them, so both read the names from here.
export const Role = z.enum(["admin", "dispatcher"]);
export type Role = z.infer<typeof Role>;

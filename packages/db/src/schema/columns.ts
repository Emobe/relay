import { type SQL, sql } from "drizzle-orm";
import { type AnyPgColumn, customType, timestamp, uuid } from "drizzle-orm/pg-core";

// Column helpers shared by the schema files. Not re-exported from index.ts:
// they are not tables.

export const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();

export const at = (name: string) => timestamp(name, { withTimezone: true });

export const createdAt = () => at("created_at").defaultNow().notNull();

export const updatedAt = () =>
  at("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

// A check that column holds one of values. The values are the code's own
// constants, never input, and are inlined because a check cannot take
// parameters.
export function oneOf(column: AnyPgColumn, values: readonly string[]): SQL {
  if (values.length === 0 || !values.every((value) => /^[a-z_]+$/.test(value))) {
    throw new RangeError("oneOf takes lower_snake_case constants");
  }
  return sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;
}

// Longitude then latitude, in degrees (WGS 84), the order GeoJSON uses.
export type LngLat = [lng: number, lat: number];

const SRID = 4326;
const EWKB_POINT = 1;
const EWKB_SRID_FLAG = 0x20000000;

// A PostGIS point in SRID 4326. Drizzle's own geometry() column drops the SRID
// both from the column type and from the values it writes, so this is a custom
// type: it writes EWKT and reads the hex EWKB that Postgres returns.
export const point = customType<{ data: LngLat; driverData: string }>({
  dataType: () => `geometry(Point,${String(SRID)})`,
  toDriver: ([lng, lat]) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new RangeError("a point needs a finite longitude and latitude");
    }
    return `SRID=${String(SRID)};POINT(${String(lng)} ${String(lat)})`;
  },
  fromDriver: (hex) => {
    const bytes = Buffer.from(hex, "hex");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const littleEndian = view.getUint8(0) === 1;
    const type = view.getUint32(1, littleEndian);
    const hasSrid = (type & EWKB_SRID_FLAG) !== 0;
    const srid = hasSrid ? view.getUint32(5, littleEndian) : undefined;
    if ((type & 0xffff) !== EWKB_POINT || srid !== SRID) {
      throw new TypeError(`expected a point in SRID ${String(SRID)}`);
    }
    const offset = hasSrid ? 9 : 5;
    return [view.getFloat64(offset, littleEndian), view.getFloat64(offset + 8, littleEndian)];
  },
});

import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { inOrg } from "./org-scope.ts";
import { depot, driver, organization, shift, vehicle } from "./schema/index.ts";
import {
  addDepot,
  addDriver,
  addVehicle,
  constraintOf,
  createTestOrg,
  DAY,
  refusal,
  shiftValues,
  STATION,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

describe("depot", () => {
  test("stores its location as a point in SRID 4326 and reads it back as [lng, lat]", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const created = await addDepot(tx, alpha.orgId);
      expect(created.location).toEqual(STATION);

      const [row] = await tx
        .select({
          location: depot.location,
          srid: sql<number>`ST_SRID(${depot.location})`,
          // Roundhay Park is about 5 km from the station.
          metres: sql<number>`ST_Distance(${depot.location}::geography,
            ST_SetSRID(ST_MakePoint(-1.4993, 53.836), 4326)::geography)::float8`,
        })
        .from(depot)
        .where(inOrg(depot.orgId, alpha.orgId));
      expect(row?.location).toEqual(STATION);
      expect(row?.srid).toBe(4326);
      expect(row?.metres).toBeGreaterThan(5000);
      expect(row?.metres).toBeLessThan(6000);
    });
  });

  test("an organisation has one depot, and another organisation can have its own", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      await addDepot(tx, alpha.orgId);

      const second = await refusal(tx, (t) => addDepot(t, alpha.orgId));
      expect(constraintOf(second)).toBe("depot_org_id_unique");
      expect((await addDepot(tx, beta.orgId)).orgId).toBe(beta.orgId);
    });
  });

  test("refuses a location that is not a finite point", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const refused = await refusal(tx, (t) => addDepot(t, alpha.orgId, [Number.NaN, 53.8]));
      expect(refused).toBeInstanceOf(RangeError);
    });
  });
});

describe("org scoping", () => {
  test("inOrg finds only the organisation's own drivers, vans and shifts", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const alphaShift = shiftValues(
        alpha.orgId,
        await addDriver(tx, alpha.orgId, "Alpha Driver"),
        await addVehicle(tx, alpha.orgId),
      );
      await tx.insert(shift).values(alphaShift);
      await tx
        .insert(shift)
        .values(
          shiftValues(
            beta.orgId,
            await addDriver(tx, beta.orgId, "Beta Driver"),
            await addVehicle(tx, beta.orgId),
          ),
        );

      const drivers = await tx.select().from(driver).where(inOrg(driver.orgId, alpha.orgId));
      expect(drivers.map((d) => d.name)).toEqual(["Alpha Driver"]);
      const vans = await tx.select().from(vehicle).where(inOrg(vehicle.orgId, alpha.orgId));
      expect(vans.map((v) => v.id)).toEqual([alphaShift.vehicleId]);
      const shifts = await tx
        .select()
        .from(shift)
        .where(inOrg(shift.orgId, alpha.orgId, eq(shift.day, DAY)));
      expect(shifts.map((s) => s.driverId)).toEqual([alphaShift.driverId]);
    });
  });

  test("a shift cannot use another organisation's driver or van", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const alphaDriver = await addDriver(tx, alpha.orgId);
      const alphaVan = await addVehicle(tx, alpha.orgId);
      const betaDriver = await addDriver(tx, beta.orgId);
      const betaVan = await addVehicle(tx, beta.orgId);

      const foreignDriver = await refusal(tx, (t) =>
        t.insert(shift).values(shiftValues(alpha.orgId, betaDriver, alphaVan)),
      );
      expect(constraintOf(foreignDriver)).toBe("shift_driver_fk");
      const foreignVan = await refusal(tx, (t) =>
        t.insert(shift).values(shiftValues(alpha.orgId, alphaDriver, betaVan)),
      );
      expect(constraintOf(foreignVan)).toBe("shift_vehicle_fk");
    });
  });

  test("a registration is unique within an organisation, not across them", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      await addVehicle(tx, alpha.orgId, "YB26 NLC");

      const repeated = await refusal(tx, (t) => addVehicle(t, alpha.orgId, "YB26 NLC"));
      expect(constraintOf(repeated)).toBe("vehicle_org_id_registration_unique");
      expect(await addVehicle(tx, beta.orgId, "YB26 NLC")).toBeString();
    });
  });

  test("deleting an organisation removes its whole fleet", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      await addDepot(tx, alpha.orgId);
      await tx
        .insert(shift)
        .values(
          shiftValues(
            alpha.orgId,
            await addDriver(tx, alpha.orgId),
            await addVehicle(tx, alpha.orgId),
          ),
        );

      await tx.delete(organization).where(eq(organization.id, alpha.orgId));
      for (const table of [depot, driver, vehicle, shift]) {
        expect(await tx.select().from(table).where(inOrg(table.orgId, alpha.orgId))).toEqual([]);
      }
    });
  });
});

describe("shift", () => {
  test("must end after it starts", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const values = shiftValues(
        alpha.orgId,
        await addDriver(tx, alpha.orgId),
        await addVehicle(tx, alpha.orgId),
      );
      const refused = await refusal(tx, (t) =>
        t.insert(shift).values({ ...values, endsAt: values.startsAt }),
      );
      expect(constraintOf(refused)).toBe("shift_ends_after_start_check");
    });
  });

  test("its day is the date in Leeds on which it starts", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const driverId = await addDriver(tx, alpha.orgId);
      const vehicleId = await addVehicle(tx, alpha.orgId);

      // 23:30 UTC on 1 July is 00:30 on 2 July in Leeds (BST).
      const summer = {
        ...shiftValues(alpha.orgId, driverId, vehicleId),
        startsAt: new Date("2026-07-01T23:30:00Z"),
        endsAt: new Date("2026-07-02T08:00:00Z"),
      };
      const wrongDay = await refusal(tx, (t) =>
        t.insert(shift).values({ ...summer, day: "2026-07-01" }),
      );
      expect(constraintOf(wrongDay)).toBe("shift_day_check");
      await tx.insert(shift).values({ ...summer, day: "2026-07-02" });
    });
  });

  test("a driver and a van each work at most one shift a day", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const driverId = await addDriver(tx, alpha.orgId, "First Driver");
      const vehicleId = await addVehicle(tx, alpha.orgId, "YB26 AAA");
      await tx.insert(shift).values(shiftValues(alpha.orgId, driverId, vehicleId));

      const otherVan = await addVehicle(tx, alpha.orgId, "YB26 BBB");
      const driverTwice = await refusal(tx, (t) =>
        t.insert(shift).values(shiftValues(alpha.orgId, driverId, otherVan)),
      );
      expect(constraintOf(driverTwice)).toBe("shift_driver_id_day_unique");

      const otherDriver = await addDriver(tx, alpha.orgId, "Second Driver");
      const vanTwice = await refusal(tx, (t) =>
        t.insert(shift).values(shiftValues(alpha.orgId, otherDriver, vehicleId)),
      );
      expect(constraintOf(vanTwice)).toBe("shift_vehicle_id_day_unique");
    });
  });
});

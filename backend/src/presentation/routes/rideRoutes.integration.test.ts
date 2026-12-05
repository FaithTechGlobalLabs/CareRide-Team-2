import type { Server } from "node:http";

import { listRidesResponseSchema } from "@careride/api-contracts/rides/ride-responses";
import jwt from "jsonwebtoken";
import { sql } from "kysely";
import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import {
  startPostgresTestDatabase,
  type PostgresTestDatabase,
} from "../../../test/postgresTestDatabase.js";
import { registerApi } from "../../api/routes.js";
import { ListOrganizationRidesUseCase } from "../../application/useCases/rides/listOrganizationRidesUseCase.js";
import { createHttpApp } from "../../create-http-app.js";
import { JwtTokenVerifier } from "../../infrastructure/authentication/jwtTokenVerifier.js";
import { Container } from "../../infrastructure/container.js";
import { RideQueries } from "../../infrastructure/persistence/queries/rideQueries.js";
import { RideRequestsRepository } from "../../infrastructure/persistence/repositories/rideRequestsRepository.js";
import { createRideListFixture } from "./rideRoutes.integration.fixtures.js";

const secret = "test-only-layered-rides-secret";
let testDatabase: PostgresTestDatabase;
let fixture: Awaited<ReturnType<typeof createRideListFixture>>;
let other: Awaited<ReturnType<typeof createRideListFixture>>;
let server: Server;
let origin: string;
const repository = new RideRequestsRepository();
beforeAll(async () => {
  testDatabase = await startPostgresTestDatabase();
  fixture = await createRideListFixture(testDatabase.database);
  other = await createRideListFixture(testDatabase.database);
  const app = createHttpApp(
    new Container({
      databaseClient: testDatabase.database,
      tokenVerifier: new JwtTokenVerifier(secret),
    })
  );
  registerApi(app, { databasePool: testDatabase.pool });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test server address");
  origin = `http://127.0.0.1:${address.port}`;
});
beforeEach(async () => {
  await sql`DELETE FROM ride_requests`.execute(testDatabase.database);
});
afterAll(async () => {
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  await testDatabase?.stop();
});
function token(
  kind = "staff",
  organizationId: unknown = fixture.organizationId,
  sub = kind === "staff" ? fixture.staffId : fixture.driverId
) {
  return jwt.sign({ sub, kind, organizationId }, secret);
}
function call(
  path = "/v2/rides",
  bearer: string | null = token(),
  method = "GET"
) {
  return fetch(origin + path, {
    method,
    headers: bearer === null ? {} : { Authorization: `Bearer ${bearer}` },
  });
}
async function callListRidesEndpoint(path = "/v2/rides") {
  const response = await call(path);
  expect(response.status).toBe(200);
  return listRidesResponseSchema.parse(await response.json()).rides;
}

async function waitForBlockedRideQuery(): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await sql<{ waiting: boolean }>`SELECT EXISTS (
      SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%ride_requests%' AND pid <> pg_backend_pid()
    ) AS waiting`.execute(testDatabase.database);
    if (result.rows[0]?.waiting) return;
  }
  throw new Error("The competing request never reached the row lock");
}
describe("mounted ride listing", () => {
  test("both URLs share organization-scoped expiry, mapping, and ordering", async () => {
    const expired = await fixture.createRide({
      pickup: new Date("2000-01-01"),
    });
    const future = await fixture.createRide();
    const foreign = await other.createRide({ pickup: new Date("2000-01-01") });
    const rides = await callListRidesEndpoint();
    expect(rides.map((ride) => ride.id)).toEqual([expired, future]);
    expect(rides[0]).toMatchObject({
      status: "timed_out",
      client_name: "Jamie Rider",
      driver_name: null,
      driver_phone: null,
      vehicle: null,
      accessibility_need_list: [],
    });
    expect(await callListRidesEndpoint("/rides")).toEqual(rides);
    expect(
      await testDatabase.database
        .selectFrom("ride_requests")
        .select("status")
        .where("id", "=", foreign)
        .executeTakeFirstOrThrow()
    ).toEqual({ status: "requested" });
  });
  test("preserves search/status semantics and driver phone with an empty first name", async () => {
    const accepted = await fixture.createRide({
      status: "approved",
      driverId: fixture.driverId,
    });
    await fixture.createRide();
    for (const status of ["accepted", "approved"]) {
      expect(
        (await callListRidesEndpoint(`/v2/rides?status=${status}`)).map(
          (ride) => ride.id
        )
      ).toEqual([accepted]);
    }
    expect(await callListRidesEndpoint("/v2/rides?status=unknown")).toEqual([]);
    expect(
      await callListRidesEndpoint("/v2/rides?status=accepted&status=requested")
    ).toEqual([]);
    expect(await callListRidesEndpoint("/v2/rides?q=not-present")).toEqual([]);
    expect(
      (await callListRidesEndpoint("/v2/rides?q=%20JAMIE%20")).length
    ).toBe(2);
    expect((await callListRidesEndpoint("/v2/rides?q=home")).length).toBe(2);
    expect((await callListRidesEndpoint("/v2/rides?q=clinic")).length).toBe(2);
    expect((await callListRidesEndpoint("/v2/rides?q=%25")).length).toBe(2);
    await testDatabase.database
      .updateTable("drivers")
      .set({ first_name: "" })
      .where("id", "=", fixture.driverId)
      .execute();
    try {
      expect(
        (await callListRidesEndpoint("/v2/rides?status=accepted"))[0]
      ).toMatchObject({
        driver_name: null,
        driver_phone: "555-0100",
        vehicle: { make: "Test", model: "Car", plate: "TEST", seats: 4 },
      });
    } finally {
      await testDatabase.database
        .updateTable("drivers")
        .set({ first_name: "Alex" })
        .where("id", "=", fixture.driverId)
        .execute();
    }
  });
  test("rejects unauthorized actors and invalid organizations before expiry", async () => {
    const expired = await fixture.createRide({
      pickup: new Date("2000-01-01"),
    });
    expect((await call("/v2/rides", null)).status).toBe(401);
    expect((await call("/v2/rides", "invalid")).status).toBe(401);
    expect((await call("/v2/rides", token("staff", "invalid"))).status).toBe(
      401
    );
    expect(
      (
        await call(
          "/v2/rides",
          jwt.sign({ sub: fixture.staffId, kind: "staff" }, secret)
        )
      ).status
    ).toBe(401);
    expect((await call("/v2/rides", token("driver"))).status).toBe(403);
    expect(
      (
        await testDatabase.database
          .selectFrom("ride_requests")
          .select("status")
          .where("id", "=", expired)
          .executeTakeFirstOrThrow()
      ).status
    ).toBe("requested");
  });
  test("skips inconsistent dispatch state without blocking other timeouts", async () => {
    const skipped = await fixture.createRide({
      pickup: new Date("2000-01-01"),
    });
    const expired = await fixture.createRide({
      pickup: new Date("2000-01-01"),
    });
    await testDatabase.database
      .insertInto("dispatches")
      .values({
        ride_request_id: skipped,
        driver_id: fixture.driverId,
        response: "accepted",
        responded_at: new Date(),
      })
      .execute();
    const rides = await callListRidesEndpoint();
    expect(rides.find((ride) => ride.id === skipped)?.status).toBe("requested");
    expect(rides.find((ride) => ride.id === expired)?.status).toBe("timed_out");
  });
  test("rolls back actual write failure and still returns stored statuses", async () => {
    await fixture.createRide({ pickup: new Date("2000-01-01") });
    await fixture.createRide({ pickup: new Date("2000-01-01") });
    await sql`CREATE FUNCTION reject_test_timeout() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'timed_out' THEN RAISE EXCEPTION 'test write failure'; END IF; RETURN NEW; END $$`.execute(
      testDatabase.database
    );
    await sql`CREATE TRIGGER reject_test_timeout BEFORE UPDATE ON ride_requests FOR EACH ROW EXECUTE FUNCTION reject_test_timeout()`.execute(
      testDatabase.database
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(
        (await callListRidesEndpoint()).map((ride) => ride.status)
      ).toEqual(["requested", "requested"]);
      expect(log).toHaveBeenCalledWith(
        "Ride expiry failed; returning stored ride statuses."
      );
    } finally {
      log.mockRestore();
      await sql`DROP TRIGGER reject_test_timeout ON ride_requests`.execute(
        testDatabase.database
      );
      await sql`DROP FUNCTION reject_test_timeout()`.execute(
        testDatabase.database
      );
    }
    expect(
      (await callListRidesEndpoint()).every(
        (ride) => ride.status === "timed_out"
      )
    ).toBe(true);
  });
});

describe("batched timeout persistence", () => {
  test("leaves assigned, terminal, and future rides unchanged", async () => {
    const pickup = new Date("2000-01-01");
    const accepted = await fixture.createRide({
      pickup,
      status: "approved",
      driverId: fixture.driverId,
    });
    const assigned = await fixture.createRide({
      pickup,
      driverId: fixture.driverId,
    });
    const cancelled = await fixture.createRide({ pickup, status: "cancelled" });
    const future = await fixture.createRide();
    const expired = await fixture.createRide({ pickup });
    const rides = await callListRidesEndpoint();
    const statuses = new Map(rides.map((ride) => [ride.id, ride.status]));
    expect(statuses.get(accepted)).toBe("accepted");
    expect(statuses.get(assigned)).toBe("requested");
    expect(statuses.get(cancelled)).toBe("cancelled");
    expect(statuses.get(future)).toBe("requested");
    expect(statuses.get(expired)).toBe("timed_out");
  });

  test("expiry rechecks a concurrent committed assignment after waiting for its root", async () => {
    const id = await fixture.createRide({ pickup: new Date("2000-01-01") });
    // Model an assignment writer that already owns the root and is committing.
    // The business eligibility decision is outside this persistence-protocol test.
    const transaction = await testDatabase.database
      .startTransaction()
      .execute();
    let committed = false;
    let listing: Promise<Response> | undefined;
    try {
      await repository.findForAcceptance(id, transaction);
      await transaction
        .updateTable("ride_requests")
        .set({ status: "approved", driver_id: fixture.driverId })
        .where("id", "=", id)
        .execute();
      await transaction
        .insertInto("dispatches")
        .values({
          ride_request_id: id,
          driver_id: fixture.driverId,
          response: "accepted",
          responded_at: new Date(),
        })
        .execute();
      listing = call();
      await waitForBlockedRideQuery();
      await transaction.commit().execute();
      committed = true;
      const response = await listing;
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        rides: [{ id, status: "accepted", driver_id: fixture.driverId }],
      });
      expect(
        (
          await testDatabase.database
            .selectFrom("ride_requests")
            .select("status")
            .where("id", "=", id)
            .executeTakeFirstOrThrow()
        ).status
      ).toBe("approved");
    } finally {
      if (!committed) await transaction.rollback().execute();
      await listing;
    }
  });

  test("committed expiry survives a later list-query failure", async () => {
    const id = await fixture.createRide({ pickup: new Date("2000-01-01") });
    const queries = new RideQueries(testDatabase.database);
    const read = vi
      .spyOn(queries, "listForOrganization")
      .mockRejectedValue(new Error("list failed"));
    const useCase = new ListOrganizationRidesUseCase(
      testDatabase.database,
      repository,
      queries
    );
    const result = await useCase.execute({
      actor: {
        id: fixture.staffId,
        kind: "staff",
        organizationId: fixture.organizationId,
      },
      status: "",
      searchText: "",
    });
    expect(result).toEqual({ kind: "failed", expiryFailed: false });
    expect(
      (
        await testDatabase.database
          .selectFrom("ride_requests")
          .select("status")
          .where("id", "=", id)
          .executeTakeFirstOrThrow()
      ).status
    ).toBe("timed_out");
    read.mockRestore();
  });
  test.each([1, 24])(
    "uses fixed query count and one write for %i rides",
    async (count) => {
      for (let index = 0; index < count; index++)
        await fixture.createRide({ pickup: new Date("2000-01-01") });
      const nodes: string[] = [];
      const database = testDatabase.database.withPlugin({
        transformQuery(args) {
          nodes.push(args.node.kind);
          return args.node;
        },
        async transformResult(args) {
          return args.result;
        },
      });
      await database.transaction().execute(async (transaction) => {
        const { cutoff, rides } =
          await repository.findTimeoutCandidatesForOrganization(
            fixture.organizationId,
            transaction
          );
        expect(rides).toHaveLength(count);
        await repository.saveTimeoutsForOrganization(
          fixture.organizationId,
          rides.filter((ride) => ride.expireIfDueAndUnclaimed(cutoff)),
          cutoff,
          transaction
        );
        const stored = await transaction
          .selectFrom("ride_requests")
          .select(["status", "updated_at"])
          .execute();
        expect(
          stored.every(
            (ride) =>
              ride.status === "timed_out" &&
              ride.updated_at.getTime() === cutoff.getTime()
          )
        ).toBe(true);
      });
      // Three expiry reads, one bulk update, and the verification read above.
      expect(nodes.filter((kind) => kind === "SelectQueryNode")).toHaveLength(
        4
      );
      expect(nodes.filter((kind) => kind === "UpdateQueryNode")).toHaveLength(
        1
      );
    }
  );
  test("handles the exact database cutoff and skips empty candidates", async () => {
    await testDatabase.database.transaction().execute(async (transaction) => {
      const id = await fixture.createRide();
      await transaction
        .updateTable("ride_requests")
        .set({
          requested_pickup_at: sql<Date>`date_trunc('milliseconds', now())`,
        })
        .where("id", "=", id)
        .execute();
      const { cutoff, rides } =
        await repository.findTimeoutCandidatesForOrganization(
          fixture.organizationId,
          transaction
        );
      expect(rides).toHaveLength(1);
      expect(rides[0]?.expireIfDueAndUnclaimed(cutoff)).toBe(true);
      await repository.saveTimeoutsForOrganization(
        fixture.organizationId,
        rides,
        cutoff,
        transaction
      );
    });
    await testDatabase.database.transaction().execute(async (transaction) => {
      expect(
        (
          await repository.findTimeoutCandidatesForOrganization(
            randomUUID(),
            transaction
          )
        ).rides
      ).toEqual([]);
      await repository.saveTimeoutsForOrganization(
        fixture.organizationId,
        [],
        new Date(),
        transaction
      );
    });
  });
  test("bulk guards prevent writes outside the authorized selection", async () => {
    const foreign = await other.createRide({ pickup: new Date("2000-01-01") });
    await testDatabase.database.transaction().execute(async (transaction) => {
      const { cutoff, rides } =
        await repository.findTimeoutCandidatesForOrganization(
          other.organizationId,
          transaction
        );
      rides.forEach((ride) => ride.expireIfDueAndUnclaimed(cutoff));
      await repository.saveTimeoutsForOrganization(
        fixture.organizationId,
        rides,
        cutoff,
        transaction
      );
    });
    expect(
      (
        await testDatabase.database
          .selectFrom("ride_requests")
          .select("status")
          .where("id", "=", foreign)
          .executeTakeFirstOrThrow()
      ).status
    ).toBe("requested");
  });
  test("two concurrent sweeps are safe and idempotent", async () => {
    await fixture.createRide({ pickup: new Date("2000-01-01") });
    const useCase = new ListOrganizationRidesUseCase(
      testDatabase.database,
      repository,
      new RideQueries(testDatabase.database)
    );
    const input = {
      actor: {
        id: fixture.staffId,
        kind: "staff" as const,
        organizationId: fixture.organizationId,
      },
      status: "",
      searchText: "",
    };
    const results = await Promise.all([
      useCase.execute(input),
      useCase.execute(input),
    ]);
    expect(
      results.every(
        (result) =>
          result.kind === "listed" &&
          !result.expiryFailed &&
          result.rides[0]?.status === "timed_out"
      )
    ).toBe(true);
  });
});

describe("newly mounted V2 acceptance", () => {
  test("acceptance waits for expiry, then rejects without creating a dispatch", async () => {
    const id = await fixture.createRide({ pickup: new Date("2000-01-01") });
    const transaction = await testDatabase.database
      .startTransaction()
      .execute();
    let committed = false;
    let acceptance: Promise<Response> | undefined;
    try {
      const { cutoff, rides } =
        await repository.findTimeoutCandidatesForOrganization(
          fixture.organizationId,
          transaction
        );
      rides.forEach((ride) => ride.expireIfDueAndUnclaimed(cutoff));
      acceptance = call(`/v2/rides/${id}/accept`, token("driver"), "POST");
      await waitForBlockedRideQuery();
      await repository.saveTimeoutsForOrganization(
        fixture.organizationId,
        rides,
        cutoff,
        transaction
      );
      await transaction.commit().execute();
      committed = true;
      expect((await acceptance).status).toBe(409);
      expect(
        await testDatabase.database
          .selectFrom("dispatches")
          .select("id")
          .where("ride_request_id", "=", id)
          .execute()
      ).toEqual([]);
      expect(
        (
          await testDatabase.database
            .selectFrom("ride_requests")
            .select("status")
            .where("id", "=", id)
            .executeTakeFirstOrThrow()
        ).status
      ).toBe("timed_out");
    } finally {
      if (!committed) await transaction.rollback().execute();
      await acceptance;
    }
  });
  test("accepts eligible rides and preserves rejection behavior", async () => {
    const id = await fixture.createRide();
    const response = await call(
      `/v2/rides/${id}/accept`,
      token("driver"),
      "POST"
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ride: { id, status: "accepted", driver_id: fixture.driverId },
    });
    expect(
      (await call(`/v2/rides/${id}/accept`, token("driver"), "POST")).status
    ).toBe(409);
    expect((await call(`/v2/rides/${id}/accept`, token(), "POST")).status).toBe(
      403
    );
    expect(
      (await call(`/v2/rides/${randomUUID()}/accept`, token("driver"), "POST"))
        .status
    ).toBe(404);
  });
  test("concurrent V2 claims create exactly one accepted dispatch", async () => {
    const id = await fixture.createRide();
    const responses = await Promise.all([
      call(`/v2/rides/${id}/accept`, token("driver"), "POST"),
      call(`/v2/rides/${id}/accept`, token("driver"), "POST"),
    ]);
    expect(
      responses
        .map((response) => response.status)
        .toSorted((left, right) => left - right)
    ).toEqual([200, 409]);
    expect(
      await testDatabase.database
        .selectFrom("dispatches")
        .select("id")
        .where("ride_request_id", "=", id)
        .where("response", "=", "accepted")
        .execute()
    ).toHaveLength(1);
  });
});

describe("mounted assigned-driver ride listing", () => {
  test("returns only the authenticated driver's rides across organizations, ordered and mapped", async () => {
    const later = await fixture.createRide({
      status: "approved",
      driverId: fixture.driverId,
    });
    const earlier = await other.createRide({
      status: "approved",
      driverId: fixture.driverId,
      pickup: new Date("2034-01-16T10:00:00Z"),
    });
    await other.createRide({ status: "approved", driverId: other.driverId });
    const overdue = await fixture.createRide({
      pickup: new Date("2000-01-01"),
    });
    const response = await call(
      "/drivers/me/rides?driverId=" +
        other.driverId +
        "&status=requested&q=missing",
      token("driver")
    );
    expect(response.status).toBe(200);
    const rides = listRidesResponseSchema.parse(await response.json()).rides;
    expect(rides.map((ride) => ride.id)).toEqual([earlier, later]);
    expect(rides[0]).toMatchObject({
      organization_id: other.organizationId,
      driver_id: fixture.driverId,
      status: "accepted",
      client_name: "Jamie Rider",
      driver_name: "Alex Driver",
      driver_phone: "555-0100",
      vehicle: { make: "Test", model: "Car", plate: "TEST", seats: 4 },
      requested_pickup_at: "2034-01-16T10:00:00.000Z",
    });
    expect(
      await testDatabase.database
        .selectFrom("ride_requests")
        .select("status")
        .where("id", "=", overdue)
        .executeTakeFirstOrThrow()
    ).toEqual({ status: "requested" });
  });

  test("includes historical statuses and supports missing vehicles", async () => {
    const rideId = await fixture.createRide({
      status: "approved",
      driverId: fixture.driverId,
    });
    await testDatabase.database
      .updateTable("ride_requests")
      .set({ status: "completed" })
      .where("id", "=", rideId)
      .execute();
    const noVehicleRide = await fixture.createRide({
      status: "approved",
      driverId: other.driverId,
    });
    await testDatabase.database
      .deleteFrom("vehicles")
      .where("driver_id", "=", other.driverId)
      .execute();
    const response = await call("/drivers/me/rides", token("driver"));
    expect(response.status).toBe(200);
    expect(
      listRidesResponseSchema.parse(await response.json()).rides
    ).toMatchObject([{ id: rideId, status: "completed" }]);
    const otherResponse = await call(
      "/drivers/me/rides",
      token("driver", other.organizationId, other.driverId)
    );
    expect(otherResponse.status).toBe(200);
    expect(
      listRidesResponseSchema.parse(await otherResponse.json()).rides
    ).toMatchObject([{ id: noVehicleRide, vehicle: null }]);
  });

  test("returns an empty list and rejects staff", async () => {
    const response = await call("/drivers/me/rides", token("driver"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rides: [] });
    const forbidden = await call("/drivers/me/rides");
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({
      message: "This account cannot open that page.",
    });
  });
});

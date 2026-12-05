import { describe, expect, test, vi } from "vitest";

import type {
  DatabaseTransaction,
  TransactionalDatabase,
} from "../../ports/database.js";
import type { IRideQueries } from "../../ports/rideQueries.js";
import type { IRideRequestsRepository } from "../../ports/rideRequestsRepository.js";
import type { AuthenticatedActor } from "../../ports/tokenVerifier.js";

import { createRideRequest } from "../../../domain/rides/rideRequest.fixtures.js";
import { AcceptedDispatch } from "../../../domain/rides/rideRequest.js";
import { ListOrganizationRidesUseCase } from "./listOrganizationRidesUseCase.js";

const cutoff = new Date("2030-01-01T00:00:00Z");
const actor: AuthenticatedActor = {
  id: "staff",
  kind: "staff",
  organizationId: "org",
};
function createTestContext() {
  const events: string[] = [];
  // The use case forwards this opaque handle; no SQL runs in this test.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const transaction = {} as DatabaseTransaction;
  // Kysely builder internals are intentionally omitted from this test double.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const databaseClient = {
    transaction: () => ({
      execute: async (run: (tx: DatabaseTransaction) => Promise<void>) => {
        try {
          await run(transaction);
          events.push("commit");
        } catch (error) {
          events.push("rollback");
          throw error;
        }
      },
    }),
  } as unknown as TransactionalDatabase;
  const rideRequestsRepository = {
    findTimeoutCandidatesForOrganization: vi
      .fn<IRideRequestsRepository["findTimeoutCandidatesForOrganization"]>()
      .mockResolvedValue({ cutoff, rides: [createRideRequest()] }),
    saveTimeoutsForOrganization: vi
      .fn<IRideRequestsRepository["saveTimeoutsForOrganization"]>()
      .mockImplementation(async () => {
        events.push("save");
      }),
    findForAcceptance: vi.fn(),
    saveTimeout: vi.fn(),
    saveAcceptance: vi.fn(),
  };
  const rideQueries = {
    listForDriver: vi.fn<IRideQueries["listForDriver"]>(),
    listForOrganization: vi
      .fn<IRideQueries["listForOrganization"]>()
      .mockImplementation(async () => {
        events.push("list");
        return [];
      }),
    getDetails: vi.fn(),
    getNotificationContext: vi.fn(),
  };
  const useCase = new ListOrganizationRidesUseCase(
    databaseClient,
    rideRequestsRepository,
    rideQueries
  );
  const input = { actor, status: "accepted", searchText: "rider" };
  return {
    useCase,
    input,
    events,
    transaction,
    rideRequestsRepository,
    rideQueries,
  };
}
describe("ListOrganizationRidesUseCase", () => {
  test("authorizes before all database work", async () => {
    const h = createTestContext();
    expect(
      await h.useCase.execute({
        ...h.input,
        actor: { id: "driver", kind: "driver" },
      })
    ).toEqual({ kind: "forbidden" });
    expect(
      h.rideRequestsRepository.findTimeoutCandidatesForOrganization
    ).not.toHaveBeenCalled();
    expect(h.rideQueries.listForOrganization).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });
  test("commits one batch of domain-selected rides before the scoped list read", async () => {
    const h = createTestContext();
    const eligible = createRideRequest();
    const inconsistent = createRideRequest({
      id: "inconsistent",
      acceptedDispatch: new AcceptedDispatch("driver", cutoff),
    });
    h.rideRequestsRepository.findTimeoutCandidatesForOrganization.mockResolvedValue(
      { cutoff, rides: [eligible, inconsistent] }
    );
    expect(await h.useCase.execute(h.input)).toEqual({
      kind: "listed",
      rides: [],
      expiryFailed: false,
    });
    expect(
      h.rideRequestsRepository.findTimeoutCandidatesForOrganization
    ).toHaveBeenCalledExactlyOnceWith("org", h.transaction);
    expect(
      h.rideRequestsRepository.saveTimeoutsForOrganization
    ).toHaveBeenCalledExactlyOnceWith("org", [eligible], cutoff, h.transaction);
    expect(inconsistent.status).toBe("requested");
    expect(h.events).toEqual(["save", "commit", "list"]);
    expect(h.rideQueries.listForOrganization).toHaveBeenCalledExactlyOnceWith({
      organizationId: "org",
      status: "accepted",
      searchText: "rider",
    });
  });
  test.each([
    { rides: [] },
    {
      rides: [createRideRequest({ requestedPickupAt: new Date("2031-01-01") })],
    },
  ])("does not write an empty transition set", async ({ rides }) => {
    const h = createTestContext();
    h.rideRequestsRepository.findTimeoutCandidatesForOrganization.mockResolvedValue(
      { cutoff, rides }
    );
    await h.useCase.execute(h.input);
    expect(
      h.rideRequestsRepository.saveTimeoutsForOrganization
    ).not.toHaveBeenCalled();
    expect(h.events).toEqual(["commit", "list"]);
  });
  test.each([
    "findTimeoutCandidatesForOrganization",
    "saveTimeoutsForOrganization",
  ] as const)("rolls back %s failure before reading", async (method) => {
    const h = createTestContext();
    h.rideRequestsRepository[method].mockRejectedValue(
      new Error("database error with sensitive detail")
    );
    expect(await h.useCase.execute(h.input)).toEqual({
      kind: "listed",
      rides: [],
      expiryFailed: true,
    });
    expect(h.events).toEqual(["rollback", "list"]);
  });
  test("does not undo committed expiry when listing fails", async () => {
    const h = createTestContext();
    h.rideQueries.listForOrganization.mockRejectedValue(
      new Error("list failed")
    );
    expect(await h.useCase.execute(h.input)).toEqual({
      kind: "failed",
      expiryFailed: false,
    });
    expect(h.events).toEqual(["save", "commit"]);
  });
});

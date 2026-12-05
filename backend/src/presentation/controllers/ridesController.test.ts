import { afterEach, expect, test, vi } from "vitest";

import type { AuthenticatedActor } from "../../application/ports/tokenVerifier.js";
import type { IListDriverRidesUseCase } from "../../application/useCases/rides/listDriverRidesUseCase.js";
import type { IListOrganizationRidesUseCase } from "../../application/useCases/rides/listOrganizationRidesUseCase.js";

import { RidesController } from "./ridesController.js";

afterEach(() => vi.restoreAllMocks());
const actor: AuthenticatedActor = {
  id: "staff",
  kind: "staff",
  organizationId: "org",
};

function createTestContext() {
  const execute = vi
    .fn<IListOrganizationRidesUseCase["execute"]>()
    .mockResolvedValue({ kind: "listed", rides: [], expiryFailed: false });
  const listDriverRides = vi
    .fn<IListDriverRidesUseCase["execute"]>()
    .mockResolvedValue({ kind: "listed", rides: [] });
  const controller = new RidesController(
    { acceptRide: vi.fn() },
    { execute },
    { execute: listDriverRides }
  );
  return { controller, execute, listDriverRides };
}
test.each([
  { query: {}, status: "", searchText: "" },
  {
    query: { status: ["accepted", "requested"], q: ["Jamie", "RIDER"] },
    status: "accepted,requested",
    searchText: "jamie,rider",
  },
  {
    query: { status: { nested: "accepted" }, q: { nested: "RIDER" } },
    status: "[object Object]",
    searchText: "[object object]",
  },
  {
    query: {
      status: " APPROVED ",
      q: "  CLINIC  ",
      organizationId: "untrusted",
    },
    status: " APPROVED ",
    searchText: "clinic",
  },
])(
  "preserves query coercion and only uses actor organization: $query",
  async ({ query, status, searchText }) => {
    const h = createTestContext();
    expect(await h.controller.listRides({ actor, query })).toEqual({
      status: 200,
      body: { rides: [] },
    });
    expect(h.execute).toHaveBeenCalledExactlyOnceWith({
      actor: { id: "staff", kind: "staff", organizationId: "org" },
      status,
      searchText,
    });
  }
);
test("logs expiry failure without changing the successful envelope", async () => {
  const h = createTestContext();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  h.execute.mockResolvedValue({
    kind: "listed",
    rides: [],
    expiryFailed: true,
  });
  expect(await h.controller.listRides({ actor, query: {} })).toEqual({
    status: 200,
    body: { rides: [] },
  });
  expect(log).toHaveBeenCalled();
});
test("maps read failures to the generic error and still logs expiry failure", async () => {
  const h = createTestContext();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  h.execute.mockResolvedValue({ kind: "failed", expiryFailed: true });
  expect(await h.controller.listRides({ actor, query: {} })).toEqual({
    status: 500,
    body: { message: "Something went wrong. Please try again." },
  });
  expect(log).toHaveBeenCalledTimes(2);
});

test("driver list passes the actor and returns the list envelope", async () => {
  const h = createTestContext();
  const driver: AuthenticatedActor = { id: "driver", kind: "driver" };
  expect(await h.controller.listDriverRides({ actor: driver })).toEqual({
    status: 200,
    body: { rides: [] },
  });
  expect(h.listDriverRides).toHaveBeenCalledExactlyOnceWith({ actor: driver });
  expect(h.execute).not.toHaveBeenCalled();
});

test("driver list maps forbidden to 403", async () => {
  const h = createTestContext();
  h.listDriverRides.mockResolvedValue({ kind: "forbidden" });
  expect(await h.controller.listDriverRides({ actor })).toEqual({
    status: 403,
    body: { message: "This account cannot open that page." },
  });
});

test("driver list sanitizes unexpected failures", async () => {
  const h = createTestContext();
  h.listDriverRides.mockRejectedValue(new Error("sensitive SQL details"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await h.controller.listDriverRides({ actor })).toEqual({
    status: 500,
    body: { message: "Something went wrong. Please try again." },
  });
  expect(log).toHaveBeenCalledExactlyOnceWith("List driver rides failed", {
    name: "Error",
  });
});

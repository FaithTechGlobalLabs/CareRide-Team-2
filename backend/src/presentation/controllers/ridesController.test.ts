import { afterEach, expect, test, vi } from "vitest";

import type { AuthenticatedActor } from "../../application/ports/tokenVerifier.js";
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
  const controller = new RidesController({ acceptRide: vi.fn() }, { execute });
  return { controller, execute };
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

import { expect, test, vi } from "vitest";

import type { IRideQueries } from "../../ports/rideQueries.js";

import { ListDriverRidesUseCase } from "./listDriverRidesUseCase.js";

function createTestContext() {
  const rideQueries = {
    listForDriver: vi.fn<IRideQueries["listForDriver"]>().mockResolvedValue([]),
    listForOrganization: vi.fn<IRideQueries["listForOrganization"]>(),
    getDetails: vi.fn<IRideQueries["getDetails"]>(),
    getNotificationContext: vi.fn<IRideQueries["getNotificationContext"]>(),
  };
  return { rideQueries, useCase: new ListDriverRidesUseCase(rideQueries) };
}

test("uses the authenticated driver's identity", async () => {
  const { rideQueries, useCase } = createTestContext();
  const result = await useCase.execute({
    actor: { id: "driver", kind: "driver" },
  });
  expect(result).toEqual({ kind: "listed", rides: [] });
  expect(rideQueries.listForDriver).toHaveBeenCalledExactlyOnceWith("driver");
  expect(rideQueries.listForOrganization).not.toHaveBeenCalled();
});

test("denies staff before retrieving rides", async () => {
  const { rideQueries, useCase } = createTestContext();
  expect(
    await useCase.execute({
      actor: { id: "staff", kind: "staff", organizationId: "org" },
    })
  ).toEqual({ kind: "forbidden" });
  expect(rideQueries.listForDriver).not.toHaveBeenCalled();
});

test("propagates query failures for presentation to sanitize", async () => {
  const { rideQueries, useCase } = createTestContext();
  const error = new Error("database details");
  rideQueries.listForDriver.mockRejectedValue(error);
  await expect(
    useCase.execute({ actor: { id: "driver", kind: "driver" } })
  ).rejects.toBe(error);
});

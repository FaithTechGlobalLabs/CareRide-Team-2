import { describe, expect, test } from "vitest";

import { createRideRequest } from "./rideRequest.fixtures.js";
import { AcceptedDispatch, type RideRequestState } from "./rideRequest.js";

const cutoff = new Date("2030-01-01T00:00:00Z");
describe("RideRequest.expireIfDueAndUnclaimed", () => {
  test.each([cutoff, new Date(cutoff.getTime() - 1)])(
    "expires at or before the cutoff: %s",
    (pickup) => {
      const ride = createRideRequest({ requestedPickupAt: pickup });
      expect(ride.expireIfDueAndUnclaimed(cutoff)).toBe(true);
      expect(ride.status).toBe("timed_out");
      expect(ride.expireIfDueAndUnclaimed(cutoff)).toBe(false);
    }
  );
  test.each<Partial<RideRequestState>>([
    { requestedPickupAt: new Date(cutoff.getTime() + 1) },
    { status: "accepted" },
    { status: "in_progress" },
    { status: "completed" },
    { status: "cancelled" },
    { status: "no_show" },
    { status: "timed_out" },
    { driverId: "driver-1" },
    { acceptedDispatch: new AcceptedDispatch("driver-1", cutoff) },
  ])("leaves non-expirable state unchanged: %j", (state) => {
    const ride = createRideRequest(state);
    const status = ride.status;
    expect(ride.expireIfDueAndUnclaimed(cutoff)).toBe(false);
    expect(ride.status).toBe(status);
    expect(ride.driverId).toBe(state.driverId ?? null);
    expect(ride.acceptedDispatch).toBe(state.acceptedDispatch ?? null);
  });
});

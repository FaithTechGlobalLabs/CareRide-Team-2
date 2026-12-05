import { RideRequest, type RideRequestState } from "./rideRequest.js";

export function createRideRequest(
  overrides: Partial<RideRequestState> = {}
): RideRequest {
  return new RideRequest({
    id: "ride-1",
    status: "requested",
    driverId: null,
    requestedPickupAt: new Date("2030-01-01T00:00:00Z"),
    passengerCount: 1,
    accessibilityNeeds: [],
    acceptedDispatch: null,
    ...overrides,
  });
}

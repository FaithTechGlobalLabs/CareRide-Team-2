/**
 * The controller has one main job - go between HTTP, and my backend application.
 * It should:
 * - Validate and sanitize input,
 * - Call the appropriate service, which will provide an interface for actions coordinating operations on aggregates/entities,
 * - Format the response by delegating to a response mapper or serializer,,
 * - Handle errors related to HTTP.
 * It should not handle business logic, database access.
 */

import type {
  AcceptRideErrorResponse,
  AcceptRideResponse,
  ListRidesResponse,
  ListRidesErrorResponse,
} from "@careride/api-contracts/rides/ride-responses";

import {
  acceptRideParamsSchema,
  acceptRideRequestSchema,
  listRidesQuerySchema,
} from "@careride/api-contracts/rides/ride-requests";

import type { AuthenticatedActor } from "../../application/ports/tokenVerifier.js";
import type { IRideRequestsService } from "../../application/services/rideRequests/rideRequestsService.js";
import type { IListDriverRidesUseCase } from "../../application/useCases/rides/listDriverRidesUseCase.js";
import type { IListOrganizationRidesUseCase } from "../../application/useCases/rides/listOrganizationRidesUseCase.js";

import { toRideResponse } from "../mappers/rideResponseMapper.js";

export interface AcceptRideHttpRequest {
  actor: AuthenticatedActor;
  params: unknown;
  body?: unknown;
}

export type AcceptRideHttpResponse =
  | { status: 200; body: AcceptRideResponse }
  | { status: 403 | 404 | 409 | 500; body: AcceptRideErrorResponse };

export interface ListRidesHttpRequest {
  actor: AuthenticatedActor;
  query: unknown;
}
export type ListRidesHttpResponse =
  | { status: 200; body: ListRidesResponse }
  | { status: 403 | 500; body: ListRidesErrorResponse };

export class RidesController {
  constructor(
    private readonly rideRequestsService: IRideRequestsService,
    private readonly listOrganizationRidesUseCase: IListOrganizationRidesUseCase,
    private readonly listDriverRidesUseCase: IListDriverRidesUseCase
  ) {}

  async listDriverRides(request: {
    actor: AuthenticatedActor;
  }): Promise<ListRidesHttpResponse> {
    try {
      const result = await this.listDriverRidesUseCase.execute({
        actor: request.actor,
      });
      if (result.kind === "forbidden") {
        return {
          status: 403,
          body: { message: "This account cannot open that page." },
        };
      }
      return { status: 200, body: { rides: result.rides.map(toRideResponse) } };
    } catch (error) {
      console.error("List driver rides failed", {
        name: error instanceof Error ? error.name : "Error",
      });
      return {
        status: 500,
        body: { message: "Something went wrong. Please try again." },
      };
    }
  }

  async listRides(
    request: ListRidesHttpRequest
  ): Promise<ListRidesHttpResponse> {
    try {
      const query = listRidesQuerySchema.parse(request.query);
      const result = await this.listOrganizationRidesUseCase.execute({
        actor: request.actor,
        status: query.status,
        searchText: query.q,
      });
      if (result.kind === "forbidden")
        return {
          status: 403,
          body: { message: "This account cannot open that page." },
        };
      if (result.expiryFailed)
        console.error("Ride expiry failed; returning stored ride statuses.");
      if (result.kind === "failed") {
        console.error("List rides failed");
        return {
          status: 500,
          body: { message: "Something went wrong. Please try again." },
        };
      }
      return { status: 200, body: { rides: result.rides.map(toRideResponse) } };
    } catch (error) {
      console.error("List rides failed", {
        name: error instanceof Error ? error.name : "Error",
      });
      return {
        status: 500,
        body: { message: "Something went wrong. Please try again." },
      };
    }
  }

  // Every member of the service's result union returns in the exhaustive switch.
  // oxlint-disable-next-line typescript/consistent-return
  async acceptRide(
    request: AcceptRideHttpRequest
  ): Promise<AcceptRideHttpResponse> {
    try {
      const params = acceptRideParamsSchema.parse(request.params);
      acceptRideRequestSchema.parse(request.body); // Optional body is deliberately ignored.
      const result = await this.rideRequestsService.acceptRide({
        rideId: params.id,
        actor: request.actor,
      });
      switch (result.kind) {
        case "accepted":
          return {
            status: 200,
            body: { ride: result.ride ? toRideResponse(result.ride) : null },
          };
        case "notFound":
          return { status: 404, body: { message: "Ride not found." } };
        case "alreadyAssigned":
          return { status: 409, body: { message: "Already assigned" } };
        case "timedOut":
          return { status: 409, body: { message: "This ride timed out." } };
        case "notEligible":
          return {
            status: 403,
            body: { message: "You are not eligible for this ride." },
          };
        case "forbidden":
          return {
            status: 403,
            body: { message: "This account cannot open that page." },
          };
      }
    } catch (error) {
      console.error("Accept ride failed", {
        name: error instanceof Error ? error.name : "Error",
      });
      return {
        status: 500,
        body: { message: "Something went wrong. Please try again." },
      };
    }
  }
}

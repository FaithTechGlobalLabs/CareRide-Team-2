import type { TransactionalDatabase } from "../../ports/database.js";
import type { IRideQueries, RideDetails } from "../../ports/rideQueries.js";
import type { IRideRequestsRepository } from "../../ports/rideRequestsRepository.js";
import type { AuthenticatedActor } from "../../ports/tokenVerifier.js";

export interface ListOrganizationRidesInput {
  actor: AuthenticatedActor;
  status: string;
  searchText: string;
}

export type ListOrganizationRidesResult =
  | { kind: "forbidden" }
  | { kind: "failed"; expiryFailed: boolean }
  | {
      kind: "listed";
      rides: RideDetails[];
      expiryFailed: boolean;
    };

export interface IListOrganizationRidesUseCase {
  execute(
    input: ListOrganizationRidesInput
  ): Promise<ListOrganizationRidesResult>;
}

export class ListOrganizationRidesUseCase implements IListOrganizationRidesUseCase {
  constructor(
    private readonly databaseClient: TransactionalDatabase,
    private readonly rideRequestsRepository: IRideRequestsRepository,
    private readonly rideQueries: IRideQueries
  ) {}

  /**
   * Attempts to expire eligible, unassigned rides in the staff member's organization
   * whose pickup time has passed, then returns that organization's filtered ride list.
   * Expiry commits before listing; if it fails, expiry rolls back and listing still proceeds.
   */
  async execute(
    input: ListOrganizationRidesInput
  ): Promise<ListOrganizationRidesResult> {
    if (input.actor.kind !== "staff" || !input.actor.organizationId) {
      return { kind: "forbidden" };
    }
    const organizationId = input.actor.organizationId;
    let expiryFailed = false;
    try {
      // Application coordination keeps ride rows locked while checking existing driver
      // acceptances and saving timeout (expired rides) transitions.
      // Explicit Kysely transaction wrapping is a deliberate exception to clean architecture layering;
      // it makes this lifetime visible here. The cost is minor with LLMs - replacing Kysely
      // removes the transaction wrapper, transaction-aware ports and adapters;
      // most use-case coordination logic remains.
      // See [ADR 0001: Deliberate exception: Kysely transaction coordination](../../../../../docs/adr/0001-clean-architecture-aggregates-and-transactions.md#deliberate-exception-kysely-transaction-coordination).
      await this.databaseClient.transaction().execute(async (transaction) => {
        const { cutoff, rides } =
          await this.rideRequestsRepository.findTimeoutCandidatesForOrganization(
            organizationId,
            transaction
          );
        const timedOutRides = rides.filter((ride) =>
          ride.expireIfDueAndUnclaimed(cutoff)
        );
        if (timedOutRides.length > 0) {
          await this.rideRequestsRepository.saveTimeoutsForOrganization(
            organizationId,
            timedOutRides,
            cutoff,
            transaction
          );
        }
      });
    } catch {
      // Kysely has completed rollback before control reaches this fallback.
      // Presentation logs the sanitized outcome without exposing DB errors in JSON.
      expiryFailed = true;
    }
    try {
      const rides = await this.rideQueries.listForOrganization({
        organizationId,
        status: input.status,
        searchText: input.searchText,
      });
      return {
        kind: "listed",
        expiryFailed,
        rides,
      };
    } catch {
      return { kind: "failed", expiryFailed };
    }
  }
}

import type { IRideQueries, RideDetails } from "../../ports/rideQueries.js";
import type { AuthenticatedActor } from "../../ports/tokenVerifier.js";

export interface ListDriverRidesInput {
  actor: AuthenticatedActor;
}

export type ListDriverRidesResult =
  | { kind: "forbidden" }
  | { kind: "listed"; rides: RideDetails[] };

export interface IListDriverRidesUseCase {
  execute(input: ListDriverRidesInput): Promise<ListDriverRidesResult>;
}

export class ListDriverRidesUseCase implements IListDriverRidesUseCase {
  constructor(private readonly rideQueries: IRideQueries) {}

  async execute(input: ListDriverRidesInput): Promise<ListDriverRidesResult> {
    if (input.actor.kind !== "driver") return { kind: "forbidden" };
    const rides = await this.rideQueries.listForDriver(input.actor.id);
    return { kind: "listed", rides };
  }
}

import type { IClock } from "../application/ports/clock.js";
import type { IDriverEligibilityQuery } from "../application/ports/driverEligibilityQuery.js";
import type { INotificationsRepository } from "../application/ports/notificationsRepository.js";
import type { IRideQueries } from "../application/ports/rideQueries.js";
import type { IRideRequestsRepository } from "../application/ports/rideRequestsRepository.js";
import type { ITokenVerifier } from "../application/ports/tokenVerifier.js";
import type { AuthenticatedHandler } from "../presentation/middleware/authenticate.js";
import type { DatabaseClient } from "./persistence/databaseClient.js";

import {
  RideRequestsService,
  type IRideRequestsService,
} from "../application/services/rideRequests/rideRequestsService.js";
import {
  ListDriverRidesUseCase,
  type IListDriverRidesUseCase,
} from "../application/useCases/rides/listDriverRidesUseCase.js";
import {
  ListOrganizationRidesUseCase,
  type IListOrganizationRidesUseCase,
} from "../application/useCases/rides/listOrganizationRidesUseCase.js";
import { RideAcceptancePolicy } from "../domain/rides/rideAcceptancePolicy.js";
import { RidesController } from "../presentation/controllers/ridesController.js";
import { createAuthenticationMiddleware } from "../presentation/middleware/authenticate.js";
import { JwtTokenVerifier } from "./authentication/jwtTokenVerifier.js";
import { databaseClient as defaultDatabaseClient } from "./persistence/databaseClient.js";
import { DriverEligibilityQuery } from "./persistence/queries/driverEligibilityQuery.js";
import { RideQueries } from "./persistence/queries/rideQueries.js";
import { NotificationsRepository } from "./persistence/repositories/notificationsRepository.js";
import { RideRequestsRepository } from "./persistence/repositories/rideRequestsRepository.js";
import { SystemClock } from "./systemClock.js";

export class Container {
  private readonly ridesController: RidesController;
  private readonly rideRequestsService: IRideRequestsService;
  private readonly rideRequestsRepository: IRideRequestsRepository;
  private readonly rideQueries: IRideQueries;
  private readonly driverEligibilityQuery?: IDriverEligibilityQuery;
  private readonly notificationsRepository?: INotificationsRepository;
  private readonly clock?: IClock;
  private readonly rideAcceptancePolicy?: RideAcceptancePolicy;
  private readonly tokenVerifier: ITokenVerifier;
  private readonly authenticationMiddleware: AuthenticatedHandler;
  private readonly listDriverRidesUseCase: IListDriverRidesUseCase;
  private readonly listOrganizationRidesUseCase: IListOrganizationRidesUseCase;

  constructor({
    ridesController,
    rideRequestsService,
    listOrganizationRidesUseCase,
    listDriverRidesUseCase,
    databaseClient = defaultDatabaseClient,
    rideRequestsRepository,
    driverEligibilityQuery,
    notificationsRepository,
    rideQueries,
    clock,
    tokenVerifier,
    authenticationMiddleware,
  }: {
    ridesController?: RidesController;
    rideRequestsService?: IRideRequestsService;
    listDriverRidesUseCase?: IListDriverRidesUseCase;
    listOrganizationRidesUseCase?: IListOrganizationRidesUseCase;
    databaseClient?: DatabaseClient;
    rideRequestsRepository?: IRideRequestsRepository;
    driverEligibilityQuery?: IDriverEligibilityQuery;
    notificationsRepository?: INotificationsRepository;
    rideQueries?: IRideQueries;
    clock?: IClock;
    tokenVerifier?: ITokenVerifier;
    authenticationMiddleware?: AuthenticatedHandler;
  } = {}) {
    this.rideRequestsRepository =
      rideRequestsRepository ?? new RideRequestsRepository();
    this.rideQueries = rideQueries ?? new RideQueries(databaseClient);
    if (rideRequestsService) {
      this.rideRequestsService = rideRequestsService;
    } else {
      this.driverEligibilityQuery =
        driverEligibilityQuery ?? new DriverEligibilityQuery();
      this.notificationsRepository =
        notificationsRepository ?? new NotificationsRepository();
      this.clock = clock ?? new SystemClock();
      this.rideAcceptancePolicy = new RideAcceptancePolicy();
      this.rideRequestsService = new RideRequestsService(
        databaseClient,
        this.rideRequestsRepository,
        this.driverEligibilityQuery,
        this.notificationsRepository,
        this.rideQueries,
        this.clock,
        this.rideAcceptancePolicy
      );
    }
    this.tokenVerifier =
      tokenVerifier ??
      new JwtTokenVerifier(process.env.JWT_SECRET || "careride-dev-secret");
    this.authenticationMiddleware =
      authenticationMiddleware ??
      createAuthenticationMiddleware(this.tokenVerifier);
    this.listOrganizationRidesUseCase =
      listOrganizationRidesUseCase ??
      new ListOrganizationRidesUseCase(
        databaseClient,
        this.rideRequestsRepository,
        this.rideQueries
      );
    this.listDriverRidesUseCase =
      listDriverRidesUseCase ?? new ListDriverRidesUseCase(this.rideQueries);
    this.ridesController =
      ridesController ??
      new RidesController(
        this.rideRequestsService,
        this.listOrganizationRidesUseCase,
        this.listDriverRidesUseCase
      );
  }

  get ridesControllerInstance(): RidesController {
    return this.ridesController;
  }

  get authenticationMiddlewareInstance(): AuthenticatedHandler {
    return this.authenticationMiddleware;
  }
}

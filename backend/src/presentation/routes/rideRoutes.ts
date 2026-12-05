import { Router } from "express";

import type { RidesController } from "../controllers/ridesController.js";
import type { AuthenticatedHandler } from "../middleware/authenticate.js";

export function createRideRoutes(
  ridesController: RidesController,
  authenticationMiddleware: AuthenticatedHandler
): Router {
  const router = Router();
  // Both URLs share authorization, expiry coordination, retrieval, and mapping.
  const listRides: AuthenticatedHandler = async (req, res) => {
    const response = await ridesController.listRides({
      actor: res.locals.actor,
      query: req.query,
    });
    res.status(response.status).json(response.body);
  };
  const listDriverRides: AuthenticatedHandler = async (_req, res) => {
    const response = await ridesController.listDriverRides({
      actor: res.locals.actor,
    });
    res.status(response.status).json(response.body);
  };
  const acceptRide: AuthenticatedHandler = async (req, res) => {
    const response = await ridesController.acceptRide({
      actor: res.locals.actor,
      params: req.params,
      body: req.body,
    });
    res.status(response.status).json(response.body);
  };
  // Authenticate only matching routes; unmatched requests continue to the legacy API.
  // Express 5 forwards rejected async handlers to its error middleware.
  // oxlint-disable-next-line oxc/no-async-endpoint-handlers
  router.get(["/rides", "/v2/rides"], authenticationMiddleware, listRides);
  // oxlint-disable-next-line oxc/no-async-endpoint-handlers
  router.get("/drivers/me/rides", authenticationMiddleware, listDriverRides);
  // oxlint-disable-next-line oxc/no-async-endpoint-handlers
  router.post("/v2/rides/:id/accept", authenticationMiddleware, acceptRide);
  return router;
}

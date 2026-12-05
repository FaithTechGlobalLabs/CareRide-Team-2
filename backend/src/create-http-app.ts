import type { Express } from "express";

import cors from "cors";
import express from "express";

import type { Container } from "./infrastructure/container.js";

import { createRideRoutes } from "./presentation/routes/rideRoutes.js";

export function createHttpApp(container: Container): Express {
  const app = express();

  // Layered routes are registered before the remaining legacy API in index.ts.
  app.use(cors());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(
    createRideRoutes(
      container.ridesControllerInstance,
      container.authenticationMiddlewareInstance
    )
  );
  return app;
}

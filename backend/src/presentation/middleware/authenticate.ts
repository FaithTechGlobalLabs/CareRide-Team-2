import type { Request, RequestHandler } from "express";

import type {
  AuthenticatedActor,
  ITokenVerifier,
} from "../../application/ports/tokenVerifier.js";

export interface AuthenticationLocals {
  actor: AuthenticatedActor;
}

/** Route handlers using these locals must run after authentication. */
export type AuthenticatedHandler = RequestHandler<
  Request["params"],
  unknown,
  unknown,
  Request["query"],
  AuthenticationLocals
>;

export function createAuthenticationMiddleware(
  tokenVerifier: ITokenVerifier
): AuthenticatedHandler {
  return async (req, res, next) => {
    const authorization = req.header("authorization") ?? "";
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!token) {
      res.status(401).json({ message: "Login required." });
      return;
    }

    try {
      const actor = await tokenVerifier.verify(token);
      if (!actor) {
        res.status(401).json({ message: "Login expired." });
        return;
      }
      res.locals.actor = actor;
    } catch (error) {
      console.error("Authentication failed", {
        name: error instanceof Error ? error.name : "Error",
      });
      res.status(500).json({
        message: "Something went wrong. Please try again.",
      });
      return;
    }

    next();
  };
}

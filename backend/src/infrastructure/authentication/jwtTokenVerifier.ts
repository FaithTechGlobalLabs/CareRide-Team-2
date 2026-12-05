import jwt from "jsonwebtoken";

import type {
  AuthenticatedActor,
  ITokenVerifier,
} from "../../application/ports/tokenVerifier.js";

const UUID_FORMAT =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export class JwtTokenVerifier implements ITokenVerifier {
  constructor(private readonly secret: string) {}

  async verify(token: string): Promise<AuthenticatedActor | null> {
    try {
      const claims = jwt.verify(token, this.secret);
      if (
        typeof claims === "string" ||
        typeof claims.sub !== "string" ||
        !claims.sub ||
        (claims.kind !== "staff" && claims.kind !== "driver")
      )
        return null;
      if (claims.kind === "staff") {
        if (
          typeof claims.organizationId !== "string" ||
          !UUID_FORMAT.test(claims.organizationId)
        )
          return null;
        return {
          id: claims.sub,
          kind: "staff",
          organizationId: claims.organizationId,
        };
      }
      return { id: claims.sub, kind: "driver" };
    } catch {
      return null;
    }
  }
}

export type AuthenticatedActor =
  | { id: string; kind: "driver" }
  | { id: string; kind: "staff"; organizationId: string };

export interface ITokenVerifier {
  /** Null means expired, invalid, or unsupported token claims. */
  verify(token: string): Promise<AuthenticatedActor | null>;
}

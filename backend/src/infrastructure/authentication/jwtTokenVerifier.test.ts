import jwt from "jsonwebtoken";
import { expect, test } from "vitest";

import { JwtTokenVerifier } from "./jwtTokenVerifier.js";

const secret = "test-only-token-verifier-secret";
const verifier = new JwtTokenVerifier(secret);
test("verified staff identity includes its signed organization", async () => {
  const actor = {
    sub: "staff",
    kind: "staff",
    organizationId: "00000000-0000-4000-8000-000000000001",
  };
  expect(await verifier.verify(jwt.sign(actor, secret))).toEqual({
    id: actor.sub,
    kind: actor.kind,
    organizationId: actor.organizationId,
  });
});
test.each([undefined, "", "not-a-uuid", 42])(
  "rejects invalid staff organization: %s",
  async (organizationId) => {
    expect(
      await verifier.verify(
        jwt.sign({ sub: "staff", kind: "staff", organizationId }, secret)
      )
    ).toBeNull();
  }
);
test("drivers do not require staff organization claims", async () => {
  expect(
    await verifier.verify(jwt.sign({ sub: "driver", kind: "driver" }, secret))
  ).toEqual({ id: "driver", kind: "driver" });
});
test("rejects invalid and expired tokens", async () => {
  expect(await verifier.verify("invalid")).toBeNull();
  expect(
    await verifier.verify(
      jwt.sign({ sub: "driver", kind: "driver" }, secret, { expiresIn: -1 })
    )
  ).toBeNull();
});

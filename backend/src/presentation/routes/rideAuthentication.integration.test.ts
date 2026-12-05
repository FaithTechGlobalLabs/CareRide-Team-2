import type { Server } from "node:http";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import type {
  AuthenticatedActor,
  ITokenVerifier,
} from "../../application/ports/tokenVerifier.js";
import type { IRideRequestsService } from "../../application/services/rideRequests/rideRequestsService.js";
import type { IListDriverRidesUseCase } from "../../application/useCases/rides/listDriverRidesUseCase.js";
import type { IListOrganizationRidesUseCase } from "../../application/useCases/rides/listOrganizationRidesUseCase.js";

import { createHttpApp } from "../../create-http-app.js";
import { Container } from "../../infrastructure/container.js";

const staff: AuthenticatedActor = {
  id: "staff",
  kind: "staff",
  organizationId: "organization",
};
const driver: AuthenticatedActor = { id: "driver", kind: "driver" };
const verify = vi.fn<ITokenVerifier["verify"]>();
const execute = vi.fn<IListOrganizationRidesUseCase["execute"]>();
const listDriverRides = vi.fn<IListDriverRidesUseCase["execute"]>();
const acceptRide = vi.fn<IRideRequestsService["acceptRide"]>();
let server: Server | undefined;
let origin: string;

beforeAll(async () => {
  const app = createHttpApp(
    new Container({
      tokenVerifier: { verify },
      listOrganizationRidesUseCase: { execute },
      listDriverRidesUseCase: { execute: listDriverRides },
      rideRequestsService: { acceptRide },
    })
  );
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  const listeningServer = app.listen(0, "127.0.0.1");
  server = listeningServer;
  await new Promise<void>((resolve, reject) => {
    listeningServer.once("listening", resolve);
    listeningServer.once("error", reject);
  });
  const address = listeningServer.address();
  if (!address || typeof address === "string")
    throw new Error("No test server address");
  origin = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  vi.resetAllMocks();
  verify.mockResolvedValue(staff);
  execute.mockResolvedValue({ kind: "listed", rides: [], expiryFailed: false });
  listDriverRides.mockResolvedValue({ kind: "listed", rides: [] });
  acceptRide.mockResolvedValue({ kind: "accepted", ride: null });
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  const listeningServer = server;
  if (listeningServer?.listening) {
    await new Promise<void>((resolve, reject) => {
      listeningServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

function expectNoApplicationCalls() {
  expect(execute).not.toHaveBeenCalled();
  expect(listDriverRides).not.toHaveBeenCalled();
  expect(acceptRide).not.toHaveBeenCalled();
}

describe.each([
  { method: "GET", path: "/drivers/me/rides", actor: driver },
  { method: "GET", path: "/rides", actor: staff },
  { method: "GET", path: "/v2/rides", actor: staff },
  { method: "POST", path: "/v2/rides/ride-id/accept", actor: driver },
])("$method $path authentication", ({ method, path, actor }) => {
  function call(authorization?: string) {
    return fetch(origin + path, {
      method,
      headers:
        authorization === undefined ? {} : { Authorization: authorization },
    });
  }

  test.each([undefined, "Basic credentials", "Bearer "])(
    "rejects a missing bearer token (%s) before verification or application calls",
    async (authorization) => {
      const response = await call(authorization);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ message: "Login required." });
      expect(verify).not.toHaveBeenCalled();
      expectNoApplicationCalls();
    }
  );

  test("rejects invalid or expired tokens before application calls", async () => {
    verify.mockResolvedValue(null);
    const response = await call("Bearer invalid");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: "Login expired." });
    expect(verify).toHaveBeenCalledExactlyOnceWith("invalid");
    expectNoApplicationCalls();
  });

  test("passes the verified actor through the controller", async () => {
    verify.mockResolvedValue(actor);
    const response = await call("Bearer valid");
    expect(response.status).toBe(200);
    expect(verify).toHaveBeenCalledExactlyOnceWith("valid");
    if (path === "/drivers/me/rides") {
      expect(await response.json()).toEqual({ rides: [] });
      expect(listDriverRides).toHaveBeenCalledExactlyOnceWith({ actor });
      expect(execute).not.toHaveBeenCalled();
      expect(acceptRide).not.toHaveBeenCalled();
    } else if (method === "GET") {
      expect(await response.json()).toEqual({ rides: [] });
      expect(execute).toHaveBeenCalledExactlyOnceWith({
        actor,
        status: "",
        searchText: "",
      });
      expect(acceptRide).not.toHaveBeenCalled();
    } else {
      expect(await response.json()).toEqual({ ride: null });
      expect(acceptRide).toHaveBeenCalledExactlyOnceWith({
        actor,
        rideId: "ride-id",
      });
      expect(execute).not.toHaveBeenCalled();
    }
  });

  test("lets the application decide authorization and maps forbidden to 403", async () => {
    const otherActor = actor.kind === "staff" ? driver : staff;
    verify.mockResolvedValue(otherActor);
    execute.mockResolvedValue({ kind: "forbidden" });
    listDriverRides.mockResolvedValue({ kind: "forbidden" });
    acceptRide.mockResolvedValue({ kind: "forbidden" });
    const response = await call("Bearer valid");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      message: "This account cannot open that page.",
    });
    const operation =
      path === "/drivers/me/rides"
        ? listDriverRides
        : method === "GET"
          ? execute
          : acceptRide;
    expect(operation).toHaveBeenCalledOnce();
    expect(operation).toHaveBeenCalledWith(
      expect.objectContaining({ actor: otherActor })
    );
  });

  test("sanitizes unexpected verifier failures and stops application calls", async () => {
    verify.mockRejectedValue(new Error("sensitive verifier details"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await call("Bearer valid");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: "Something went wrong. Please try again.",
    });
    expect(log).toHaveBeenCalledExactlyOnceWith("Authentication failed", {
      name: "Error",
    });
    expectNoApplicationCalls();
  });
});

test("unmatched routes remain accessible without authentication", async () => {
  const response = await fetch(`${origin}/health`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(verify).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(listDriverRides).not.toHaveBeenCalled();
  expect(acceptRide).not.toHaveBeenCalled();
});

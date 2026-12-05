import { afterEach, expect, test, vi } from "vitest";

import { demoRequest } from "./demo";

afterEach(() => vi.unstubAllGlobals());

test("the V2 staff list alias preserves demo rides and their enrichment", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
  try {
    const legacy = await demoRequest("/rides", "GET", undefined, null);
    expect(await demoRequest("/v2/rides", "GET", undefined, null)).toEqual(
      legacy
    );
    expect(Array.isArray(legacy)).toBe(true);
    expect(legacy).not.toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

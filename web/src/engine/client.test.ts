import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MakhosEngineClient } from "./client";

describe("MakhosEngineClient lazy WASM loading", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("does not fetch WASM or spawn workers on construction or clearCache before load", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const client = new MakhosEngineClient();
    expect(client.getLoadState()).toEqual({ state: "idle", error: null });
    await client.clearCache();
    expect(fetchSpy).not.toHaveBeenCalled();
    client.destroy();
  });

  it("shares a single fetch/compile promise across concurrent ensureLoaded calls", async () => {
    const wasmBytes = readFileSync(
      resolve(__dirname, "..", "..", "public", "wasm", "makhos_wasm.wasm"),
    );
    const arrayBuffer = wasmBytes.buffer.slice(
      wasmBytes.byteOffset,
      wasmBytes.byteOffset + wasmBytes.byteLength,
    );
    const fetchSpy = vi.fn().mockImplementation(
      async () =>
        new Response(arrayBuffer, {
          status: 200,
          headers: { "content-type": "application/wasm" },
        }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const client = new MakhosEngineClient();
    const states: string[] = [];
    client.onLoadStateChange((s) => states.push(s));

    const p1 = client.ensureLoaded();
    const p2 = client.ensureLoaded();
    expect(p1).toBe(p2);

    const [m1, m2] = await Promise.all([p1, p2]);
    expect(m1).toBe(m2);
    expect(m1).toBeInstanceOf(WebAssembly.Module);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["loading", "ready"]);
    expect(client.getLoadState()).toEqual({ state: "ready", error: null });
    client.destroy();
  });

  it("exposes error state visibly and allows retry after a failed load", async () => {
    const wasmBytes = readFileSync(
      resolve(__dirname, "..", "..", "public", "wasm", "makhos_wasm.wasm"),
    );
    const arrayBuffer = wasmBytes.buffer.slice(
      wasmBytes.byteOffset,
      wasmBytes.byteOffset + wasmBytes.byteLength,
    );
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404, statusText: "Not Found" }))
      .mockResolvedValueOnce(
        new Response(arrayBuffer, {
          status: 200,
          headers: { "content-type": "application/wasm" },
        }),
      );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const client = new MakhosEngineClient();
    await expect(client.ensureLoaded()).rejects.toThrow(/404/);
    expect(client.getLoadState().state).toBe("error");
    expect(client.getLoadState().error?.message).toMatch(/404/);

    const mod = await client.ensureLoaded();
    expect(mod).toBeInstanceOf(WebAssembly.Module);
    expect(client.getLoadState()).toEqual({ state: "ready", error: null });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    client.destroy();
  });
});

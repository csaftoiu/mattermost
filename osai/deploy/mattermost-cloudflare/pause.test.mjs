import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

// Load worker.mjs outside workerd: a stand-in for the cloudflare:workers base class.
register("data:text/javascript," + encodeURIComponent(`
export function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") {
    return { url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true };
  }
  if (specifier.endsWith(".woff2")) {
    return { url: "data:text/javascript,export default new Uint8Array()", shortCircuit: true };
  }
  return next(specifier, context);
}`));
globalThis.scheduler = { wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
const { MattermostContainer } = await import("./worker.mjs");

function object({ maintenance = true, running = true, stored = "old", failSignals = 0 } = {}) {
  const calls = [];
  const container = {
    running,
    monitor: () => new Promise(() => {}),
    signal: (n) => {
      calls.push(`signal ${n}`);
      if (failSignals-- > 0) throw new Error("signal refused");
    },
    start: () => { calls.push("start"); container.running = true; },
    destroy: () => calls.push("destroy"),
    images: { base: "image" },
    setInactivityTimeout: async () => {},
    getTcpPort: () => ({ fetch: async () => new Response("ok") }),
  };
  const storage = new Map(stored ? [["release", stored]] : []);
  const reads = [];
  const ctx = {
    container,
    storage: { get: async (k) => (reads.push(k), Array.isArray(k) ? new Map(k.filter((x) => storage.has(x)).map((x) => [x, storage.get(x)])) : storage.get(k)), put: async (k, v) => { storage.set(k, v); }, delete: async (k) => storage.delete(k) },
  };
  const env = { OSAI_MM_MAINTENANCE: maintenance ? "1" : "", OSAI_MM_ORIGIN: "https://mm.example" };
  const object = new MattermostContainer(ctx, env);
  const ask = async () => (await object.fetch(new Request("https://mm.example/api/v4/system/ping")));
  return { object, container, calls, storage, env, ask, reads };
}

function paused(options) {
  const o = object(options);
  return { ...o, ask: async () => (await o.ask()).headers };
}

test("a pause sends one graceful signal, shared and never repeated", async () => {
  const { object, calls, ask } = paused();
  const headers = await Promise.all([ask(), ask(), ask()]);
  assert.deepEqual(headers.map((h) => h.get("X-OSAI-Container")), ["running", "running", "running"]);
  assert.equal(headers[0].get("Cache-Control"), "no-store");
  await object.stopping;
  await ask();
  await object.stopping;
  assert.deepEqual(calls, ["signal 15"]);
});

test("a failed signal is reported and retried; nothing is forced", async () => {
  const { object, container, calls, ask } = paused({ failSignals: 1 });
  await ask();
  await object.stopping;
  assert.equal((await ask()).get("X-OSAI-Container"), "stop-failed", "reported, and this request retries");
  await object.stopping;
  assert.deepEqual(calls, ["signal 15", "signal 15"]);
  container.running = false;
  assert.equal((await ask()).get("X-OSAI-Container"), "stopped");
  assert.ok(!calls.includes("start") && !calls.includes("destroy"));
});

test("an old release that stops by itself stays held until this release's pause sees it stopped", async () => {
  for (const stored of ["old", undefined]) {
    const { calls, storage, env, ask, reads } = object({ maintenance: false, running: false, stored });
    assert.equal((await ask()).status, 503, "idle stop or fresh namespace: no start without a pause");
    assert.deepEqual(calls, []);
    env.OSAI_MM_MAINTENANCE = "1";
    assert.equal((await ask()).headers.get("X-OSAI-Container"), "stopped");
    env.OSAI_MM_MAINTENANCE = "";
    assert.equal((await ask()).status, 200, "resume starts the release");
    assert.deepEqual(calls, ["start"]);
    assert.ok(storage.get("release") && storage.get("release") !== stored, "the new release is recorded");
    assert.equal(storage.has("pausedFor"), false, "used up by the start");
    await ask();
    assert.equal(reads.length, 1, "storage read once per object");
  }
});

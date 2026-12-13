import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

// Load worker.mjs outside workerd: a stand-in for the cloudflare:workers base class.
register("data:text/javascript," + encodeURIComponent(`
export function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") {
    return { url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true };
  }
  return next(specifier, context);
}`));
globalThis.scheduler = { wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
const { MattermostContainer } = await import("./worker.mjs");

function paused({ failSignals = 0 } = {}) {
  const calls = [];
  const container = {
    running: true,
    monitor: () => new Promise(() => {}),
    signal: (n) => {
      calls.push(`signal ${n}`);
      if (failSignals-- > 0) throw new Error("signal refused");
    },
    start: () => calls.push("start"),
    destroy: () => calls.push("destroy"),
  };
  const ctx = { container, storage: { get: async () => "old" } };
  const object = new MattermostContainer(ctx, { OSAI_MM_MAINTENANCE: "1" });
  const ask = async () => (await object.fetch(new Request("https://mm.example/api/v4/system/ping"))).headers;
  return { object, container, calls, ask };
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

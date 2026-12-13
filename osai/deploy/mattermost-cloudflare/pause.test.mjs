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
const release = (await import("node:fs")).readFileSync(new URL("./worker.mjs", import.meta.url), "utf8").match(/const imageRelease = "([^"]+)"/)[1];

function object({ maintenance = true, running = true, stored = "old", failSignals = 0 } = {}) {
  const calls = [];
  const warm = [];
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
    setInactivityTimeout: async (ms) => { warm.push(`timeout ${ms / 3600000}h`); },
    getTcpPort: () => ({ fetch: async () => new Response("ok") }),
  };
  const storage = new Map(stored ? [["release", stored]] : []);
  const reads = [];
  const ctx = {
    container,
    storage: { get: async (k) => (reads.push(k), Array.isArray(k) ? new Map(k.filter((x) => storage.has(x)).map((x) => [x, storage.get(x)])) : storage.get(k)), put: async (k, v) => { storage.set(k, v); }, delete: async (k) => storage.delete(k),
      setAlarm: async (at) => { alarm.at = at; warm.push(`alarm in ${Math.round((at - Date.now()) / 60000)}m`); },
      deleteAlarm: async () => { alarm.at = null; warm.push("alarm off"); } },
    blockConcurrencyWhile: (fn) => { ctx.blocked = fn(); },
  };
  const alarm = { at: null };
  const env = { OSAI_MM_MAINTENANCE: maintenance ? "1" : "", OSAI_MM_ORIGIN: "https://mm.example" };
  const object = new MattermostContainer(ctx, env);
  const ask = async () => (await ctx.blocked, await object.fetch(new Request("https://mm.example/api/v4/system/ping")));
  const fire = async () => (await ctx.blocked, await object.alarm());
  return { object, container, calls, storage, env, ask, reads, warm, alarm, fire, ctx };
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
    const { calls, storage, env, ask, reads, warm } = object({ maintenance: false, running: false, stored });
    assert.equal((await ask()).status, 503, "idle stop or fresh namespace: no start without a pause");
    assert.deepEqual(calls, []);
    env.OSAI_MM_MAINTENANCE = "1";
    assert.equal((await ask()).headers.get("X-OSAI-Container"), "stopped");
    env.OSAI_MM_MAINTENANCE = "";
    assert.equal((await ask()).status, 200, "resume starts the release");
    assert.deepEqual(calls, ["start"]);
    assert.deepEqual(warm.filter((w) => w !== "alarm off"), ["timeout 6h", "alarm in 60m"], "held and paused: never warmed; started: warmed");
    assert.ok(storage.get("release") && storage.get("release") !== stored, "the new release is recorded");
    assert.equal(storage.has("pausedFor"), false, "used up by the start");
    await ask();
    assert.equal(reads.length, 1, "storage read once per object");
  }
});

test("keep-warm re-arms only this release's running container, hourly, and never starts one", async () => {
  const { calls, warm, alarm, fire, ask } = object({ maintenance: false, running: true, stored: release });
  await ask();
  assert.deepEqual(warm, ["timeout 6h", "alarm in 60m", "timeout 6h", "alarm in 60m"], "restored on reentry, then armed after the readiness check");
  warm.length = 0;
  await fire();
  assert.deepEqual(warm, ["timeout 6h", "alarm in 60m"]);
  assert.ok(alarm.at);
  assert.deepEqual(calls, []);
});

test("keep-warm ends on a pause, another release (rollback) or a stopped container", async () => {
  for (const [why, options, flip] of [
    ["pause", { maintenance: false, running: true, stored: release }, (o) => { o.env.OSAI_MM_MAINTENANCE = "1"; }],
    ["exited", { maintenance: false, running: true, stored: release }, (o) => { o.container.running = false; }],
    ["rollback", { maintenance: false, running: true, stored: "other-release" }, () => {}],
    ["fresh object in a pause", { maintenance: true, running: true, stored: release }, () => {}],
  ]) {
    const o = object(options);
    await o.ctx.blocked;
    flip(o);
    o.warm.length = 0;
    await o.fire();
    assert.deepEqual(o.warm, ["alarm off"], why);
    assert.equal(o.alarm.at, null, why);
    assert.deepEqual(o.calls, [], `${why}: no start, signal or destroy`);
  }
});

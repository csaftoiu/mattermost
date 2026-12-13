import assert from "node:assert/strict";
import test from "node:test";
import { lifecycleStep } from "./lifecycle.mjs";

test("the Worker starts only when paused containers are gone and never replaces one", () => {
  const step = (maintenance, running, stored) => lifecycleStep({ maintenance, running, stored, release: "r2" });
  assert.equal(step(true, true, "r1"), "stop");
  assert.equal(step(true, false, "r1"), "stopped", "paused: never start");
  assert.equal(step(false, false, "r1"), "start");
  assert.equal(step(false, false, undefined), "start");
  assert.equal(step(false, true, "r2"), "serve");
  assert.equal(step(false, true, "r1"), "mismatch");
  assert.equal(step(false, true, undefined), "mismatch", "started before releases were recorded");
});

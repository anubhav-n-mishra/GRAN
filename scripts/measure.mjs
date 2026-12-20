// Compare the same checked workload in native and WASI release builds.
import { execFileSync } from "node:child_process";
import { arch, platform } from "node:os";
import assert from "node:assert/strict";

const cli = process.argv[2] || "gran";
const env = { ...process.env };
delete env.GRAN_TARGET;
const run = (cmd, ...args) => execFileSync(cmd, args,
  { env, encoding: "utf8", timeout: 180000 }).trim();
const results = {};
for (const wasm of [false, true]) {
  const args = ["benchmarks/workload.gran", ...(wasm ? ["--wasm"] : [])];
  const samples = run(cli, "run", ...args, "--release").split(/\s+/).map(Number);
  assert.equal(samples.length, 21);
  assert(samples.every(n => Number.isSafeInteger(n) && n > 0));
  const inner = samples.slice(1).sort((a,b) => a-b);
  const processStats = JSON.parse(run(cli, "bench", ...args, "--json", "--iterations", "10"));
  const target = wasm ? "wasm32-wasip1" : "native";
  assert.equal(processStats.target, target);
  assert.equal(processStats.samples, 10);
  results[target] = { loop_median_us: (inner[9] + inner[10]) / 2,
    loop_p95_us: inner[18], process: processStats };
}
console.log(JSON.stringify({compiler: run(cli, "--version"), rust: run("rustc", "--version"),
  platform: platform(), arch: arch(), node: process.version, results}, null, 2));

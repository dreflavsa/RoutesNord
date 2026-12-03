const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { createSentinel } = require("redis");

const enabled = process.env.E4_SENTINEL_INTEGRATION === "1";
const runtime = process.env.E3_SENTINEL_RUNTIME;
const reportPath = process.env.E4_SENTINEL_REPORT;
const sentinelPorts = [26379, 26380, 26381];
const masterName = "routesnord-demo";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function redisCli(port, ...args) {
  const result = spawnSync("redis-cli", ["-h", "127.0.0.1", "-p", String(port), "--raw", ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `redis-cli exited ${result.status}`);
  }
  return result.stdout.trim();
}

function currentMaster() {
  const result = redisCli(sentinelPorts[0], "SENTINEL", "get-master-addr-by-name", masterName)
    .split(/\r?\n/);
  if (result.length < 2) throw new Error("Sentinel returned an invalid master address.");
  return { host: result[0], port: Number(result[1]) };
}

function makeClient() {
  const client = createSentinel({
    name: masterName,
    sentinelRootNodes: sentinelPorts.map((port) => ({ host: "127.0.0.1", port })),
    scanInterval: 200,
    maxCommandRediscovers: 20,
    sentinelClientOptions: { socket: { connectTimeout: 500, reconnectStrategy: false } },
    nodeClientOptions: {
      socket: { connectTimeout: 500, reconnectStrategy: (retries) => Math.min(retries * 100, 1000) },
    },
  });
  client.on("error", () => {});
  return client;
}

async function waitFor(assertion, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await assertion();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await pause(50);
  }
  throw new Error(`Timed out after ${timeoutMs} ms${lastError ? `: ${lastError.message}` : ""}`);
}

function percentile(samples, ratio) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1)];
}

function makePhaseMetrics() {
  return { reads: { latenciesMs: [], errors: 0, successes: 0 }, writes: { latenciesMs: [], errors: 0, successes: 0 } };
}

function addOperation(phaseMetrics, kind, startedAt, error) {
  const metrics = phaseMetrics[kind];
  metrics.latenciesMs.push(Number(process.hrtime.bigint() - startedAt) / 1e6);
  if (error) metrics.errors += 1;
  else metrics.successes += 1;
}

function summarizePhase(phase) {
  const summarizeKind = (kind) => {
    const data = phase[kind];
    const mean = data.latenciesMs.length
      ? data.latenciesMs.reduce((sum, value) => sum + value, 0) / data.latenciesMs.length
      : null;
    return {
      total: data.successes + data.errors,
      successes: data.successes,
      errors: data.errors,
      meanMs: mean,
      p50Ms: percentile(data.latenciesMs, 0.5),
      p95Ms: percentile(data.latenciesMs, 0.95),
      maxMs: data.latenciesMs.length ? Math.max(...data.latenciesMs) : null,
    };
  };
  return { reads: summarizeKind("reads"), writes: summarizeKind("writes") };
}

function processRunId(port) {
  return redisCli(port, "INFO", "server").match(/run_id:([^\r\n]+)/)?.[1];
}

test("E4 CAP/PACELC: charge Redis isolée avant, pendant et après une panne réelle", {
  skip: !enabled ? "Lancer via npm run demo:e4 pour créer la topologie Redis isolée." : false,
}, async () => {
  assert.ok(runtime && reportPath, "Le runtime et le rapport E4 doivent être fournis par demo.sh.");
  const marker = path.join(runtime, ".routesnord-e3-owned");
  assert.equal(fs.readFileSync(marker, "utf8").trim(), "routesnord-e3-sentinel-runtime-v1");
  const identityRows = fs.readFileSync(path.join(runtime, "instances.tsv"), "utf8")
    .trim().split(/\r?\n/).map((line) => line.split("\t"));
  const primaryIdentity = identityRows.find(([name]) => name === "primary");
  assert.equal(primaryIdentity?.[1], "16379");
  assert.ok(primaryIdentity?.[2] && primaryIdentity[2] !== "STARTING");
  assert.equal(processRunId(16379), primaryIdentity[2], "Primary process must match the runtime ownership record.");

  const client = makeClient();
  const runId = randomUUID();
  const prefix = `routesnord:e4:${runId}`;
  const phases = { before: makePhaseMetrics(), during: makePhaseMetrics(), after: makePhaseMetrics() };
  const acknowledgedWrites = [];
  let phase = "before";
  let stopLoad = false;
  let writeSequence = 0;
  let readMismatches = 0;
  let knownStableKey = null;
  let knownStableValue = null;

  try {
    await client.connect();
    assert.deepEqual(currentMaster(), { host: "127.0.0.1", port: 16379 });

    knownStableKey = `${prefix}:stable`;
    knownStableValue = "WAIT-acknowledged-value";
    await client.set(knownStableKey, knownStableValue);
    const waitAcknowledged = Number(redisCli(16379, "WAIT", "1", "2000"));
    assert.ok(waitAcknowledged >= 1, "The stable control value must be acknowledged by the replica.");
    await waitFor(() => redisCli(16380, "GET", knownStableKey) === knownStableValue);

    const loadWorker = async (workerId) => {
      while (!stopLoad) {
        const activePhase = phase;
        const sequence = writeSequence++;
        const key = `${prefix}:worker-${workerId}:${sequence}`;
        const value = `${workerId}:${sequence}`;
        const writeStarted = process.hrtime.bigint();
        let writeSucceeded = false;
        try {
          const result = await client.set(key, value);
          if (result !== "OK") throw new Error(`Unexpected SET response: ${result}`);
          writeSucceeded = true;
          acknowledgedWrites.push({ key, value, phase: activePhase });
          addOperation(phases[activePhase], "writes", writeStarted, null);
        } catch {
          addOperation(phases[activePhase], "writes", writeStarted, true);
        }

        const readStarted = process.hrtime.bigint();
        try {
          const actual = await client.get(key);
          if (!writeSucceeded || actual !== value) readMismatches += 1;
          addOperation(phases[activePhase], "reads", readStarted, null);
        } catch {
          addOperation(phases[activePhase], "reads", readStarted, true);
        }
      }
    };

    const workers = Array.from({ length: 4 }, (_, index) => loadWorker(index));
    const baselineStarted = Date.now();
    await pause(1500);
    const baselineMs = Date.now() - baselineStarted;

    phase = "during";
    const failureStarted = Date.now();
    const shutdown = spawnSync("redis-cli", ["-h", "127.0.0.1", "-p", "16379", "--raw", "SHUTDOWN", "NOSAVE"], {
      encoding: "utf8",
      timeout: 3000,
    });
    assert.ok(shutdown.status === 0 || shutdown.error?.code === "ECONNRESET" || shutdown.stderr === "",
      `The temporary primary shutdown failed: ${shutdown.stderr}`);
    await waitFor(() => {
      const master = currentMaster();
      return master.port !== 16379 ? master : null;
    });
    const promotedAt = Date.now();
    assert.deepEqual(currentMaster(), { host: "127.0.0.1", port: 16380 });
    assert.throws(() => redisCli(16379, "PING"), "Original temporary primary must be down.");
    const failoverDetectionMs = promotedAt - failureStarted;
    await pause(1000);
    phase = "after";
    const recoveryStarted = Date.now();
    await waitFor(() => client.isReady, 10000);
    const recoveryValue = await client.set(`${prefix}:recovery`, "recovered");
    assert.equal(recoveryValue, "OK");
    const successfulRecoveryMs = Date.now() - recoveryStarted;

    await pause(1500);
    stopLoad = true;
    await Promise.all(workers);

    const postFailoverWriteCount = acknowledgedWrites.length;
    let preservedAcknowledgedWrites = 0;
    let missingAcknowledgedWrites = 0;
    let reconciliationReadErrors = 0;
    for (const write of acknowledgedWrites) {
      try {
        if ((await client.get(write.key)) === write.value) preservedAcknowledgedWrites += 1;
        else missingAcknowledgedWrites += 1;
      } catch {
        reconciliationReadErrors += 1;
      }
    }
    assert.equal(await client.get(knownStableKey), knownStableValue);
    assert.equal(await client.get(`${prefix}:recovery`), "recovered");
    const afterMaster = currentMaster();
    assert.deepEqual(afterMaster, { host: "127.0.0.1", port: 16380 });

    const report = {
      formatVersion: 1,
      experiment: "RoutesNord E4 CAP/PACELC isolated Redis Sentinel fault injection",
      runId,
      completedAt: new Date().toISOString(),
      environment: {
        redisVersion: redisCli(16380, "INFO", "server").match(/redis_version:([^\r\n]+)/)?.[1] ?? "unknown",
        sentinelPorts,
        sentinelQuorum: 2,
        primaryFailedPort: 16379,
        replicaPromotedPort: 16380,
        concurrentWorkers: 4,
        baselineDurationMs: baselineMs,
        afterDurationMs: 1500,
        acknowledgedControlWriteReplicas: waitAcknowledged,
      },
      phases: Object.fromEntries(Object.entries(phases).map(([name, data]) => [name, summarizePhase(data)])),
      fault: {
        realProcessStopped: true,
        originalPrimaryUnavailable: true,
        promotedMaster: afterMaster,
        detectionAndPromotionMs: failoverDetectionMs,
        successfulRecoveryWriteMs: successfulRecoveryMs,
        readMismatches: readMismatches,
        totalAcknowledgedConcurrentWrites: postFailoverWriteCount,
        preservedAcknowledgedWrites,
        missingAcknowledgedWrites,
        reconciliationReadErrors,
      },
      consistency: {
        stableControlWriteSurvived: true,
        postRecoveryWriteSurvived: true,
        asynchronousReplicaDataLossPossible: true,
        interpretation: "Writes acknowledged to the old primary but not replicated before promotion may be absent from the promoted replica; no zero-loss guarantee is implied.",
      },
      analysis: {
        cap: "During primary unavailability this Sentinel setup favors availability by promoting a replica after quorum failure detection. The promotion is not a linearizable consensus decision and asynchronous replication may lose acknowledged-but-unreplicated writes; this experiment does not establish a general CAP class for the whole RoutesNord application.",
        pacelc: "In normal operation the client writes and reads through the primary, paying network/Redis latency without waiting for replication on each cache write. WAIT was used only for the explicit control value, adding a measured replication acknowledgement; during the failover period availability required several seconds for Sentinel detection/promotion and client rediscovery.",
        limits: "One local host and one replica; three Sentinel processes share one host and failure domain. No network partition was injected; the primary process was stopped. Cache data is disposable and this experiment does not alter production.",
      },
    };
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
    console.log(JSON.stringify({ e4: "passed", reportPath, fault: report.fault, phases: report.phases }));
  } finally {
    stopLoad = true;
    if (client.isOpen) await client.destroy();
  }
});

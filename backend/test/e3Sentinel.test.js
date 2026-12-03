const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createSentinel } = require("redis");

const enabled = process.env.E3_SENTINEL_INTEGRATION === "1";
const runtime = process.env.E3_SENTINEL_RUNTIME;
const MASTER_NAME = "routesnord-demo";
const SENTINEL_PORTS = [26379, 26380, 26381];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function redisCli(port, ...args) {
  const result = spawnSync("redis-cli", ["-h", "127.0.0.1", "-p", String(port), "--raw", ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `redis-cli exited ${result.status}`);
  return result.stdout.trim();
}

function discoverMaster(port = SENTINEL_PORTS[0]) {
  const address = redisCli(port, "SENTINEL", "get-master-addr-by-name", MASTER_NAME)
    .split(/\r?\n/);
  if (address.length < 2) throw new Error("Sentinel returned an invalid master address.");
  return { host: address[0], port: Number(address[1]) };
}

async function waitFor(assertion, { timeoutMs = 15000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await assertion();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs} ms${lastError ? `: ${lastError.message}` : ""}`);
}

function makeSentinelClient(ports = SENTINEL_PORTS) {
  const client = createSentinel({
    name: MASTER_NAME,
    sentinelRootNodes: ports.map((port) => ({ host: "127.0.0.1", port })),
    scanInterval: 250,
    maxCommandRediscovers: 20,
    sentinelClientOptions: {
      socket: { connectTimeout: 500, reconnectStrategy: false },
    },
    nodeClientOptions: {
      socket: { connectTimeout: 500, reconnectStrategy: (retries) => Math.min(retries * 100, 1000) },
    },
  });
  client.on("error", () => {});
  return client;
}

test("Redis Sentinel isolé : découverte, réplication, TTL, invalidation, bascule et indisponibilité", {
  skip: !enabled ? "Lancer via npm run demo:e3 pour démarrer la topologie Redis isolée." : false,
}, async (t) => {
  assert.ok(runtime, "E3_SENTINEL_RUNTIME doit identifier le runtime détenu par le script.");
  const sentinelClient = makeSentinelClient();
  t.after(async () => {
    if (sentinelClient.isOpen) await sentinelClient.destroy();
  });

  const connectionStarted = Date.now();
  await sentinelClient.connect();
  const connectionMs = Date.now() - connectionStarted;
  const discovered = discoverMaster();
  assert.deepEqual(discovered, { host: "127.0.0.1", port: 16379 });

  const sentinelCount = Number(redisCli(SENTINEL_PORTS[0], "SENTINEL", "ckquorum", MASTER_NAME)
    .match(/OK \d+ usable Sentinels/)[0].match(/\d+/)[0]);
  assert.ok(sentinelCount >= 3, "three Sentinel instances must be visible to quorum.");

  const runPrefix = `routesnord:e3:${require("node:crypto").randomUUID()}`;
  const ttlKey = `${runPrefix}:ttl`;
  const invalidationKey = `${runPrefix}:explicit`;
  const replicationKey = `${runPrefix}:replication`;
  const failoverKey = `${runPrefix}:failover`;

  await sentinelClient.set(replicationKey, "replicated-value");
  await waitFor(() => redisCli(16380, "GET", replicationKey) === "replicated-value");
  const waitReplies = redisCli(16379, "WAIT", "1", "2000");
  assert.ok(Number(waitReplies) >= 1, "WAIT confirms one replica acknowledged the write.");

  await sentinelClient.set(ttlKey, "cached-until-expiry", { EX: 2 });
  await sentinelClient.set(invalidationKey, "stale-route-without-ttl");
  const ttlStarted = Date.now();
  await waitFor(async () => (await sentinelClient.get(ttlKey)) === null, {
    timeoutMs: 5000,
    intervalMs: 50,
  });
  const ttlExpiryMs = Date.now() - ttlStarted;
  assert.ok(ttlExpiryMs >= 1500 && ttlExpiryMs < 5000);
  assert.equal(await sentinelClient.get(invalidationKey), "stale-route-without-ttl");
  const invalidationStarted = Date.now();
  assert.equal(await sentinelClient.del(invalidationKey), 1);
  const invalidationMs = Date.now() - invalidationStarted;
  assert.equal(await sentinelClient.get(invalidationKey), null);

  await sentinelClient.set(failoverKey, "persisted-before-failure");
  await waitFor(() => redisCli(16380, "GET", failoverKey) === "persisted-before-failure");
  redisCli(16379, "WAIT", "1", "2000");
  const failoverStarted = Date.now();
  const shutdown = spawnSync("redis-cli", ["-h", "127.0.0.1", "-p", "16379", "--raw", "SHUTDOWN", "NOSAVE"], {
    encoding: "utf8",
    timeout: 3000,
  });
  assert.ok(shutdown.status === 0 || shutdown.error?.code === "ECONNRESET" || shutdown.stderr === "",
    `Primary shutdown should only end its own isolated Redis process: ${shutdown.stderr}`);

  const transitionRead = sentinelClient.get(failoverKey).then(
    (value) => ({ succeeded: true, value }),
    (error) => ({ succeeded: false, error: error.message }),
  );
  const transitionWriteStarted = Date.now();
  const transitionWrite = sentinelClient.set(`${runPrefix}:during-failover`, "transition-write").then(
    (value) => ({ succeeded: true, value }),
    (error) => ({ succeeded: false, error: error.message }),
  );
  const promoted = await waitFor(() => {
    const master = discoverMaster();
    return master.port !== 16379 ? master : null;
  }, { timeoutMs: 20000, intervalMs: 100 });
  assert.deepEqual(promoted, { host: "127.0.0.1", port: 16380 });
  const failoverDetectionMs = Date.now() - failoverStarted;
  const [readDuringFailover, writeDuringFailover] = await Promise.all([transitionRead, transitionWrite]);
  const transitionWriteMs = Date.now() - transitionWriteStarted;

  let reconnectStarted;
  if (!sentinelClient.isReady) {
    reconnectStarted = Date.now();
    await waitFor(() => sentinelClient.isReady, { timeoutMs: 15000 });
  }
  const writeStarted = Date.now();
  let postFailoverWrite;
  await waitFor(async () => {
    try {
      postFailoverWrite = await sentinelClient.set(`${runPrefix}:after-failover`, "write-ok");
      return postFailoverWrite === "OK";
    } catch {
      return false;
    }
  }, { timeoutMs: 15000, intervalMs: 100 });
  const postFailoverWriteMs = Date.now() - writeStarted;
  const reconnectedRead = await sentinelClient.get(failoverKey);
  assert.equal(reconnectedRead, "persisted-before-failure");

  const unavailableStarted = Date.now();
  let unavailableError;
  for (const sentinelPort of SENTINEL_PORTS) {
    try {
      redisCli(sentinelPort + 3, "SENTINEL", "get-master-addr-by-name", MASTER_NAME);
    } catch (error) {
      unavailableError = error;
      break;
    }
  }
  const sentinelUnavailableMs = Date.now() - unavailableStarted;
  assert.ok(unavailableError, "connection must fail when no Sentinel endpoint is available.");

  const report = {
    date: new Date().toISOString(),
    environment: {
      redisVersion: redisCli(16380, "INFO", "server").match(/redis_version:([^\r\n]+)/)?.[1] ?? "unknown",
      primaryPort: 16379,
      replicaPort: 16380,
      sentinelPorts: SENTINEL_PORTS,
      sentinelQuorum: 2,
      runtime,
    },
    e3: "passed",
    sentinelDiscovery: { master: discovered, sentinels: 3, quorum: 2, clientConnectMs: connectionMs },
    replication: { replicaValueVisible: true, waitReplicas: Number(waitReplies) },
    ttlVsInvalidation: { ttlSeconds: 2, observedTtlExpiryMs: ttlExpiryMs, explicitDeleteMs: invalidationMs },
    failover: {
      promoted,
      detectionMs: failoverDetectionMs,
      readDuringFailover: {
        succeeded: readDuringFailover.succeeded,
        valuePreserved: readDuringFailover.succeeded && readDuringFailover.value === "persisted-before-failure",
        error: readDuringFailover.succeeded ? null : readDuringFailover.error,
      },
      writeDuringFailover: {
        ...writeDuringFailover,
        elapsedMs: transitionWriteMs,
      },
      clientWriteAfterFailoverMs: postFailoverWriteMs,
      sentinelClientWasReadyAtPromotion: reconnectStarted === undefined,
      reconnectWaitMs: reconnectStarted === undefined ? 0 : Date.now() - reconnectStarted,
      clientRecoveryUntilSuccessfulWriteMs: postFailoverWriteMs,
      acknowledgedValuePreserved: reconnectedRead === "persisted-before-failure",
    },
    sentinelUnavailable: { connectionFailed: Boolean(unavailableError), observedMs: sentinelUnavailableMs },
    note: "The acknowledged write was replicated before failure; asynchronous replication does not guarantee that every unacknowledged write survives failover.",
  };
  const reportPath = process.env.E3_SENTINEL_REPORT ||
    path.join(__dirname, "..", "e3-sentinel", "reports", `e3-sentinel-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
  console.log(JSON.stringify({ ...report, reportPath }));
});

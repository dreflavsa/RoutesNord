const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
require("dotenv").config();

const { driver } = require("../src/config/neo4j");
const { applyVersionedSegmentUpdate } = require("../src/services/roadService");
const { getSegmentUpdateStatus } = require("../src/controllers/roadController");

const integrationEnabled = process.env.NEO4J_E5_INTEGRATION === "1";
const neo4jUri = process.env.NEO4J_URI || "bolt://localhost:7687";
const neo4jHost = new URL(neo4jUri).hostname.replace(/^\[|\]$/g, "");
const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1"]);

test("Neo4j E5 concurrence réelle (temporaire, local uniquement)", {
  skip: !integrationEnabled ? "Définir NEO4J_E5_INTEGRATION=1 pour exécuter le test local isolé." :
    !loopbackHosts.has(neo4jHost) ? `Refus : Neo4j n'est pas loopback (${neo4jHost}).` : false,
}, async () => {
  const runId = randomUUID();
  const segmentId = `routesnord-e5-test-${runId}`;
  const sessionA = driver.session();
  const sessionB = driver.session();
  const cleanupSession = driver.session();
  let created = false;

  try {
    await driver.verifyConnectivity();
    const preflight = await cleanupSession.run(`
      MATCH (n:E5ConcurrencyTestNode {testRunId: $runId})
      WITH count(n) AS nodes
      OPTIONAL MATCH ()-[r:ROAD_SEGMENT {testRunId: $runId}]-()
      RETURN nodes, count(r) AS relationships
    `, { runId });
    assert.equal(preflight.records[0].get("nodes").toNumber(), 0, "UUID de test déjà présent; aucun objet ne sera modifié.");
    assert.equal(preflight.records[0].get("relationships").toNumber(), 0, "UUID de relation déjà présent; aucun objet ne sera modifié.");

    created = true;
    await cleanupSession.executeWrite(async (tx) => {
      await tx.run(`
        CREATE (a:E5ConcurrencyTestNode {testRunId: $runId, side: "from"})
        CREATE (b:E5ConcurrencyTestNode {testRunId: $runId, side: "to"})
        CREATE (a)-[:ROAD_SEGMENT {
          segmentId: $segmentId,
          testRunId: $runId,
          version: 1,
          updatedAt: datetime({epochMillis: 0}),
          updatedBy: "system",
          condition: "unknown",
          closed: false,
          name: "temporary integration fixture",
          highway: "primary",
          distanceKm: 1.25
        }]->(b)
      `, { runId, segmentId });
    });
    const timestamp = new Date(Date.now() + 1000).toISOString();
    const execute = (session, updatedBy, condition) =>
      applyVersionedSegmentUpdate({
        segmentId,
        input: {
          expectedVersion: 1,
          timestamp,
          updatedBy,
          condition,
          closed: false,
        },
        redisReady: true,
        executeTransaction: (operation) => session.executeWrite(operation),
        clearCache: async () => {},
        invalidateGraph: () => {},
      });

    const results = await Promise.allSettled([
      execute(sessionA, "agent-a", "good"),
      execute(sessionB, "agent-b", "poor"),
    ]);
    const winners = results.filter((result) => result.status === "fulfilled");
    const losers = results.filter((result) => result.status === "rejected");
    assert.equal(winners.length, 1, "exactement une mise à jour concurrente doit réussir");
    assert.equal(losers.length, 1, "l'autre mise à jour doit être rejetée");
    assert.equal(losers[0].reason.code, "VERSION_CONFLICT");
    assert.equal(getSegmentUpdateStatus(losers[0].reason), 409);

    const reread = await cleanupSession.run(`
      MATCH (:E5ConcurrencyTestNode {testRunId: $runId})
            -[r:ROAD_SEGMENT {segmentId: $segmentId, testRunId: $runId}]->
            (:E5ConcurrencyTestNode {testRunId: $runId})
      RETURN count(r) AS relationships, collect({
        version: r.version,
        updatedBy: r.updatedBy,
        condition: r.condition,
        updatedAt: toString(r.updatedAt),
        name: r.name,
        highway: r.highway,
        distanceKm: r.distanceKm,
        closed: r.closed
      }) AS states
    `, { runId, segmentId });
    const record = reread.records[0];
    assert.equal(record.get("relationships").toNumber(), 1);
    const [state] = record.get("states");
    const winner = winners[0].value;
    assert.equal(state.version.toNumber(), 2, "la version doit être incrémentée une seule fois");
    assert.equal(state.updatedBy, winner.updatedBy, "l'agent enregistré doit être le gagnant");
    assert.equal(state.condition, winner.condition);
    assert.equal(Date.parse(state.updatedAt), Date.parse(timestamp));
    assert.equal(state.name, "temporary integration fixture");
    assert.equal(state.highway, "primary");
    assert.equal(state.distanceKm, 1.25);
    assert.equal(state.closed, false);
    console.log(`Neo4j concurrency passed: winner=${winner.updatedBy}, version=${state.version.toNumber()}`);
  } finally {
    try {
      if (created) {
        await cleanupSession.executeWrite(async (tx) => {
          await tx.run(`
            MATCH (n:E5ConcurrencyTestNode {testRunId: $runId})
            DETACH DELETE n
          `, { runId });
        });
        const remaining = await cleanupSession.run(`
          MATCH (n:E5ConcurrencyTestNode {testRunId: $runId})
          RETURN count(n) AS nodes
        `, { runId });
        assert.equal(remaining.records[0].get("nodes").toNumber(), 0, "les nœuds temporaires doivent être nettoyés");
      }
    } finally {
      await Promise.all([sessionA.close(), sessionB.close(), cleanupSession.close()]);
      await driver.close();
    }
  }
});

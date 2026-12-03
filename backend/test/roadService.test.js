const test = require("node:test");
const assert = require("node:assert/strict");
require("dotenv").config();
const neo4j = require("neo4j-driver");
const {
  SEGMENT_LOCK_QUERY,
  UPDATE_SEGMENT_QUERY,
  updateSegmentInTransaction,
} = require("../src/services/segmentUpdate");
const { applyVersionedSegmentUpdate } = require("../src/services/roadService");
const { getSegmentUpdateStatus } = require("../src/controllers/roadController");
const { invalidateSegmentRouteCache } = require("../src/services/cacheService");

function makeRecord(values) {
  return { get: (field) => values[field] };
}

function createStore(initialRows = [{
  version: 1,
  updatedAt: "1970-01-01T00:00:00.000Z",
  updatedBy: "system",
  condition: "unknown",
  closed: false,
  highway: "primary",
  distanceKm: 12.5,
  name: "Existing OSM road",
}]) {
  const rows = initialRows.map((row) => ({ ...row }));
  let releasePrevious = Promise.resolve();
  return {
    rows,
    async executeWrite(operation) {
      let release;
      const previous = releasePrevious;
      releasePrevious = new Promise((resolve) => { release = resolve; });
      await previous;
      try {
        return await operation({
          async run(query, params) {
            if (query === SEGMENT_LOCK_QUERY) {
              return {
                records: rows.map((row, index) => makeRecord({
                  relationshipId: `relationship-${index}`,
                  version: neo4j.int(row.version ?? 1),
                  updatedAt: row.updatedAt ?? "1970-01-01T00:00:00.000Z",
                  updatedBy: row.updatedBy ?? "system",
                  condition: row.condition ?? "unknown",
                  closed: row.closed ?? false,
                })),
              };
            }
            if (query === UPDATE_SEGMENT_QUERY) {
              const expected = params.expectedVersion.toNumber();
              const matching = rows.filter((row) => (row.version ?? 1) === expected);
              for (const row of matching) {
                row.version = expected + 1;
                row.updatedAt = params.timestamp;
                row.updatedBy = params.updatedBy;
                if (params.condition !== null) row.condition = params.condition;
                if (params.setClosed) row.closed = params.closed;
              }
              return { records: [makeRecord({ updatedRelationships: neo4j.int(matching.length) })] };
            }
            throw new Error("Unexpected query in isolated transaction fixture.");
          },
        });
      } finally {
        release();
      }
    },
  };
}

function updateInput(overrides = {}) {
  return {
    segmentId: "way-42:0",
    expectedVersion: 1,
    condition: "good",
    timestamp: "2026-12-03T08:00:00.000Z",
    updatedBy: "agent-a",
    ...overrides,
  };
}

function runUpdate(store, input, hooks = {}) {
  return applyVersionedSegmentUpdate({
    segmentId: input.segmentId || "way-42:0",
    input,
    redisReady: hooks.redisReady ?? true,
    executeTransaction: (operation) => store.executeWrite(operation),
    clearCache: hooks.clearCache ?? (async () => {}),
    invalidateGraph: hooks.invalidateGraph ?? (() => {}),
  });
}

test("mise à jour valide fait passer la version 1 à 2", async () => {
  const store = createStore();
  const result = await runUpdate(store, updateInput());
  assert.equal(result.accepted, true);
  assert.equal(result.version, 2);
  assert.equal(store.rows[0].condition, "good");
});

test("met à jour ensemble toutes les relations orientées du même segment", async () => {
  const initial = createStore().rows[0];
  const store = createStore([initial, { ...initial }]);
  const result = await runUpdate(store, updateInput());
  assert.equal(result.updatedRelationships, 2);
  assert.deepEqual(store.rows.map((row) => row.version), [2, 2]);
  assert.deepEqual(store.rows.map((row) => row.updatedBy), ["agent-a", "agent-a"]);
});

test("deux agents sur la même version ont un seul gagnant", async () => {
  const store = createStore();
  const outcomes = await Promise.allSettled([
    runUpdate(store, updateInput({ updatedBy: "agent-a" })),
    runUpdate(store, updateInput({ updatedBy: "agent-b" })),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  const rejected = outcomes.find((outcome) => outcome.status === "rejected");
  assert.equal(rejected.reason.code, "VERSION_CONFLICT");
  assert.equal(store.rows[0].version, 2);
});

test("rejette une version obsolète", async () => {
  const store = createStore([{ ...createStore().rows[0], version: 4 }]);
  await assert.rejects(runUpdate(store, updateInput()), { code: "VERSION_CONFLICT" });
  assert.equal(store.rows[0].version, 4);
});

test("rejette un timestamp antérieur même si la version attendue correspond", async () => {
  const store = createStore([{
    ...createStore().rows[0],
    version: 1,
    updatedAt: "2026-12-03T08:01:00.000Z",
    updatedBy: "agent-a",
  }]);
  await assert.rejects(runUpdate(store, updateInput()), { code: "VERSION_CONFLICT" });
  assert.equal(store.rows[0].version, 1);
});

test("départage les timestamps égaux par identifiant agent lexicalement supérieur", async () => {
  const store = createStore([{
    ...createStore().rows[0],
    updatedAt: "2026-12-03T08:00:00.000Z",
    updatedBy: "agent-a",
  }]);
  const result = await runUpdate(store, updateInput({ updatedBy: "agent-b" }));
  assert.equal(result.version, 2);
  assert.equal(store.rows[0].updatedBy, "agent-b");

  await assert.rejects(
    runUpdate(store, updateInput({ expectedVersion: 2, updatedBy: "agent-a" })),
    { code: "VERSION_CONFLICT" },
  );
  assert.equal(store.rows[0].version, 2);
});

test("ne touche pas Redis si la transaction Neo4j échoue", async () => {
  let invalidations = 0;
  await assert.rejects(applyVersionedSegmentUpdate({
    segmentId: "way-42:0",
    input: updateInput(),
    redisReady: true,
    executeTransaction: async () => { throw new Error("Neo4j transaction failed"); },
    clearCache: async () => { invalidations++; },
    invalidateGraph: () => {},
  }), /Neo4j transaction failed/);
  assert.equal(invalidations, 0);
});

test("invalide le cache après commit accepté seulement", async () => {
  const store = createStore();
  const events = [];
  const result = await runUpdate(store, updateInput(), {
    clearCache: async (id) => { events.push(`redis:${id}`); },
    invalidateGraph: () => events.push("graph"),
  });
  assert.deepEqual(events, ["redis:way-42:0"]);
  assert.equal(result.version, 2);

  await assert.rejects(runUpdate(store, updateInput(), {
    clearCache: async () => { events.push("redis-stale"); },
  }), { code: "VERSION_CONFLICT" });
  assert.deepEqual(events, ["redis:way-42:0"]);
});

test("invalide uniquement les clés d'itinéraires contenant le segment modifié", async () => {
  const entries = new Map([
    ["routesnord:v2:route:uses-it", JSON.stringify({ segments: [{ segmentId: "way-42:0" }] })],
    ["routesnord:v2:route:other", JSON.stringify({ segments: [{ segmentId: "way-99:0" }] })],
    ["unrelated:key", "untouched"],
  ]);
  const deleted = [];
  const client = {
    isReady: true,
    async *scanIterator({ MATCH }) {
      for (const key of entries.keys()) if (key.startsWith(MATCH.slice(0, -1))) yield key;
    },
    async get(key) { return entries.get(key); },
    async del(key) { deleted.push(key); return entries.delete(key) ? 1 : 0; },
  };
  const result = await invalidateSegmentRouteCache("way-42:0", client);
  assert.deepEqual(result, { deletedCount: 1 });
  assert.deepEqual(deleted, ["routesnord:v2:route:uses-it"]);
  assert.equal(entries.has("routesnord:v2:route:other"), true);
  assert.equal(entries.has("unrelated:key"), true);
});

test("préserve les propriétés OSM existantes et initialise seulement les champs manquants", async () => {
  const store = createStore([{
    version: null,
    updatedAt: null,
    updatedBy: null,
    condition: null,
    closed: false,
    highway: "primary",
    distanceKm: 12.5,
    name: "Existing OSM road",
    surface: "asphalt",
  }]);
  const result = await runUpdate(store, updateInput());
  assert.equal(result.version, 2);
  assert.equal(store.rows[0].highway, "primary");
  assert.equal(store.rows[0].distanceKm, 12.5);
  assert.equal(store.rows[0].name, "Existing OSM road");
  assert.equal(store.rows[0].surface, "asphalt");
  assert.equal(store.rows[0].updatedBy, "agent-a");
});

test("refuse timestamps sans fuseau, dates invalides et versions incorrectes", async () => {
  const store = createStore();
  await assert.rejects(runUpdate(store, updateInput({ timestamp: "2026-12-03T08:00:00" })), { code: "INVALID_SEGMENT_UPDATE" });
  await assert.rejects(runUpdate(store, updateInput({ timestamp: "2026-02-30T08:00:00Z" })), { code: "INVALID_SEGMENT_UPDATE" });
  await assert.rejects(runUpdate(store, updateInput({ expectedVersion: 1.5 })), { code: "INVALID_SEGMENT_UPDATE" });
});

test("mappe les erreurs API en 400, 409 et 503", () => {
  assert.equal(getSegmentUpdateStatus({ code: "INVALID_SEGMENT_UPDATE" }), 400);
  assert.equal(getSegmentUpdateStatus({ code: "VERSION_CONFLICT" }), 409);
  assert.equal(getSegmentUpdateStatus({ code: "INCONSISTENT_SEGMENT_STATE" }), 409);
  assert.equal(getSegmentUpdateStatus({ code: "CACHE_INVALIDATION_FAILED" }), 503);
});

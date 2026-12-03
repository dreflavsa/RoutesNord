const neo4j = require("neo4j-driver");
const { driver } = require("../config/neo4j");
const { redisClient } = require("../config/redis");
const { invalidateSegmentRouteCache } = require("./cacheService");
const { invalidateGraphCache } = require("./routeService");
const { validateSegmentUpdate, updateSegmentInTransaction } = require("./segmentUpdate");

async function getClosedSegments() {
  const session = driver.session();
  try {
    const result = await session.run(`
      MATCH (a:Intersection)-[r:ROAD_SEGMENT]->(b:Intersection)
      WHERE r.closed = true
      RETURN toString(r.segmentId) AS segmentId, r.name AS name, r.highway AS highway,
             collect(DISTINCT a.osmId) AS fromOsmIds, collect(DISTINCT b.osmId) AS toOsmIds,
             count(r) AS directedSegments
      ORDER BY segmentId
    `);
    return result.records.map((record) => ({
      segmentId: record.get("segmentId"),
      name: record.get("name"),
      highway: record.get("highway"),
      fromOsmIds: record.get("fromOsmIds"),
      toOsmIds: record.get("toOsmIds"),
      directedSegments: record.get("directedSegments").toNumber(),
    }));
  } finally {
    await session.close();
  }
}

async function getSegmentState(segmentId) {
  if (typeof segmentId !== "string" || !segmentId.trim()) {
    const error = new Error("segmentId est obligatoire.");
    error.code = "INVALID_SEGMENT_UPDATE";
    throw error;
  }
  const session = driver.session();
  try {
    const result = await session.run(`
      MATCH ()-[r:ROAD_SEGMENT]->()
      WHERE toString(r.segmentId) = $segmentId
      RETURN coalesce(r.version, 1) AS version,
             toString(coalesce(r.updatedAt, datetime({epochMillis: 0}))) AS updatedAt,
             coalesce(r.updatedBy, "system") AS updatedBy,
             coalesce(r.condition, "unknown") AS condition,
             coalesce(r.closed, false) AS closed
      ORDER BY elementId(r)
    `, { segmentId: segmentId.trim() });
    if (result.records.length === 0) {
      const error = new Error(`Segment inconnu : ${segmentId}.`);
      error.code = "SEGMENT_NOT_FOUND";
      throw error;
    }
    const rows = result.records.map((record) => ({
      version: neo4j.isInt(record.get("version")) ? record.get("version").toNumber() : record.get("version"),
      updatedAt: record.get("updatedAt"),
      updatedBy: record.get("updatedBy"),
      condition: record.get("condition"),
      closed: record.get("closed"),
    }));
    if (rows.some((row) => JSON.stringify(row) !== JSON.stringify(rows[0]))) {
      const error = new Error("Les relations orientées du segment ont un état incohérent.");
      error.code = "INCONSISTENT_SEGMENT_STATE";
      throw error;
    }
    return { segmentId: segmentId.trim(), ...rows[0], directedRelationships: rows.length };
  } finally {
    await session.close();
  }
}

async function updateSegmentState(segmentId, input) {
  const session = driver.session();
  try {
    return await applyVersionedSegmentUpdate({
      segmentId,
      input,
      redisReady: redisClient.isReady,
      executeTransaction: (operation) => session.executeWrite(operation),
      clearCache: (id) => invalidateSegmentRouteCache(id),
      invalidateGraph: invalidateGraphCache,
    });
  } finally {
    await session.close();
  }
}

async function applyVersionedSegmentUpdate({
  segmentId,
  input,
  redisReady,
  executeTransaction,
  clearCache,
  invalidateGraph,
}) {
  const requested = { ...input, segmentId };
  validateSegmentUpdate(requested);
  const normalizedId = segmentId.trim();
  if (!redisReady) {
    const error = new Error("Redis doit être disponible pour invalider le cache après la mise à jour.");
    error.code = "REDIS_UNAVAILABLE";
    throw error;
  }

  const outcome = await executeTransaction((tx) => updateSegmentInTransaction(tx, requested));
  if (!outcome.accepted) {
    if (outcome.reason === "SEGMENT_NOT_FOUND") {
      const error = new Error(`Segment inconnu : ${normalizedId}.`);
      error.code = "SEGMENT_NOT_FOUND";
      throw error;
    }
    const error = new Error(outcome.reason === "STALE_TIMESTAMP"
      ? "La mise à jour est antérieure ou égale à l'état enregistré."
      : "La version attendue ne correspond plus à la version actuelle.");
    error.code = "VERSION_CONFLICT";
    error.conflict = outcome;
    throw error;
  }

  if (outcome.graphChanged) invalidateGraph();
  try {
    await clearCache(normalizedId);
  } catch (cause) {
    const error = new Error("La mise à jour est validée, mais l'invalidation du cache Redis a échoué.", { cause });
    error.code = "CACHE_INVALIDATION_FAILED";
    error.committed = true;
    error.update = outcome;
    throw error;
  }
  return outcome;
}

async function setSegmentClosed(segmentId, input) {
  if (typeof input.closed !== "boolean") {
    const error = new Error("closed doit être un booléen.");
    error.code = "INVALID_SEGMENT_UPDATE";
    throw error;
  }
  return updateSegmentState(segmentId, { ...input, closed: input.closed });
}

module.exports = {
  getClosedSegments,
  getSegmentState,
  updateSegmentState,
  applyVersionedSegmentUpdate,
  setSegmentClosed,
};

const neo4j = require("neo4j-driver");

const SEGMENT_LOCK_QUERY = `
  MATCH ()-[r:ROAD_SEGMENT]->()
  WHERE toString(r.segmentId) = $segmentId
  WITH r ORDER BY elementId(r)
  // The read-modify-write on version acquires the relationship lock before the
  // transaction checks the caller's expected version.
  SET r.version = coalesce(r.version, 1),
      r.updatedAt = coalesce(r.updatedAt, datetime({epochMillis: 0})),
      r.updatedBy = coalesce(r.updatedBy, "system"),
      r.condition = coalesce(r.condition, "unknown")
  RETURN elementId(r) AS relationshipId, r.version AS version,
         toString(r.updatedAt) AS updatedAt, r.updatedBy AS updatedBy,
         r.condition AS condition, coalesce(r.closed, false) AS closed
`;

const UPDATE_SEGMENT_QUERY = `
  MATCH ()-[r:ROAD_SEGMENT]->()
  WHERE toString(r.segmentId) = $segmentId AND r.version = $expectedVersion
  SET r.version = r.version + 1,
      r.updatedAt = datetime($timestamp),
      r.updatedBy = $updatedBy,
      r.condition = CASE WHEN $condition IS NULL THEN r.condition ELSE $condition END,
      r.closed = CASE WHEN $setClosed THEN $closed ELSE r.closed END,
      r.closedAt = CASE
        WHEN NOT $setClosed THEN r.closedAt
        WHEN $closed THEN datetime($timestamp)
        ELSE null
      END
  RETURN count(r) AS updatedRelationships
`;

function validationError(message) {
  const error = new Error(message);
  error.code = "INVALID_SEGMENT_UPDATE";
  return error;
}

function parseTimestamp(value) {
  if (typeof value !== "string") throw validationError("timestamp doit être une date ISO 8601.");
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/);
  if (!match) throw validationError("timestamp doit respecter ISO 8601 avec fuseau et au plus une précision milliseconde.");
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth ||
      hour > 23 || minute > 59 || second > 59 ||
      (zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59))) {
    throw validationError("timestamp contient une date ou une heure invalide.");
  }
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch)) throw validationError("timestamp est invalide.");
  return { epoch, iso: new Date(epoch).toISOString() };
}

function validateSegmentUpdate(input) {
  if (typeof input.segmentId !== "string" || !input.segmentId.trim()) {
    throw validationError("segmentId est obligatoire.");
  }
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw validationError("expectedVersion doit être un entier positif sûr.");
  }
  if (input.condition !== undefined &&
      (typeof input.condition !== "string" || !input.condition.trim() || input.condition.trim().length > 64)) {
    throw validationError("condition doit être une chaîne non vide de 64 caractères maximum.");
  }
  if (input.closed !== undefined && typeof input.closed !== "boolean") {
    throw validationError("closed doit être un booléen lorsqu'il est fourni.");
  }
  if (input.condition === undefined && input.closed === undefined) {
    throw validationError("condition ou closed doit être fourni.");
  }
  if (typeof input.updatedBy !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.updatedBy)) {
    throw validationError("updatedBy doit être un identifiant ASCII de 1 à 128 caractères.");
  }
  const timestamp = parseTimestamp(input.timestamp);
  return {
    segmentId: input.segmentId.trim(),
    expectedVersion: input.expectedVersion,
    condition: input.condition === undefined ? null : input.condition.trim(),
    closed: input.closed ?? false,
    setClosed: input.closed !== undefined,
    updatedBy: input.updatedBy,
    timestamp: timestamp.iso,
    timestampEpoch: timestamp.epoch,
  };
}

function neo4jIntegerToSafeNumber(value, field) {
  const number = neo4j.isInt(value) ? value.toNumber() : value;
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error(`Valeur ${field} invalide dans Neo4j.`);
  }
  return number;
}

function timestampEpoch(value) {
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch)) throw new Error("updatedAt contient une date invalide dans Neo4j.");
  return epoch;
}

function compareUpdateOrder(update, current) {
  const storedEpoch = timestampEpoch(current.updatedAt);
  if (update.timestampEpoch !== storedEpoch) return update.timestampEpoch > storedEpoch ? 1 : -1;
  if (update.updatedBy === current.updatedBy) return 0;
  return update.updatedBy > current.updatedBy ? 1 : -1;
}

function conflict(reason, currentVersion, updatedAt, updatedBy) {
  return { accepted: false, reason, currentVersion, updatedAt, updatedBy };
}

function throwConflict(reason, currentVersion, updatedAt, updatedBy) {
  const error = new Error(reason === "STALE_TIMESTAMP"
    ? "La mise à jour est antérieure ou égale à l'état enregistré."
    : "La version attendue ne correspond plus à la version actuelle.");
  error.code = "VERSION_CONFLICT";
  error.conflict = conflict(reason, currentVersion, updatedAt, updatedBy);
  throw error;
}

async function updateSegmentInTransaction(tx, input) {
  const update = validateSegmentUpdate(input);
  const lockResult = await tx.run(SEGMENT_LOCK_QUERY, { segmentId: update.segmentId });
  if (lockResult.records.length === 0) {
    return { accepted: false, reason: "SEGMENT_NOT_FOUND" };
  }

  const currentRows = lockResult.records.map((record) => ({
    version: neo4jIntegerToSafeNumber(record.get("version"), "version"),
    updatedAt: record.get("updatedAt"),
    updatedBy: record.get("updatedBy"),
    condition: record.get("condition"),
    closed: record.get("closed"),
  }));
  const versions = new Set(currentRows.map((row) => row.version));
  if (versions.size !== 1) {
    const error = new Error("Les relations orientées du segment ont des versions différentes.");
    error.code = "INCONSISTENT_SEGMENT_STATE";
    error.conflict = conflict("INCONSISTENT_SEGMENT_VERSION", Math.max(...versions));
    throw error;
  }
  const currentVersion = currentRows[0].version;
  if (currentVersion !== update.expectedVersion) {
    throwConflict("VERSION_CONFLICT", currentVersion, currentRows[0].updatedAt, currentRows[0].updatedBy);
  }

  const orderings = currentRows.map((row) => compareUpdateOrder(update, row));
  if (orderings.some((ordering) => ordering <= 0)) {
    throwConflict("STALE_TIMESTAMP", currentVersion, currentRows[0].updatedAt, currentRows[0].updatedBy);
  }

  const updateResult = await tx.run(UPDATE_SEGMENT_QUERY, {
    segmentId: update.segmentId,
    expectedVersion: neo4j.int(update.expectedVersion),
    timestamp: update.timestamp,
    updatedBy: update.updatedBy,
    condition: update.condition,
    setClosed: update.setClosed,
    closed: update.closed,
  });
  const countValue = updateResult.records[0].get("updatedRelationships");
  const updatedRelationships = neo4j.isInt(countValue) ? countValue.toNumber() : countValue;
  if (!Number.isSafeInteger(updatedRelationships) || updatedRelationships < 0) {
    throw new Error("Nombre de relations mises à jour invalide dans Neo4j.");
  }
  if (updatedRelationships !== lockResult.records.length) {
    throwConflict("VERSION_CONFLICT", currentVersion, currentRows[0].updatedAt, currentRows[0].updatedBy);
  }
  return {
    accepted: true,
    segmentId: update.segmentId,
    version: currentVersion + 1,
    timestamp: update.timestamp,
    updatedBy: update.updatedBy,
    condition: update.condition ?? currentRows[0].condition,
    closed: update.setClosed ? update.closed : currentRows[0].closed,
    updatedRelationships,
    graphChanged: update.setClosed && currentRows.some((row) => row.closed !== update.closed),
  };
}

module.exports = {
  SEGMENT_LOCK_QUERY,
  UPDATE_SEGMENT_QUERY,
  parseTimestamp,
  validateSegmentUpdate,
  compareUpdateOrder,
  throwConflict,
  updateSegmentInTransaction,
};

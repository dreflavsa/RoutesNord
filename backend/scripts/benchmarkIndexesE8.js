const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const neo4j = require("neo4j-driver");

const INDEX_NAMES = ["routesnord_e8_intersection_osmid_idx", "routesnord_e8_city_name_idx"];
const MAX_REPETITIONS = 100;
const MAX_BATCH_SIZE = 1000;

const QUERIES = [
  {
    key: "intersectionCoordinates",
    title: "Coordonnées d'intersections par osmId",
    cypher: `
      MATCH (i:Intersection)
      WHERE i.osmId IN $osmIds
      RETURN i.osmId AS osmId, i.latitude AS latitude, i.longitude AS longitude
      ORDER BY osmId
    `,
    parameters: ({ intersections }) => ({
      osmIds: intersections.filter((_, index) => index % Math.max(1, Math.ceil(intersections.length / 500)) === 0)
        .map(({ osmId }) => osmId),
    }),
    index: {
      name: INDEX_NAMES[0],
      cypher: `CREATE RANGE INDEX ${INDEX_NAMES[0]} FOR (i:Intersection) ON (i.osmId)`,
    },
    reason: "Reproduit la recherche IN utilisée par getIntersectionCoordinates; osmId est la clé d'accès aux intersections et a déjà une contrainte unique dans le schéma RoutesNord réel.",
  },
  {
    key: "cityAccessPoints",
    title: "Points d'accès des villes par nom",
    cypher: `
      MATCH (c:City)-[access:HAS_ACCESS_POINT]->(i:Intersection)
      WHERE c.name IN $names AND coalesce(access.active, true) = true
      RETURN c.name AS city, i.osmId AS osmId
      ORDER BY city
    `,
    parameters: ({ cities }) => ({ names: cities.slice(0, Math.min(3, cities.length)).map(({ name }) => name) }),
    index: {
      name: INDEX_NAMES[1],
      cypher: `CREATE RANGE INDEX ${INDEX_NAMES[1]} FOR (c:City) ON (c.name)`,
    },
    reason: "Reproduit la recherche de villes par nom utilisée par assignCityAccessPoints; City.name n'a pas d'index dédié dans le schéma observé.",
  },
];

function parseArguments(args) {
  const values = new Map();
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!["--dataset", "--report", "--repetitions", "--warmups"].includes(key) || values.has(key)) {
      throw new Error(`Argument inconnu ou dupliqué : ${key}`);
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Valeur manquante pour ${key}.`);
    values.set(key, value);
    index += 1;
  }
  for (const required of ["--dataset", "--report"]) {
    if (!values.has(required)) throw new Error(`Argument requis manquant : ${required}`);
  }
  const integer = (key, fallback, min, max) => {
    if (!values.has(key)) return fallback;
    if (!/^\d+$/.test(values.get(key))) throw new Error(`${key} doit être un entier.`);
    const value = Number(values.get(key));
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`${key} doit être entre ${min} et ${max}.`);
    }
    return value;
  };
  return {
    datasetDirectory: path.resolve(values.get("--dataset")),
    reportPath: path.resolve(values.get("--report")),
    repetitions: integer("--repetitions", 7, 3, MAX_REPETITIONS),
    warmups: integer("--warmups", 2, 0, 20),
  };
}

function readJsonLines(filePath) {
  const contents = fs.readFileSync(filePath, "utf8").trim();
  if (!contents) return [];
  return contents.split(/\r?\n/).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`JSONL invalide dans ${path.basename(filePath)} ligne ${index + 1}: ${error.message}`);
    }
  });
}

function readDataset(directory) {
  const manifestPath = path.join(directory, "manifest.json");
  if (!fs.existsSync(manifestPath)) throw new Error("manifest.json absent : fournissez un jeu généré par E7.");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.source !== "RoutesNord synthetic generator" || manifest.formatVersion !== 1) {
    throw new Error("Le manifeste ne correspond pas au format synthétique E7.");
  }
  const intersections = readJsonLines(path.join(directory, "intersections.jsonl"));
  const roads = readJsonLines(path.join(directory, "road_segments.jsonl"));
  const cities = readJsonLines(path.join(directory, "cities.jsonl"));
  if (!intersections.length || !roads.length || !cities.length) {
    throw new Error("Le jeu E7 doit contenir au moins une intersection, un segment et une ville.");
  }
  if (intersections.length !== manifest.counts?.intersections ||
      roads.length !== manifest.counts?.roadSegments ||
      cities.length !== manifest.counts?.cities) {
    throw new Error("Les volumes des JSONL ne correspondent pas au manifeste E7.");
  }
  const nodeIds = new Set();
  for (const intersection of intersections) {
    if (typeof intersection.osmId !== "string" ||
        !Number.isFinite(intersection.latitude) || !Number.isFinite(intersection.longitude) ||
        nodeIds.has(intersection.osmId)) {
      throw new Error("Intersection E7 invalide ou osmId dupliqué.");
    }
    nodeIds.add(intersection.osmId);
  }
  const segmentIds = new Set();
  for (const road of roads) {
    if (typeof road.segmentId !== "string" || segmentIds.has(road.segmentId) ||
        !nodeIds.has(road.fromOsmId) || !nodeIds.has(road.toOsmId) ||
        typeof road.distanceKm !== "number" || !Number.isFinite(road.distanceKm) ||
        road.distanceKm <= 0) {
      throw new Error("Segment E7 invalide, dupliqué ou avec une extrémité inconnue.");
    }
    segmentIds.add(road.segmentId);
  }
  for (const city of cities) {
    if (typeof city.name !== "string" || !city.name ||
        !nodeIds.has(city.accessPointOsmId)) {
      throw new Error("Ville E7 invalide ou point d'accès inconnu.");
    }
  }
  return { manifest, intersections, roads, cities };
}

function summarize(values) {
  if (!values.length) throw new Error("Aucune répétition mesurée.");
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    repetitions: values.length,
    meanMs: values.reduce((sum, value) => sum + value, 0) / values.length,
    medianMs: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    samplesMs: values,
  };
}

function percentGain(beforeMs, afterMs) {
  if (beforeMs === 0) return null;
  return ((beforeMs - afterMs) / beforeMs) * 100;
}

function canonicalValue(value) {
  if (neo4j.isInt(value)) return value.toString();
  if (value instanceof neo4j.types.Node || value instanceof neo4j.types.Relationship) {
    return value.properties;
  }
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]));
  }
  return value;
}

function resultDigest(records) {
  const values = records.map((record) => canonicalValue(record.toObject()));
  return {
    rowCount: values.length,
    sha256: crypto.createHash("sha256").update(JSON.stringify(values)).digest("hex"),
  };
}

function serializePlan(plan) {
  if (!plan) return null;
  const clean = (value) => {
    if (neo4j.isInt(value)) return value.toString();
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === "object") {
      if (typeof value.toObject === "function") return clean(value.toObject());
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
    }
    return value;
  };
  return clean(plan);
}

function summarizePlan(plan) {
  const operators = [];
  const walk = (item) => {
    if (!item) return;
    operators.push({
      operatorType: item.operatorType,
      dbHits: neo4j.isInt(item.dbHits) ? item.dbHits.toNumber() : item.dbHits ?? null,
      rows: neo4j.isInt(item.rows) ? item.rows.toNumber() : item.rows ?? null,
      pageCacheHits: neo4j.isInt(item.pageCacheHits) ? item.pageCacheHits.toNumber() : item.pageCacheHits ?? null,
      pageCacheMisses: neo4j.isInt(item.pageCacheMisses) ? item.pageCacheMisses.toNumber() : item.pageCacheMisses ?? null,
    });
    for (const child of item.children ?? []) walk(child);
  };
  walk(plan);
  return operators;
}

function validateTargetEnvironment(env) {
  const uri = env.NEO4J_E8_URI;
  const user = env.NEO4J_E8_USER;
  const password = env.NEO4J_E8_PASSWORD;
  const database = env.NEO4J_E8_DATABASE;
  if (!uri || !user || !password || !database) {
    throw new Error("Définissez explicitement NEO4J_E8_URI, NEO4J_E8_USER, NEO4J_E8_PASSWORD et NEO4J_E8_DATABASE vers un Neo4j isolé.");
  }
  let host;
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "bolt:") throw new Error();
    host = parsed.hostname.replace(/^\[|\]$/g, "");
  } catch {
    throw new Error("NEO4J_E8_URI doit être une URI Bolt directe valide.");
  }
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error("Refus : le benchmark E8 exige un Neo4j loopback explicitement isolé.");
  }
  if (!/^routesnord-e8-[a-z0-9-]+$/.test(database)) {
    throw new Error("Refus : NEO4J_E8_DATABASE doit commencer par routesnord-e8-.");
  }
  return { uri, user, password, database };
}

async function assertEmptyIsolatedDatabase(session) {
  const record = (await session.run(`
    MATCH (n)
    OPTIONAL MATCH (n)-[r]-()
    RETURN count(DISTINCT n) AS nodes, count(DISTINCT r) AS relationships,
           collect(DISTINCT labels(n)) AS labels
  `)).records[0];
  if (record.get("nodes").toNumber() !== 0 || record.get("relationships").toNumber() !== 0) {
    throw new Error("Refus : la base E8 n'est pas vide; aucune donnée ne sera touchée.");
  }
  const constraints = await session.run("SHOW CONSTRAINTS");
  if (constraints.records.length) {
    throw new Error("Refus : la base E8 contient déjà des contraintes; utilisez une base de test neuve.");
  }
  const indexes = await session.run("SHOW INDEXES");
  const conflicting = indexes.records.filter((row) =>
    INDEX_NAMES.includes(row.get("name")) ||
    (row.get("labelsOrTypes") || []).some((label) => ["Intersection", "City"].includes(label)));
  if (conflicting.length) {
    throw new Error("Refus : des index E8 ou des index Intersection/City préexistent; aucun index ne sera touché.");
  }
}

async function importFixture(session, dataset, runId) {
  const intersectionRows = dataset.intersections.map((row) => ({ ...row, e8RunId: runId }));
  const cityRows = dataset.cities.map((row) => ({ ...row, e8RunId: runId }));
  for (let offset = 0; offset < intersectionRows.length; offset += MAX_BATCH_SIZE) {
    await session.executeWrite((tx) => tx.run(`
      UNWIND $rows AS row
      CREATE (i:Intersection {osmId: row.osmId, latitude: row.latitude,
        longitude: row.longitude, source: row.source, e8RunId: row.e8RunId})
    `, { rows: intersectionRows.slice(offset, offset + MAX_BATCH_SIZE) }));
  }
  for (let offset = 0; offset < cityRows.length; offset += MAX_BATCH_SIZE) {
    await session.executeWrite((tx) => tx.run(`
      UNWIND $rows AS row
      MATCH (i:Intersection {osmId: row.accessPointOsmId, e8RunId: row.e8RunId})
      CREATE (c:City {id: row.id, name: row.name, region: row.region,
        latitude: row.latitude, longitude: row.longitude, source: row.source,
        e8RunId: row.e8RunId})
      CREATE (c)-[:HAS_ACCESS_POINT {active: true, e8RunId: row.e8RunId}]->(i)
    `, { rows: cityRows.slice(offset, offset + MAX_BATCH_SIZE) }));
  }
  for (let offset = 0; offset < dataset.roads.length; offset += MAX_BATCH_SIZE) {
    const rows = dataset.roads.slice(offset, offset + MAX_BATCH_SIZE).map((road) => ({
      ...road,
      reverse: road.oneway !== "yes",
      e8RunId: runId,
    }));
    await session.executeWrite((tx) => tx.run(`
      UNWIND $rows AS row
      MATCH (a:Intersection {osmId: row.fromOsmId, e8RunId: row.e8RunId})
      MATCH (b:Intersection {osmId: row.toOsmId, e8RunId: row.e8RunId})
      CREATE (a)-[forward:ROAD_SEGMENT {segmentId: row.segmentId,
        distanceKm: row.distanceKm, highway: row.highway, maxspeed: row.maxspeed,
        closed: false, e8RunId: row.e8RunId}]->(b)
      FOREACH (_ IN CASE WHEN row.reverse THEN [1] ELSE [] END |
        CREATE (b)-[:ROAD_SEGMENT {segmentId: row.segmentId,
          distanceKm: row.distanceKm, highway: row.highway, maxspeed: row.maxspeed,
          closed: false, e8RunId: row.e8RunId}]->(a))
    `, { rows }));
  }
}

async function runOne(session, query, parameters) {
  const started = process.hrtime.bigint();
  const result = await session.run(query, parameters);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  return { elapsedMs, digest: resultDigest(result.records), summary: result.summary };
}

async function explainAndProfile(session, query, parameters) {
  const explained = await session.run(`EXPLAIN ${query}`, parameters);
  const profiled = await session.run(`PROFILE ${query}`, parameters);
  return {
    explain: serializePlan(explained.summary.plan),
    profile: serializePlan(profiled.summary.profile),
    profileOperators: summarizePlan(profiled.summary.profile),
    result: resultDigest(profiled.records),
  };
}

async function measurePhase(session, dataset, repetitions, warmups) {
  const results = {};
  for (const query of QUERIES) {
    const parameters = query.parameters(dataset);
    for (let index = 0; index < warmups; index += 1) {
      await runOne(session, query.cypher, parameters);
    }
    const timings = [];
    let expectedDigest;
    for (let index = 0; index < repetitions; index += 1) {
      const measured = await runOne(session, query.cypher, parameters);
      if (expectedDigest && JSON.stringify(measured.digest) !== JSON.stringify(expectedDigest)) {
        throw new Error(`${query.key}: les résultats ont varié pendant les répétitions.`);
      }
      expectedDigest = measured.digest;
      timings.push(measured.elapsedMs);
    }
    const plans = await explainAndProfile(session, query.cypher, parameters);
    if (JSON.stringify(plans.result) !== JSON.stringify(expectedDigest)) {
      throw new Error(`${query.key}: PROFILE retourne des résultats différents des mesures.`);
    }
    results[query.key] = {
      title: query.title,
      query: query.cypher.trim(),
      index: query.index.name,
      reason: query.reason,
      result: expectedDigest,
      timing: summarize(timings),
      plans,
    };
  }
  return results;
}

async function awaitIndexOnline(session, index) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const result = await session.run("SHOW INDEXES YIELD name, id, state WHERE name = $name RETURN id, state", { name: index.name });
    const record = result.records[0];
    if (record) index.id = record.get("id").toString();
    if (record?.get("state") === "ONLINE") return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Index ${index.name} n'est pas passé ONLINE dans le délai imparti.`);
}

async function cleanup(session, runId, createdIndexes) {
  const failures = [];
  try {
    await session.executeWrite((tx) => tx.run(`
      MATCH (n)
      WHERE n.e8RunId = $runId
      DETACH DELETE n
    `, { runId }));
    const remaining = await session.run("MATCH (n) WHERE n.e8RunId = $runId RETURN count(n) AS count", { runId });
    if (remaining.records[0].get("count").toNumber() !== 0) throw new Error("Données de fixture non nettoyées.");
  } catch (error) {
    failures.push(`nettoyage fixture: ${error.message}`);
  }
  for (const index of [...createdIndexes].reverse()) {
    try {
      const current = await session.run(
        "SHOW INDEXES YIELD name, id WHERE name = $name RETURN id",
        { name: index.name },
      );
      if (!current.records.length) continue;
      if (!index.id || current.records[0].get("id").toString() !== index.id) {
        failures.push(`l'index ${index.name} a changé d'identité; refus de supprimer un objet non prouvé comme créé par ce run`);
        continue;
      }
      await session.run(`DROP INDEX ${index.name}`);
    } catch (error) {
      failures.push(`suppression de l'index créé ${index.name}: ${error.message}`);
    }
  }
  return failures;
}

async function benchmark({ options, env = process.env }) {
  const target = validateTargetEnvironment(env);
  const relativeReportPath = path.relative(options.datasetDirectory, options.reportPath);
  if (!relativeReportPath.startsWith("..") && !path.isAbsolute(relativeReportPath)) {
    throw new Error("Le rapport E8 ne peut pas être écrit dans le répertoire du jeu E7.");
  }
  if (fs.existsSync(options.reportPath)) {
    throw new Error("Le rapport existe déjà; choisissez un nouveau chemin, il ne sera pas écrasé.");
  }
  const dataset = readDataset(options.datasetDirectory);
  const driver = neo4j.driver(target.uri, neo4j.auth.basic(target.user, target.password));
  const session = driver.session({ database: target.database });
  const runId = crypto.randomUUID();
  const createdIndexes = [];
  const startedAt = new Date().toISOString();
  let fixtureCreated = false;
  let fixturePreparationMs = null;
  let report;
  let failure;
  try {
    await driver.verifyConnectivity();
    await assertEmptyIsolatedDatabase(session);
    fixtureCreated = true;
    const preparationStarted = process.hrtime.bigint();
    await importFixture(session, dataset, runId);
    const counts = (await session.run(`
      MATCH (n)
      WHERE n.e8RunId = $runId
      WITH labels(n) AS labels, count(*) AS count
      RETURN labels, count ORDER BY labels
    `, { runId })).records.map((record) => ({
      labels: record.get("labels"),
      count: record.get("count").toNumber(),
    }));
    const directedRelationships = (await session.run(`
      MATCH ()-[r:ROAD_SEGMENT {e8RunId: $runId}]->()
      RETURN count(r) AS count
    `, { runId })).records[0].get("count").toNumber();
    if (directedRelationships !== dataset.manifest.counts.directedRelationshipsAfterImport) {
      throw new Error(`Le nombre de relations routières importées est incohérent (${directedRelationships}).`);
    }
    fixturePreparationMs = Number(process.hrtime.bigint() - preparationStarted) / 1e6;

    const before = await measurePhase(session, dataset, options.repetitions, options.warmups);
    const indexCreation = {};
    for (const query of QUERIES) {
      const createStarted = process.hrtime.bigint();
      const existing = await session.run("SHOW INDEXES YIELD name WHERE name = $name RETURN name", { name: query.index.name });
      if (existing.records.length) throw new Error(`Index ${query.index.name} existe déjà; refus de le réutiliser ou supprimer.`);
      await session.run(query.index.cypher);
      const createdIndex = { name: query.index.name, id: null };
      createdIndexes.push(createdIndex);
      await awaitIndexOnline(session, createdIndex);
      indexCreation[query.index.name] = Number(process.hrtime.bigint() - createStarted) / 1e6;
    }
    const after = await measurePhase(session, dataset, options.repetitions, options.warmups);
    const comparison = {};
    for (const query of QUERIES) {
      const first = before[query.key];
      const second = after[query.key];
      if (JSON.stringify(first.result) !== JSON.stringify(second.result)) {
        throw new Error(`${query.key}: les résultats diffèrent avant/après indexation.`);
      }
      comparison[query.key] = {
        before: first.timing,
        after: second.timing,
        gainPercentMean: percentGain(first.timing.meanMs, second.timing.meanMs),
        gainPercentMedian: percentGain(first.timing.medianMs, second.timing.medianMs),
        identicalResults: true,
        result: first.result,
      };
    }
    report = {
      formatVersion: 1,
      task: "RoutesNord E8 synthetic isolated index benchmark",
      startedAt,
      completedAt: new Date().toISOString(),
      isolation: {
        database: target.database,
        uri: target.uri,
        requirement: "Loopback only; empty DB; no application constraints or Intersection/City indexes before fixture.",
        runId,
      },
      dataset: {
        source: dataset.manifest.source,
        seed: dataset.manifest.seed,
        counts: dataset.manifest.counts,
        importedFixtureCounts: { nodes: counts, directedRoadRelationships: directedRelationships },
      },
      protocol: {
        repetitions: options.repetitions,
        warmups: options.warmups,
        dataUnchangedBetweenPhases: true,
        resultEqualityVerified: true,
        note: "Before phase is measured before target index creation; phase timings include Bolt round-trip and result materialization, exclude fixture preparation and index creation. Warmups reduce first-run effects but shared page cache can favor the second phase.",
      },
      queryJustification: QUERIES.map(({ key, title, reason, index }) => ({ key, title, reason, index: index.name })),
      indexCreationMs: indexCreation,
      fixturePreparationMs,
      comparison,
      before,
      after,
      cleanup: { fixtureNodesDeleted: fixtureCreated, createdIndexesDropped: createdIndexes.map(({ name }) => name) },
      limitations: [
        "Measurements use a temporary E7 graph and an isolated Neo4j instance; they are not a production-network benchmark.",
        "Before/after share the same Neo4j process and page cache; warmups and query order are fixed, so cache warming can bias the after phase.",
        "Index population time is reported separately and excluded from query latency.",
        "The City.name access-path query uses exact matching; production route lookup currently applies toLower(c.name), so that query shape will not necessarily use a plain City.name index.",
        "Intersection.osmId already has a uniqueness constraint/index in the observed RoutesNord schema; the isolated baseline intentionally omits it to measure the index effect without altering production.",
      ],
    };
  } catch (error) {
    failure = error;
  } finally {
    const cleanupFailures = fixtureCreated ? await cleanup(session, runId, createdIndexes) : [];
    await session.close();
    await driver.close();
    if (cleanupFailures.length) {
      const suffix = cleanupFailures.join("; ");
      failure = failure ? new Error(`${failure.message}; ${suffix}`) : new Error(suffix);
    }
  }
  if (failure) throw failure;

  fs.mkdirSync(path.dirname(options.reportPath), { recursive: true });
  fs.writeFileSync(options.reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
  return report;
}

if (require.main === module) {
  try {
    const options = parseArguments(process.argv.slice(2));
    benchmark({ options }).then((report) => {
      for (const [key, result] of Object.entries(report.comparison)) {
        console.log(`${key}: mean ${result.before.meanMs.toFixed(3)} ms -> ${result.after.meanMs.toFixed(3)} ms; median ${result.before.medianMs.toFixed(3)} -> ${result.after.medianMs.toFixed(3)} ms; gain moyen ${result.gainPercentMean?.toFixed(2) ?? "n/a"}%`);
      }
      console.log(`Rapport : ${options.reportPath}`);
      console.log("Fixtures et index créés par le benchmark nettoyés.");
    }).catch((error) => {
      console.error(`Benchmark E8 refusé ou échoué : ${error.message}`);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(`Arguments invalides : ${error.message}`);
    console.error("Usage: node scripts/benchmarkIndexesE8.js --dataset E7_DIR --report NOUVEAU_FICHIER.json [--repetitions 7] [--warmups 2]");
    process.exitCode = 1;
  }
}

module.exports = {
  INDEX_NAMES,
  QUERIES,
  benchmark,
  parseArguments,
  percentGain,
  readDataset,
  resultDigest,
  summarize,
  validateTargetEnvironment,
};

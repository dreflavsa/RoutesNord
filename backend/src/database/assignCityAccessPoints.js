require("dotenv").config();

const neo4j = require("neo4j-driver");

const EXPECTED_CITIES = ["Ngaoundéré", "Garoua", "Maroua"];
const MAX_DISTANCE_METERS = 1000;
const MAX_CANDIDATES_PER_CITY = 20;
const LOCK_NAME = "city-access-points";
const CONSTRAINT_NAME = "maintenance_lock_name_unique";
const ROAD_WEIGHTS = {
  motorway: 1.0, motorway_link: 1.0, trunk: 1.0, trunk_link: 1.0,
  primary: 1.05, primary_link: 1.05, secondary: 1.12, secondary_link: 1.12,
  tertiary: 1.25, tertiary_link: 1.25, unclassified: 1.35, road: 1.5,
  residential: 1.45, living_street: 1.6, service: 1.8, track: 3.5,
};
const SURFACE_WEIGHTS = {
  asphalt: 1.0, paved: 1.0, concrete: 1.0, compacted: 1.1, gravel: 1.15,
  ground: 1.25, dirt: 1.3, unpaved: 1.3, sand: 1.5, mud: 1.6,
};

class DryRunRollback extends Error {
  constructor() {
    super("Dry run intentionally rolled back");
    this.name = "DryRunRollback";
  }
}

function neo4jIdToString(value, fieldName = "identifiant Neo4j") {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (neo4j.isInt(value)) return value.toString();
  throw new Error(`${fieldName} doit être une chaîne ou un entier Neo4j valide.`);
}

function assertNonNegativeFiniteDistance(distanceKm, context) {
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new Error(`Distance invalide pour ${context} : une valeur finie supérieure ou égale à zéro est requise.`);
  }
}

function assertFiniteCoordinate(value, fieldName) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${fieldName} doit être un nombre fini.`);
  }
}

function isAdmissibleAccess(access) {
  return !["no", "private"].includes(String(access ?? "").toLowerCase());
}

function haversineMeters(latitudeA, longitudeA, latitudeB, longitudeB) {
  [latitudeA, longitudeA, latitudeB, longitudeB].forEach((value, index) =>
    assertFiniteCoordinate(value, `coordonnée ${index + 1}`),
  );
  const radians = Math.PI / 180;
  const dLatitude = (latitudeB - latitudeA) * radians;
  const dLongitude = (longitudeB - longitudeA) * radians;
  const a = Math.sin(dLatitude / 2) ** 2 +
    Math.cos(latitudeA * radians) * Math.cos(latitudeB * radians) * Math.sin(dLongitude / 2) ** 2;
  return 6371008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// FIFO BFS: no sorting is performed while traversing the graph.
function hasDirectedPath(graph, start, destination) {
  if (start === destination) return true;
  const visited = new Set([start]);
  const queue = [start];
  let head = 0;
  while (head < queue.length) {
    const node = queue[head++];
    for (const neighbor of graph.get(node) || []) {
      if (neighbor === destination) return true;
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return false;
}

function assertExpectedCities(cityRows) {
  if (!Array.isArray(cityRows) || cityRows.length !== EXPECTED_CITIES.length) {
    throw new Error(`Les trois villes attendues doivent exister exactement une fois : ${EXPECTED_CITIES.join(", ")}.`);
  }
  const names = cityRows.map((city) => city.name);
  if (new Set(names).size !== EXPECTED_CITIES.length || EXPECTED_CITIES.some((name) => !names.includes(name))) {
    throw new Error(`Villes invalides : seules ${EXPECTED_CITIES.join(", ")} sont autorisées.`);
  }
  for (const city of cityRows) {
    assertFiniteCoordinate(city.latitude, `latitude de ${city.name}`);
    assertFiniteCoordinate(city.longitude, `longitude de ${city.name}`);
  }
}

function buildGraph(edgeRows) {
  const graph = new Map();
  const coordinates = new Map();
  const incoming = new Map();
  const osmIdValues = new Map();
  for (const edge of edgeRows) {
    const from = neo4jIdToString(edge.from, "osmId source");
    const to = neo4jIdToString(edge.to, "osmId destination");
    osmIdValues.set(from, edge.from);
    osmIdValues.set(to, edge.to);
    assertNonNegativeFiniteDistance(edge.distanceKm, `${from} -> ${to}`);
    assertFiniteCoordinate(edge.fromLatitude, `latitude de ${from}`);
    assertFiniteCoordinate(edge.fromLongitude, `longitude de ${from}`);
    assertFiniteCoordinate(edge.toLatitude, `latitude de ${to}`);
    assertFiniteCoordinate(edge.toLongitude, `longitude de ${to}`);
    coordinates.set(from, { latitude: edge.fromLatitude, longitude: edge.fromLongitude });
    coordinates.set(to, { latitude: edge.toLatitude, longitude: edge.toLongitude });
    if (!isAdmissibleAccess(edge.access)) continue;
    if (!graph.has(from)) graph.set(from, []);
    graph.get(from).push({
      to,
      distanceKm: edge.distanceKm,
      highway: edge.highway,
      surface: edge.surface,
    });
    if (!incoming.has(to)) incoming.set(to, new Set());
    incoming.get(to).add(from);
  }
  return { graph, coordinates, incoming, osmIdValues };
}

function getCandidates(city, graph, coordinates, incomingIndex, osmIdValues) {
  const candidates = [];
  const incoming = incomingIndex || buildIncomingIndex(graph);
  for (const [osmId, point] of coordinates) {
    const distanceMeters = haversineMeters(city.latitude, city.longitude, point.latitude, point.longitude);
    if (distanceMeters > MAX_DISTANCE_METERS) continue;
    const outgoing = graph.get(osmId);
    const outgoingCount = outgoing?.size ?? outgoing?.length ?? 0;
    if (!incoming.has(osmId) || outgoingCount === 0) continue;
    candidates.push({ osmId, osmIdValue: osmIdValues?.get(osmId) ?? osmId, distanceMeters });
  }
  candidates.sort((a, b) => a.distanceMeters - b.distanceMeters || a.osmId.localeCompare(b.osmId));
  return candidates.slice(0, MAX_CANDIDATES_PER_CITY);
}

function buildIncomingIndex(graph) {
  const incoming = new Map();
  for (const [from, edges] of graph) {
    for (const edge of edges) {
      const to = typeof edge === "string" ? edge : edge.to;
      if (!incoming.has(to)) incoming.set(to, new Set());
      incoming.get(to).add(from);
    }
  }
  return incoming;
}

function getEdgeCost(edge) {
  if (typeof edge.distanceKm !== "number" || !Number.isFinite(edge.distanceKm) || edge.distanceKm < 0) {
    throw new Error(`Distance invalide pour le segment vers ${edge.to}.`);
  }
  const roadWeight = ROAD_WEIGHTS[edge.highway] ?? 1.5;
  const surfaceWeight = SURFACE_WEIGHTS[String(edge.surface ?? "").toLowerCase()] ?? 1.0;
  const cost = edge.distanceKm * roadWeight * surfaceWeight;
  if (!Number.isFinite(cost)) throw new Error(`Coût Dijkstra invalide pour le segment vers ${edge.to}.`);
  return cost;
}

function pushQueue(queue, item) {
  queue.push(item);
  let index = queue.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (queue[parent].cost <= item.cost) break;
    queue[index] = queue[parent];
    index = parent;
  }
  queue[index] = item;
}

function popQueue(queue) {
  if (queue.length === 0) return null;
  const minimum = queue[0];
  const last = queue.pop();
  if (queue.length > 0) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= queue.length) break;
      const child = right < queue.length && queue[right].cost < queue[left].cost ? right : left;
      if (queue[child].cost >= last.cost) break;
      queue[index] = queue[child];
      index = child;
    }
    queue[index] = last;
  }
  return minimum;
}

function dijkstraReachable(graph, start, destinations) {
  const targetIds = new Set(destinations);
  const reached = new Set();
  const costs = new Map([[start, 0]]);
  const queue = [];
  pushQueue(queue, { node: start, cost: 0 });
  while (queue.length > 0) {
    const current = popQueue(queue);
    if (current.cost !== costs.get(current.node)) continue;
    if (targetIds.has(current.node)) {
      reached.add(current.node);
      if (reached.size === targetIds.size) break;
    }
    for (const edge of graph.get(current.node) || []) {
      if (typeof edge === "string") throw new Error("Segment invalide dans le graphe Dijkstra.");
      if (!isAdmissibleAccess(edge.access)) continue;
      const newCost = current.cost + getEdgeCost(edge);
      if (newCost < (costs.get(edge.to) ?? Infinity)) {
        costs.set(edge.to, newCost);
        pushQueue(queue, { node: edge.to, cost: newCost });
      }
    }
  }
  return reached;
}

function selectBestTriplet(candidatesByCity, graph) {
  const candidateLists = EXPECTED_CITIES.map((name) => candidatesByCity.get(name) || []);
  if (candidateLists.some((list) => list.length === 0)) {
    const missing = EXPECTED_CITIES.filter((name, index) => candidateLists[index].length === 0);
    throw new Error(`Aucune intersection admissible à moins de ${MAX_DISTANCE_METERS} m pour : ${missing.join(", ")}.`);
  }
  const destinations = [...new Set(candidateLists.flat().map((candidate) => candidate.osmId))];
  const reachability = new Map();
  for (const source of destinations) {
    reachability.set(source, dijkstraReachable(graph, source, destinations));
  }
  let best = null;
  for (const ngaoundere of candidateLists[0]) {
    for (const garoua of candidateLists[1]) {
      for (const maroua of candidateLists[2]) {
        const triplet = [ngaoundere, garoua, maroua];
        if (new Set(triplet.map((candidate) => candidate.osmId)).size !== 3) continue;
        const ids = triplet.map((candidate) => candidate.osmId);
        const allDirectionsConnected = ids.every((from) =>
          ids.every((to) => from === to || reachability.get(from).has(to)),
        );
        if (!allDirectionsConnected) continue;
        const totalDistanceMeters = triplet.reduce((sum, candidate) => sum + candidate.distanceMeters, 0);
        if (!best || totalDistanceMeters < best.totalDistanceMeters) {
          best = { triplet, totalDistanceMeters };
        }
      }
    }
  }
  if (!best) throw new Error("Aucun triplet distinct ne satisfait les six trajets dirigés requis.");
  best.routes = {};
  for (let from = 0; from < EXPECTED_CITIES.length; from++) {
    for (let to = 0; to < EXPECTED_CITIES.length; to++) {
      if (from === to) continue;
      const fromName = EXPECTED_CITIES[from];
      const toName = EXPECTED_CITIES[to];
      best.routes[`${fromName} -> ${toName}`] =
        reachability.get(best.triplet[from].osmId).has(best.triplet[to].osmId);
    }
  }
  return best;
}

function isExpectedLockConstraint(record) {
  return record.get("name") === CONSTRAINT_NAME &&
    record.get("type") === "NODE_PROPERTY_UNIQUENESS" &&
    record.get("entityType") === "NODE" &&
    JSON.stringify(record.get("labelsOrTypes")) === JSON.stringify(["MaintenanceLock"]) &&
    JSON.stringify(record.get("properties")) === JSON.stringify(["name"]);
}

async function assertLockConstraint(session) {
  const result = await session.executeRead((tx) => tx.run(`
    SHOW CONSTRAINTS YIELD name, type, entityType, labelsOrTypes, properties
    WHERE name = $name
    RETURN name, type, entityType, labelsOrTypes, properties
  `, { name: CONSTRAINT_NAME }));
  const record = result.records[0];
  if (!record || !isExpectedLockConstraint(record)) {
    throw new Error(`La contrainte d'unicité obligatoire ${CONSTRAINT_NAME} sur :MaintenanceLock(name) est absente ou invalide. Elle ne sera pas créée automatiquement.`);
  }
}

async function loadAndValidate(tx) {
  const citiesResult = await tx.run(`
    MATCH (c:City) WHERE c.name IN $names
    RETURN c.name AS name, c.latitude AS latitude, c.longitude AS longitude
  `, { names: EXPECTED_CITIES });
  const cities = citiesResult.records.map((record) => ({
    name: record.get("name"), latitude: record.get("latitude"), longitude: record.get("longitude"),
  }));
  assertExpectedCities(cities);

  const edgesResult = await tx.run(`
    MATCH (a:Intersection)-[r:ROAD_SEGMENT]->(b:Intersection)
    RETURN a.osmId AS from, b.osmId AS to, a.latitude AS fromLatitude, a.longitude AS fromLongitude,
           b.latitude AS toLatitude, b.longitude AS toLongitude, r.distanceKm AS distanceKm,
           r.access AS access, r.highway AS highway, r.surface AS surface
  `);
  const edges = edgesResult.records.map((record) => ({
    from: record.get("from"), to: record.get("to"), fromLatitude: record.get("fromLatitude"), fromLongitude: record.get("fromLongitude"),
    toLatitude: record.get("toLatitude"), toLongitude: record.get("toLongitude"),
    distanceKm: record.get("distanceKm"), access: record.get("access"),
    highway: record.get("highway"), surface: record.get("surface"),
  }));
  const { graph, coordinates, incoming, osmIdValues } = buildGraph(edges);
  const candidatesByCity = new Map(cities.map((city) => [
    city.name, getCandidates(city, graph, coordinates, incoming, osmIdValues),
  ]));
  for (const city of cities) {
    const candidates = candidatesByCity.get(city.name);
    console.log(`[${city.name}] ${candidates.length} candidat(s) retenu(s), maximum ${MAX_CANDIDATES_PER_CITY}; distances de ${candidates[0]?.distanceMeters.toFixed(1) ?? "—"} à ${candidates.at(-1)?.distanceMeters.toFixed(1) ?? "—"} m`);
  }
  const selection = selectBestTriplet(candidatesByCity, graph);
  const assignments = EXPECTED_CITIES.map((cityName, index) => ({ cityName, ...selection.triplet[index] }));
  if (new Set(assignments.map((assignment) => assignment.osmId)).size !== 3) throw new Error("Les trois osmId doivent être distincts avant écriture.");
  return { assignments, totalDistanceMeters: selection.totalDistanceMeters, routes: selection.routes };
}

async function replaceRelations(tx, assignments, runId) {
  for (const assignment of assignments) {
    const existing = await tx.run(`
      MATCH (c:City {name: $cityName})-[r:HAS_ACCESS_POINT]->(i:Intersection)
      WHERE coalesce(r.active, true) = true
      RETURN elementId(r) AS relationshipId, i.osmId AS osmId
      ORDER BY relationshipId
    `, assignment);
    const active = existing.records.map((record) => ({ relationshipId: record.get("relationshipId"), osmId: neo4jIdToString(record.get("osmId"), "osmId existant") }));
    const preserved = active.find((relation) => relation.osmId === assignment.osmId);
    const obsoleteIds = active.filter((relation) => relation.relationshipId !== preserved?.relationshipId).map((relation) => relation.relationshipId);
    if (obsoleteIds.length > 0) await tx.run(`
      MATCH ()-[r:HAS_ACCESS_POINT]->() WHERE elementId(r) IN $relationshipIds
      SET r.active = false, r.archivedAt = datetime(), r.archivedRunId = $runId
    `, { relationshipIds: obsoleteIds, runId });
    if (preserved) {
      await tx.run(`MATCH ()-[r:HAS_ACCESS_POINT]->() WHERE elementId(r) = $relationshipId SET r.active = true, r.lastValidatedRunId = $runId`, { relationshipId: preserved.relationshipId, runId });
    } else {
      await tx.run(`
        MATCH (c:City {name: $cityName}), (i:Intersection {osmId: $osmIdValue})
        CREATE (c)-[:HAS_ACCESS_POINT {active: true, createdAt: datetime(), lastValidatedRunId: $runId}]->(i)
      `, { ...assignment, runId });
    }
  }
  const verification = await tx.run(`
    UNWIND $names AS cityName
    MATCH (c:City {name: cityName})-[r:HAS_ACCESS_POINT {active: true}]->(i:Intersection)
    RETURN c.name AS cityName, collect(i.osmId) AS osmIds
  `, { names: EXPECTED_CITIES });
  const verified = new Map(verification.records.map((record) => [record.get("cityName"), record.get("osmIds").map((id) => neo4jIdToString(id))]));
  assertActiveRelations(verified, assignments);
}

function assertActiveRelations(activeByCity, assignments) {
  if (activeByCity.size !== 3) throw new Error("La vérification finale ne retourne pas exactement trois villes.");
  for (const assignment of assignments) {
    const active = activeByCity.get(assignment.cityName);
    if (!active || active.length !== 1 || active[0] !== assignment.osmId) {
      throw new Error(`La ville ${assignment.cityName} doit avoir exactement une relation HAS_ACCESS_POINT active vers ${assignment.osmId}.`);
    }
  }
}

async function run({ apply }) {
  // Chargé seulement lors d'une exécution réelle : les tests des helpers restent purs.
  const { driver } = require("../config/neo4j");
  const session = driver.session();
  const runId = `city-access-points-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    await assertLockConstraint(session);
    let outcome;
    try {
      await session.executeWrite(async (tx) => {
        await tx.run(`MERGE (lock:MaintenanceLock {name: $name}) SET lock.lastRunId = $runId, lock.lockedAt = datetime()`, { name: LOCK_NAME, runId });
        outcome = await loadAndValidate(tx);
        if (!apply) throw new DryRunRollback();
        await replaceRelations(tx, outcome.assignments, runId);
      });
    } catch (error) {
      if (!(error instanceof DryRunRollback) || apply) throw error;
    }
    console.log(`${apply ? "Rattachements appliqués" : "Dry-run validé"} (distance totale ${outcome.totalDistanceMeters.toFixed(1)} m) :`);
    for (const assignment of outcome.assignments) console.log(`- ${assignment.cityName} -> ${assignment.osmId} (${assignment.distanceMeters.toFixed(1)} m)`);
    for (const [route, reachable] of Object.entries(outcome.routes)) console.log(`- Dijkstra ${route}: ${reachable ? "OK" : "ÉCHEC"}`);
  } finally {
    await session.close();
    await driver.close();
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply" && arg !== "--dry-run")) throw new Error("Usage : node src/database/assignCityAccessPoints.js [--dry-run|--apply]");
  run({ apply: args.includes("--apply") }).catch((error) => { console.error(`Échec du rattachement : ${error.message}`); process.exitCode = 1; });
}

module.exports = {
  neo4jIdToString, assertNonNegativeFiniteDistance, hasDirectedPath, assertExpectedCities,
  buildGraph, buildIncomingIndex, getCandidates, dijkstraReachable, selectBestTriplet,
  assertActiveRelations, isExpectedLockConstraint,
};

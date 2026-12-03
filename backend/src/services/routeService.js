const { driver } = require("../config/neo4j");
const { buildGraph, dijkstra, getRouteAlternatives, MODES } = require("./routeEngine");

let graphCache = null;
let graphLoading = null;

async function loadGraph() {
  if (graphCache) return graphCache;
  if (graphLoading) return graphLoading;
  graphLoading = (async () => {
    const session = driver.session();
    try {
      const result = await session.run(`
        MATCH (a:Intersection)-[r:ROAD_SEGMENT]->(b:Intersection)
        RETURN elementId(r) AS edgeId, r.segmentId AS segmentId,
               a.osmId AS from, b.osmId AS to, r.distanceKm AS distanceKm,
               r.highway AS highway, r.maxspeed AS maxspeed, r.name AS name,
               r.ref AS ref, r.access AS access, r.surface AS surface,
               coalesce(r.closed, false) AS closed
      `);
      graphCache = buildGraph(result.records.map((record) => ({
        edgeId: record.get("edgeId"),
        segmentId: record.get("segmentId"),
        from: record.get("from"),
        to: record.get("to"),
        distanceKm: record.get("distanceKm"),
        highway: record.get("highway"),
        maxspeed: record.get("maxspeed"),
        name: record.get("name"),
        ref: record.get("ref"),
        access: record.get("access"),
        surface: record.get("surface"),
        closed: record.get("closed"),
      })));
      console.log(`Réseau chargé : ${graphCache.size} intersections accessibles.`);
      return graphCache;
    } finally {
      await session.close();
    }
  })();
  try {
    return await graphLoading;
  } catch (error) {
    graphLoading = null;
    throw error;
  } finally {
    if (graphLoading) graphLoading = null;
  }
}

function invalidateGraphCache() {
  graphCache = null;
  graphLoading = null;
}

async function getCityAccessPoint(cityName) {
  const session = driver.session();
  try {
    const result = await session.run(`
      MATCH (c:City)-[access:HAS_ACCESS_POINT]->(i:Intersection)
      WHERE toLower(c.name) = toLower($cityName) AND coalesce(access.active, true) = true
      RETURN c.name AS city, i.osmId AS osmId
    `, { cityName });
    if (result.records.length === 0) throw new Error(`Ville inconnue ou sans point d'accès : ${cityName}`);
    if (result.records.length !== 1) throw new Error(`La ville ${cityName} possède plusieurs points d'accès actifs.`);
    return { city: result.records[0].get("city"), osmId: result.records[0].get("osmId") };
  } finally {
    await session.close();
  }
}

async function getCityAccessPoints() {
  const session = driver.session();
  try {
    const result = await session.run(`
      MATCH (c:City)-[access:HAS_ACCESS_POINT]->(i:Intersection)
      WHERE coalesce(access.active, true) = true
      RETURN c.name AS city, i.osmId AS osmId
      ORDER BY city
    `);
    return result.records.map((record) => ({ city: record.get("city"), osmId: record.get("osmId") }));
  } finally {
    await session.close();
  }
}

async function getIntersectionCoordinates(osmIds) {
  const session = driver.session();
  try {
    const result = await session.run(`
      MATCH (i:Intersection) WHERE i.osmId IN $osmIds
      RETURN i.osmId AS osmId, i.latitude AS latitude, i.longitude AS longitude
    `, { osmIds });
    const coordinates = new Map(result.records.map((record) => [
      record.get("osmId"),
      { osmId: record.get("osmId"), latitude: record.get("latitude"), longitude: record.get("longitude") },
    ]));
    return osmIds.map((osmId) => coordinates.get(osmId)).filter(Boolean);
  } finally {
    await session.close();
  }
}

async function presentRoute(route, from, to, mode) {
  if (!route) return null;
  const coordinates = await getIntersectionCoordinates(route.intersections);
  return {
    from, to, mode,
    distanceKm: Number(route.distanceKm.toFixed(3)),
    durationMinutes: Number(route.durationMinutes.toFixed(1)),
    segmentCount: route.segments.length,
    segments: route.segments,
    intersections: route.intersections,
    coordinates,
  };
}

async function calculateRoute(fromName, toName, mode = "preferred") {
  if (!MODES.has(mode)) throw new Error(`Mode invalide. Valeurs autorisées : ${[...MODES].join(", ")}.`);
  const [start, destination, graph] = await Promise.all([
    getCityAccessPoint(fromName),
    getCityAccessPoint(toName),
    loadGraph(),
  ]);
  return presentRoute(dijkstra(graph, start.osmId, destination.osmId, { mode }), start.city, destination.city, mode);
}

async function calculateAlternativeRoutes(fromName, toName, { mode = "fastest", limit = 3 } = {}) {
  if (!MODES.has(mode)) throw new Error(`Mode invalide. Valeurs autorisées : ${[...MODES].join(", ")}.`);
  const [start, destination, graph] = await Promise.all([
    getCityAccessPoint(fromName),
    getCityAccessPoint(toName),
    loadGraph(),
  ]);
  const routes = getRouteAlternatives(graph, start.osmId, destination.osmId, { mode, limit });
  return Promise.all(routes.map((route) => presentRoute(route, start.city, destination.city, mode)));
}

async function getAccessibleCities(fromName, maxDurationMinutes = 180) {
  if (!Number.isFinite(maxDurationMinutes) || maxDurationMinutes <= 0 || maxDurationMinutes > 180) {
    throw new Error("La durée maximale doit être supérieure à zéro et inférieure ou égale à 180 minutes.");
  }
  const [start, cities, graph] = await Promise.all([
    getCityAccessPoint(fromName),
    getCityAccessPoints(),
    loadGraph(),
  ]);
  const reachable = [];
  for (const city of cities) {
    if (city.osmId === start.osmId) continue;
    const route = dijkstra(graph, start.osmId, city.osmId, { mode: "fastest" });
    if (route && route.durationMinutes <= maxDurationMinutes) {
      reachable.push({
        city: city.city,
        distanceKm: Number(route.distanceKm.toFixed(3)),
        durationMinutes: Number(route.durationMinutes.toFixed(1)),
      });
    }
  }
  return reachable.sort((a, b) => a.durationMinutes - b.durationMinutes || a.city.localeCompare(b.city));
}

function findUndirectedBridgeEdges(graph) {
  const adjacency = buildUndirectedAdjacency(graph);
  const discovery = new Map();
  const low = new Map();
  const bridges = new Set();
  let time = 0;
  const parents = new Map();
  for (const root of adjacency.keys()) {
    if (discovery.has(root)) continue;
    discovery.set(root, ++time);
    low.set(root, time);
    parents.set(root, null);
    const stack = [{ node: root, nextNeighbor: 0 }];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const neighbors = adjacency.get(frame.node) || [];
      if (frame.nextNeighbor < neighbors.length) {
        const neighbor = neighbors[frame.nextNeighbor++];
        if (neighbor === parents.get(frame.node)) continue;
        if (!discovery.has(neighbor)) {
          parents.set(neighbor, frame.node);
          discovery.set(neighbor, ++time);
          low.set(neighbor, time);
          stack.push({ node: neighbor, nextNeighbor: 0 });
        } else {
          low.set(frame.node, Math.min(low.get(frame.node), discovery.get(neighbor)));
        }
        continue;
      }

      stack.pop();
      const parent = parents.get(frame.node);
      if (parent !== null) {
        low.set(parent, Math.min(low.get(parent), low.get(frame.node)));
        if (low.get(frame.node) > discovery.get(parent)) {
          bridges.add([parent, frame.node].sort((a, b) => String(a).localeCompare(String(b))).join("\u0000"));
        }
      }
    }
  }
  return bridges;
}

function buildUndirectedAdjacency(graph) {
  const adjacency = new Map();
  const pairs = new Set();
  for (const [from, edges] of graph) {
    if (!adjacency.has(from)) adjacency.set(from, []);
    for (const edge of edges) {
      if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
      const pair = [from, edge.to].sort((a, b) => String(a).localeCompare(String(b))).join("\u0000");
      if (pairs.has(pair)) continue;
      pairs.add(pair);
      adjacency.get(from).push(edge.to);
      adjacency.get(edge.to).push(from);
    }
  }
  return adjacency;
}

function hasDirectedPath(graph, start, destination, excludedSegmentIds) {
  const visited = new Set([start]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    for (const edge of graph.get(queue[head]) || []) {
      const segmentId = String(edge.segmentId ?? edge.edgeId);
      if (excludedSegmentIds.has(segmentId)) continue;
      if (edge.to === destination) return true;
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return start === destination;
}

async function getCriticalSegments() {
  const analysis = await require("./analysisService").getCriticalAnalysis();
  return analysis.criticalSegments.results;
}

module.exports = {
  loadGraph,
  calculateRoute,
  calculateAlternativeRoutes,
  getAccessibleCities,
  getCriticalSegments,
  getCityAccessPoint,
  getCityAccessPoints,
  invalidateGraphCache,
  findUndirectedBridgeEdges,
};

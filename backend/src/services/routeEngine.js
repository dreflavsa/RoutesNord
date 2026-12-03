const ROAD_WEIGHTS = {
  motorway: 1.0, motorway_link: 1.0, trunk: 1.0, trunk_link: 1.0,
  primary: 1.05, primary_link: 1.05, secondary: 1.12, secondary_link: 1.12,
  tertiary: 1.25, tertiary_link: 1.25, unclassified: 1.35, road: 1.5,
  residential: 1.45, living_street: 1.6, service: 1.8, track: 3.5,
};
const SURFACE_WEIGHTS = {
  asphalt: 1, paved: 1, concrete: 1, compacted: 1.1, gravel: 1.15,
  ground: 1.25, dirt: 1.3, unpaved: 1.3, sand: 1.5, mud: 1.6,
};
const SPEED_KMH = {
  motorway: 100, motorway_link: 60, trunk: 80, trunk_link: 50,
  primary: 60, primary_link: 40, secondary: 50, secondary_link: 35,
  tertiary: 40, tertiary_link: 30, unclassified: 30, road: 30,
  residential: 30, living_street: 15, service: 20, track: 15,
};
const MODES = new Set(["preferred", "shortest", "fastest"]);

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].priority <= item.priority) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  pop() {
    if (this.items.length === 0) return null;
    const minimum = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= this.items.length) break;
        const child = right < this.items.length && this.items[right].priority < this.items[left].priority ? right : left;
        if (this.items[child].priority >= last.priority) break;
        this.items[index] = this.items[child];
        index = child;
      }
      this.items[index] = last;
    }
    return minimum;
  }

  get size() {
    return this.items.length;
  }
}

function assertDistance(distanceKm, edgeId) {
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new Error(`Distance invalide pour le segment ${edgeId ?? "sans identifiant"}.`);
  }
}

function getSpeedKmh(edge) {
  const maxspeed = String(edge.maxspeed ?? "").trim().match(/^(\d+(?:\.\d+)?)\s*(mph)?$/i);
  if (maxspeed) {
    const speed = Number(maxspeed[1]) * (maxspeed[2] ? 1.609344 : 1);
    if (Number.isFinite(speed) && speed > 0) return speed;
  }
  return SPEED_KMH[edge.highway] ?? 30;
}

function getCost(edge, mode) {
  if (mode === "shortest") return edge.distanceKm;
  const hours = edge.distanceKm / getSpeedKmh(edge);
  if (mode === "fastest") return hours;
  return edge.distanceKm *
    (ROAD_WEIGHTS[edge.highway] ?? 1.5) *
    (SURFACE_WEIGHTS[String(edge.surface ?? "").toLowerCase()] ?? 1);
}

function buildGraph(edgeRows) {
  const graph = new Map();
  for (const edge of edgeRows) {
    assertDistance(edge.distanceKm, edge.edgeId);
    if (edge.closed === true || ["no", "private"].includes(String(edge.access ?? "").toLowerCase())) continue;
    if (!graph.has(edge.from)) graph.set(edge.from, []);
    graph.get(edge.from).push(edge);
  }
  for (const edges of graph.values()) {
    edges.sort((a, b) => String(a.edgeId).localeCompare(String(b.edgeId)));
  }
  return graph;
}

function dijkstra(graph, start, destination, {
  mode = "preferred",
  bannedEdges = new Set(),
  bannedNodes = new Set(),
  heuristic = null,
} = {}) {
  if (!MODES.has(mode)) throw new Error(`Mode d'itinéraire invalide : ${mode}.`);
  if (start === destination) return { cost: 0, distanceKm: 0, durationMinutes: 0, segments: [], intersections: [start] };
  if (bannedNodes.has(start) || bannedNodes.has(destination)) return null;
  if (heuristic && !heuristic.has(start)) return null;

  const costs = new Map([[start, 0]]);
  const distances = new Map([[start, 0]]);
  const durations = new Map([[start, 0]]);
  const previous = new Map();
  const heap = new MinHeap();
  heap.push({ node: start, cost: 0, priority: heuristic?.get(start) ?? 0 });

  while (heap.size > 0) {
    const current = heap.pop();
    if (current.cost !== costs.get(current.node)) continue;
    if (current.node === destination) break;

    for (const edge of graph.get(current.node) || []) {
      if (bannedEdges.has(edge.edgeId) || bannedNodes.has(edge.to)) continue;
      const edgeCost = getCost(edge, mode);
      const newCost = current.cost + edgeCost;
      if (!Number.isFinite(newCost)) throw new Error(`Coût de trajet invalide pour le segment ${edge.edgeId}.`);
      if (newCost >= (costs.get(edge.to) ?? Infinity)) continue;
      const estimate = heuristic?.get(edge.to) ?? (heuristic ? Infinity : 0);
      if (!Number.isFinite(estimate)) continue;
      costs.set(edge.to, newCost);
      distances.set(edge.to, distances.get(current.node) + edge.distanceKm);
      durations.set(edge.to, durations.get(current.node) + edge.distanceKm / getSpeedKmh(edge) * 60);
      previous.set(edge.to, { from: current.node, edge });
      heap.push({ node: edge.to, cost: newCost, priority: newCost + estimate });
    }
  }

  if (!costs.has(destination)) return null;
  const segments = [];
  const intersections = [destination];
  let node = destination;
  while (node !== start) {
    const step = previous.get(node);
    if (!step) return null;
    segments.push(step.edge);
    node = step.from;
    intersections.push(node);
  }
  segments.reverse();
  intersections.reverse();
  return {
    cost: costs.get(destination),
    distanceKm: distances.get(destination),
    durationMinutes: durations.get(destination),
    segments,
    intersections,
  };
}

function getReverseDistanceHeuristic(graph, destination, mode) {
  const reverseGraph = new Map();
  for (const [from, edges] of graph) {
    for (const edge of edges) {
      if (!reverseGraph.has(edge.to)) reverseGraph.set(edge.to, []);
      reverseGraph.get(edge.to).push({ ...edge, from: edge.to, to: from });
    }
  }
  const distances = new Map([[destination, 0]]);
  const heap = new MinHeap();
  heap.push({ node: destination, cost: 0, priority: 0 });
  while (heap.size > 0) {
    const current = heap.pop();
    if (current.cost !== distances.get(current.node)) continue;
    for (const edge of reverseGraph.get(current.node) || []) {
      const cost = current.cost + getCost(edge, mode);
      if (!Number.isFinite(cost)) throw new Error(`Coût de trajet invalide pour le segment ${edge.edgeId}.`);
      if (cost >= (distances.get(edge.to) ?? Infinity)) continue;
      distances.set(edge.to, cost);
      heap.push({ node: edge.to, cost, priority: cost });
    }
  }
  return distances;
}

function getRouteAlternatives(graph, start, destination, { mode = "fastest", limit = 3 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 3) throw new Error("Le nombre d'alternatives doit être compris entre 1 et 3.");
  const heuristic = getReverseDistanceHeuristic(graph, destination, mode);
  if (!heuristic.has(start)) return [];
  const first = dijkstra(graph, start, destination, { mode, heuristic });
  if (!first) return [];
  const routes = [first];
  const candidates = [];
  const candidateKeys = new Set();

  while (routes.length < limit) {
    const previousRoute = routes[routes.length - 1];
    for (let index = 0; index < previousRoute.segments.length; index++) {
      const rootNodes = previousRoute.intersections.slice(0, index + 1);
      const rootSegments = previousRoute.segments.slice(0, index);
      const bannedEdges = new Set();
      for (const route of routes) {
        if (route.segments.length > index &&
          rootSegments.every((edge, rootIndex) => edge.edgeId === route.segments[rootIndex].edgeId)) {
          bannedEdges.add(route.segments[index].edgeId);
        }
      }
      const bannedNodes = new Set(rootNodes.slice(0, -1));
      const spur = dijkstra(graph, rootNodes[rootNodes.length - 1], destination, {
        mode, bannedEdges, bannedNodes, heuristic,
      });
      if (!spur) continue;
      const segments = [...rootSegments, ...spur.segments];
      const key = segments.map((edge) => edge.edgeId).join("|");
      if (candidateKeys.has(key) || routes.some((route) => route.segments.map((edge) => edge.edgeId).join("|") === key)) continue;
      candidateKeys.add(key);
      const distanceKm = rootSegments.reduce((sum, edge) => sum + edge.distanceKm, 0) + spur.distanceKm;
      const durationMinutes = rootSegments.reduce((sum, edge) => sum + edge.distanceKm / getSpeedKmh(edge) * 60, 0) + spur.durationMinutes;
      const cost = rootSegments.reduce((sum, edge) => sum + getCost(edge, mode), 0) + spur.cost;
      candidates.push({
        cost,
        distanceKm,
        durationMinutes,
        segments,
        intersections: [...rootNodes.slice(0, -1), ...spur.intersections],
      });
    }
    candidates.sort((a, b) => a.cost - b.cost || a.segments.map((edge) => edge.edgeId).join("|").localeCompare(b.segments.map((edge) => edge.edgeId).join("|")));
    const next = candidates.shift();
    if (!next) break;
    routes.push(next);
  }
  return routes;
}

module.exports = {
  MODES, buildGraph, dijkstra, getRouteAlternatives, getSpeedKmh,
  getCost, getReverseDistanceHeuristic,
};

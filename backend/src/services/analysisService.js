const { loadGraph, getCityAccessPoints } = require("./routeService");
const { getCost, MODES } = require("./routeEngine");

const jobs = new Map();
const MAX_JOBS = 8;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
let criticalCacheGraph = null;
let criticalCacheResult = null;
let criticalCachePromise = null;

function getNodeIds(graph) {
  const nodes = new Set();
  for (const [from, edges] of graph) {
    nodes.add(from);
    for (const edge of edges) nodes.add(edge.to);
  }
  return [...nodes].sort((a, b) => String(a).localeCompare(String(b)));
}

async function analyzeCriticalSegmentsAsync(graph, cities, { mode = "preferred", onProgress = () => {}, shouldCancel = () => false } = {}) {
  validateMode(mode);
  const splitGraph = buildSplitGraph(graph);
  const candidates = new Set();
  const terminals = cities.map((city) => city.osmId);
  for (let index = 0; index < terminals.length; index++) {
    if (shouldCancel()) return { cancelled: true, completedSources: index, totalSources: terminals.length };
    const source = terminals[index];
    const destinations = terminals.filter((destination) => destination !== source);
    for (const segmentId of dominatorSegmentsForTargets(splitGraph, source, destinations)) {
      candidates.add(segmentId);
    }
    onProgress({ phase: "dominators", completedSources: index + 1, totalSources: terminals.length });
    await new Promise((resolve) => setImmediate(resolve));
  }

  const groups = createSegmentGroups(graph);
  const critical = [];
  let completedSegments = 0;
  for (const segmentId of candidates) {
    if (shouldCancel()) return {
      cancelled: true,
      completedSources: terminals.length,
      totalSources: terminals.length,
      completedSegments,
      totalSegments: candidates.size,
    };
    const group = groups.get(segmentId);
    if (group) {
      const impact = await analyzeSegmentClosureAsync(graph, cities, segmentId);
      if (impact.affectedTripCount > 0) {
        const edge = group.representative;
        critical.push({
          segmentId,
          from: edge.from,
          to: edge.to,
          endpoints: [edge.from, edge.to].sort((a, b) => String(a).localeCompare(String(b))),
          highway: edge.highway ?? null,
          name: edge.name ?? null,
          importance: impact.affectedTripCount / Math.max(1, impact.baselineReachablePairs),
          impact: {
            affectedTripCount: impact.affectedTripCount,
            totalDirectedCityPairs: impact.totalDirectedCityPairs,
            baselineReachablePairs: impact.baselineReachablePairs,
            lostRoutes: impact.lostRoutes,
            affectedCities: impact.affectedCities,
            isolatedCities: impact.isolatedCities,
          },
        });
      }
    }
    completedSegments++;
    onProgress({ phase: "candidate_verification", completedSources: terminals.length, totalSources: terminals.length, completedSegments, totalSegments: candidates.size });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return critical.sort((a, b) =>
    b.impact.affectedTripCount - a.impact.affectedTripCount ||
    b.importance - a.importance ||
    a.segmentId.localeCompare(b.segmentId),
  );
}

function validateMode(mode) {
  if (!MODES.has(mode)) throw new Error(`Mode invalide. Valeurs autorisées : ${[...MODES].join(", ")}.`);
  return mode;
}

async function analyzeSegmentClosureAsync(graph, cities, segmentId) {
  const cityPairs = [];
  const lostRoutes = [];
  const inaccessibleFromByCity = new Map(cities.map((city) => [city.name, []]));
  const cannotReachByCity = new Map(cities.map((city) => [city.name, []]));
  const baselineInbound = new Map(cities.map((city) => [city.name, 0]));
  const baselineOutbound = new Map(cities.map((city) => [city.name, 0]));
  for (const source of cities) {
    const before = reachableCities(graph, source.osmId, cities);
    const after = reachableCities(graph, source.osmId, cities, new Set([segmentId]));
    for (const destination of cities) {
      if (source.name === destination.name) continue;
      const wasReachable = before.has(destination.name);
      const isReachable = after.has(destination.name);
      cityPairs.push({ from: source.name, to: destination.name, reachableBefore: wasReachable, reachableAfter: isReachable });
      if (wasReachable) {
        baselineOutbound.set(source.name, baselineOutbound.get(source.name) + 1);
        baselineInbound.set(destination.name, baselineInbound.get(destination.name) + 1);
      }
      if (wasReachable && !isReachable) {
        lostRoutes.push({ from: source.name, to: destination.name });
        inaccessibleFromByCity.get(destination.name).push(source.name);
        cannotReachByCity.get(source.name).push(destination.name);
      }
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  const affectedCities = cities
    .filter((city) => inaccessibleFromByCity.get(city.name).length > 0 || cannotReachByCity.get(city.name).length > 0)
    .map((city) => ({
      city: city.name,
      inaccessibleFrom: inaccessibleFromByCity.get(city.name),
      cannotReach: cannotReachByCity.get(city.name),
    }));
  const isolatedCities = affectedCities
    .filter((city) =>
      (baselineInbound.get(city.city) > 0 && city.inaccessibleFrom.length === baselineInbound.get(city.city)) ||
      (baselineOutbound.get(city.city) > 0 && city.cannotReach.length === baselineOutbound.get(city.city)),
    )
    .map((city) => city.city);
  return {
    segmentId,
    totalDirectedCityPairs: cityPairs.length,
    baselineReachablePairs: cityPairs.filter((pair) => pair.reachableBefore).length,
    affectedTripCount: lostRoutes.length,
    lostRoutes,
    affectedCities,
    isolatedCities,
    cityPairs,
  };
}

function normalizeCityTerminals(cities) {
  return cities.map(({ city, name, osmId }) => ({ name: name ?? city, osmId }));
}

function parsePage(query = {}) {
  const limit = query.limit === undefined ? DEFAULT_PAGE_SIZE : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new Error(`limit doit être un entier de 1 à ${MAX_PAGE_SIZE}.`);
  }
  if (!Number.isInteger(offset) || offset < 0) throw new Error("offset doit être un entier positif ou nul.");
  return { limit, offset };
}

function pageResults(items, query) {
  const { limit, offset } = parsePage(query);
  return {
    count: items.length,
    limit,
    offset,
    results: items.slice(offset, offset + limit),
    hasMore: offset + limit < items.length,
  };
}

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].cost <= item.cost) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  pop() {
    if (!this.items.length) return null;
    const minimum = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= this.items.length) break;
        const child = right < this.items.length && this.items[right].cost < this.items[left].cost ? right : left;
        if (this.items[child].cost >= last.cost) break;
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

function brandesSource(graph, source, mode, nodeBetweenness, edgeBetweenness) {
  const distances = new Map([[source, 0]]);
  const sigma = new Map([[source, 1]]);
  const predecessors = new Map();
  const settledOrder = [];
  const heap = new MinHeap();
  heap.push({ node: source, cost: 0 });

  while (heap.size > 0) {
    const current = heap.pop();
    if (current.cost !== distances.get(current.node)) continue;
    settledOrder.push(current.node);
    for (const edge of graph.get(current.node) || []) {
      const weight = getCost(edge, mode);
      if (!(weight > 0) || !Number.isFinite(weight)) {
        throw new Error(`Le poids du segment ${edge.segmentId ?? edge.edgeId} doit être strictement positif pour Brandes.`);
      }
      const candidate = current.cost + weight;
      const existing = distances.get(edge.to) ?? Infinity;
      const tolerance = Number.isFinite(existing) ? 1e-12 * Math.max(1, Math.abs(existing)) : 0;
      if (candidate < existing - tolerance) {
        distances.set(edge.to, candidate);
        sigma.set(edge.to, sigma.get(current.node));
        predecessors.set(edge.to, [{ node: current.node, edge }]);
        heap.push({ node: edge.to, cost: candidate });
      } else if (Math.abs(candidate - existing) <= tolerance) {
        const pathCount = (sigma.get(edge.to) || 0) + sigma.get(current.node);
        if (!Number.isFinite(pathCount)) throw new Error("Nombre de plus courts chemins trop grand pour une centralité exacte.");
        sigma.set(edge.to, pathCount);
        const list = predecessors.get(edge.to) || [];
        list.push({ node: current.node, edge });
        predecessors.set(edge.to, list);
      }
    }
  }

  const dependency = new Map();
  for (let index = settledOrder.length - 1; index >= 0; index--) {
    const node = settledOrder[index];
    const sigmaNode = sigma.get(node) || 0;
    for (const { node: predecessor, edge } of predecessors.get(node) || []) {
      const contribution = (sigma.get(predecessor) / sigmaNode) * (1 + (dependency.get(node) || 0));
      dependency.set(predecessor, (dependency.get(predecessor) || 0) + contribution);
      const edgeId = String(edge.segmentId ?? edge.edgeId);
      edgeBetweenness.set(edgeId, (edgeBetweenness.get(edgeId) || 0) + contribution);
    }
    if (node !== source) nodeBetweenness.set(node, (nodeBetweenness.get(node) || 0) + (dependency.get(node) || 0));
  }
}

async function computeBetweenness(graph, { mode = "preferred", onProgress = () => {}, shouldCancel = () => false, yieldEvery = 1 } = {}) {
  validateMode(mode);
  const nodes = getNodeIds(graph);
  const nodeBetweenness = new Map(nodes.map((node) => [node, 0]));
  const edgeBetweenness = new Map();
  for (let index = 0; index < nodes.length; index++) {
    if (shouldCancel()) return { cancelled: true, completedSources: index, totalSources: nodes.length };
    brandesSource(graph, nodes[index], mode, nodeBetweenness, edgeBetweenness);
    if ((index + 1) % yieldEvery === 0 || index === nodes.length - 1) {
      onProgress({ completedSources: index + 1, totalSources: nodes.length });
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  const denominator = nodes.length > 2 ? (nodes.length - 1) * (nodes.length - 2) : 1;
  const roadNodes = [...nodeBetweenness]
    .map(([nodeId, raw]) => ({ nodeId, raw, normalized: raw / denominator }))
    .sort((a, b) => b.normalized - a.normalized || String(a.nodeId).localeCompare(String(b.nodeId)));
  const roadSegments = [...edgeBetweenness]
    .map(([segmentId, raw]) => ({ segmentId, raw, normalized: raw / (nodes.length * (nodes.length - 1)) }))
    .sort((a, b) => b.normalized - a.normalized || a.segmentId.localeCompare(b.segmentId));
  return {
    cancelled: false,
    mode,
    nodeCount: nodes.length,
    sourceCount: nodes.length,
    normalization: "Directed weighted Brandes; node raw sum divided by (n-1)(n-2), edge raw sum divided by n(n-1).",
    roadNodes,
    roadSegments,
  };
}

function buildSplitGraph(graph) {
  const nodes = getNodeIds(graph);
  const nodeIndex = new Map(nodes.map((node, index) => [node, index]));
  const edgeRows = [];
  for (const [from, edges] of graph) {
    for (const edge of edges) edgeRows.push({ from, edge });
  }
  const vertexCount = nodes.length;
  const adjacency = Array.from({ length: vertexCount + edgeRows.length }, () => []);
  const segmentAtSplitNode = Array(vertexCount + edgeRows.length).fill(null);
  edgeRows.forEach(({ from, edge }, index) => {
    const fromIndex = nodeIndex.get(from);
    const toIndex = nodeIndex.get(edge.to);
    const splitIndex = vertexCount + index;
    adjacency[fromIndex].push(splitIndex);
    adjacency[splitIndex].push(toIndex);
    segmentAtSplitNode[splitIndex] = String(edge.segmentId ?? edge.edgeId);
  });
  return { nodes, nodeIndex, adjacency, segmentAtSplitNode };
}

function findDominatorSegments(splitGraph, sourceId) {
  const { nodeIndex, adjacency, segmentAtSplitNode } = splitGraph;
  const source = nodeIndex.get(sourceId);
  if (source === undefined) return new Set();
  const count = adjacency.length;
  const dfsNumber = new Int32Array(count);
  const vertex = new Int32Array(count + 1);
  const parent = new Int32Array(count + 1);
  let total = 1;
  dfsNumber[source] = 1;
  vertex[1] = source;
  const stack = [{ node: source, next: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.next >= adjacency[frame.node].length) {
      stack.pop();
      continue;
    }
    const next = adjacency[frame.node][frame.next++];
    if (dfsNumber[next]) continue;
    const number = ++total;
    dfsNumber[next] = number;
    vertex[number] = next;
    parent[number] = dfsNumber[frame.node];
    stack.push({ node: next, next: 0 });
  }

  const predecessors = Array.from({ length: total + 1 }, () => []);
  for (let node = 0; node < count; node++) {
    if (!dfsNumber[node]) continue;
    for (const next of adjacency[node]) {
      if (dfsNumber[next]) predecessors[dfsNumber[next]].push(dfsNumber[node]);
    }
  }

  const semi = new Int32Array(total + 1);
  const label = new Int32Array(total + 1);
  const ancestor = new Int32Array(total + 1);
  const immediate = new Int32Array(total + 1);
  const buckets = Array.from({ length: total + 1 }, () => []);
  for (let index = 1; index <= total; index++) {
    semi[index] = index;
    label[index] = index;
  }

  function evalNode(value) {
    if (ancestor[value] === 0) return label[value];
    const path = [];
    let current = value;
    while (ancestor[current] !== 0 && ancestor[ancestor[current]] !== 0) {
      path.push(current);
      current = ancestor[current];
    }
    for (let index = path.length - 1; index >= 0; index--) {
      const node = path[index];
      const ancestorNode = ancestor[node];
      if (semi[label[ancestorNode]] < semi[label[node]]) label[node] = label[ancestorNode];
      ancestor[node] = ancestor[ancestorNode];
    }
    return label[value];
  }

  for (let index = total; index >= 2; index--) {
    for (const predecessor of predecessors[index]) {
      const candidate = evalNode(predecessor);
      if (semi[candidate] < semi[index]) semi[index] = semi[candidate];
    }
    buckets[semi[index]].push(index);
    ancestor[index] = parent[index];
    const bucket = buckets[parent[index]];
    for (const value of bucket) {
      const candidate = evalNode(value);
      immediate[value] = semi[candidate] < semi[value] ? candidate : parent[index];
    }
    bucket.length = 0;
  }
  for (let index = 2; index <= total; index++) {
    if (immediate[index] !== semi[index]) immediate[index] = immediate[immediate[index]];
  }

  const idomByNode = new Int32Array(count);
  for (let index = 2; index <= total; index++) idomByNode[vertex[index]] = vertex[immediate[index]];
  const dominatedSegments = new Map();
  for (let node = 0; node < count; node++) {
    if (!dfsNumber[node] || node < segmentAtSplitNode.length && segmentAtSplitNode[node] === null) continue;
    const segmentId = segmentAtSplitNode[node];
    if (!segmentId) continue;
    dominatedSegments.set(node, segmentId);
  }
  return { dfsNumber, vertex, immediate, idomByNode, dominatedSegments, source };
}

function dominatorSegmentsForTargets(splitGraph, source, targets) {
  const dom = findDominatorSegments(splitGraph, source);
  const result = new Set();
  for (const target of targets) {
    const targetIndex = splitGraph.nodeIndex.get(target);
    if (targetIndex === undefined || !dom.dfsNumber[targetIndex]) continue;
    let node = targetIndex;
    while (node !== dom.source) {
      const segmentId = dom.dominatedSegments.get(node);
      if (segmentId) result.add(segmentId);
      const parent = dom.idomByNode[node];
      if (parent === undefined || parent === node) break;
      node = parent;
    }
  }
  return result;
}

function createSegmentGroups(graph) {
  const groups = new Map();
  for (const [from, edges] of graph) {
    for (const edge of edges) {
      const segmentId = String(edge.segmentId ?? edge.edgeId);
      const pair = [from, edge.to].sort((a, b) => String(a).localeCompare(String(b))).join("\u0000");
      const current = groups.get(segmentId);
      if (current && current.pair !== pair) {
        throw new Error(`segmentId ${segmentId} référence plusieurs paires d'intersections; analyse de coupure refusée.`);
      }
      if (!current) groups.set(segmentId, { segmentId, pair, edges: [], representative: edge });
      groups.get(segmentId).edges.push(edge);
    }
  }
  return groups;
}

function reachableCities(graph, source, cities, excludedSegmentIds = new Set()) {
  const visited = new Set([source]);
  const queue = [source];
  for (let head = 0; head < queue.length; head++) {
    for (const edge of graph.get(queue[head]) || []) {
      if (excludedSegmentIds.has(String(edge.segmentId ?? edge.edgeId))) continue;
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return new Set(cities.filter((city) => visited.has(city.osmId)).map((city) => city.name));
}

function analyzeSegmentClosure(graph, cities, segmentId) {
  const cityPairs = [];
  const lostRoutes = [];
  const inaccessibleFromByCity = new Map(cities.map((city) => [city.name, []]));
  const cannotReachByCity = new Map(cities.map((city) => [city.name, []]));
  const baselineInbound = new Map(cities.map((city) => [city.name, 0]));
  const baselineOutbound = new Map(cities.map((city) => [city.name, 0]));
  for (const source of cities) {
    const before = reachableCities(graph, source.osmId, cities);
    const after = reachableCities(graph, source.osmId, cities, new Set([segmentId]));
    for (const destination of cities) {
      if (source.name === destination.name) continue;
      const wasReachable = before.has(destination.name);
      const isReachable = after.has(destination.name);
      cityPairs.push({ from: source.name, to: destination.name, reachableBefore: wasReachable, reachableAfter: isReachable });
      if (wasReachable) {
        baselineOutbound.set(source.name, baselineOutbound.get(source.name) + 1);
        baselineInbound.set(destination.name, baselineInbound.get(destination.name) + 1);
      }
      if (wasReachable && !isReachable) {
        lostRoutes.push({ from: source.name, to: destination.name });
        inaccessibleFromByCity.get(destination.name).push(source.name);
        cannotReachByCity.get(source.name).push(destination.name);
      }
    }
  }
  const affectedCities = cities
    .filter((city) => inaccessibleFromByCity.get(city.name).length > 0 || cannotReachByCity.get(city.name).length > 0)
    .map((city) => ({
      city: city.name,
      inaccessibleFrom: inaccessibleFromByCity.get(city.name),
      cannotReach: cannotReachByCity.get(city.name),
    }));
  const isolatedCities = affectedCities
    .filter((city) =>
      (baselineInbound.get(city.city) > 0 && city.inaccessibleFrom.length === baselineInbound.get(city.city)) ||
      (baselineOutbound.get(city.city) > 0 && city.cannotReach.length === baselineOutbound.get(city.city)),
    )
    .map((city) => city.city);
  return {
    segmentId,
    totalDirectedCityPairs: cityPairs.length,
    baselineReachablePairs: cityPairs.filter((pair) => pair.reachableBefore).length,
    affectedTripCount: lostRoutes.length,
    lostRoutes,
    affectedCities,
    isolatedCities,
    cityPairs,
  };
}

function analyzeCriticalSegments(graph, cities, { mode = "preferred" } = {}) {
  validateMode(mode);
  const splitGraph = buildSplitGraph(graph);
  const candidates = new Set();
  const terminals = cities.map((city) => city.osmId);
  for (const source of terminals) {
    const destinations = terminals.filter((destination) => destination !== source);
    for (const segmentId of dominatorSegmentsForTargets(splitGraph, source, destinations)) {
      candidates.add(segmentId);
    }
  }

  const groups = createSegmentGroups(graph);
  const critical = [];
  for (const segmentId of candidates) {
    const group = groups.get(segmentId);
    if (!group) continue;
    const impact = analyzeSegmentClosure(graph, cities, segmentId);
    if (impact.affectedTripCount === 0) continue;
    const edge = group.representative;
    critical.push({
      segmentId,
      from: edge.from,
      to: edge.to,
      endpoints: [edge.from, edge.to].sort((a, b) => String(a).localeCompare(String(b))),
      highway: edge.highway ?? null,
      name: edge.name ?? null,
      importance: impact.affectedTripCount / Math.max(1, impact.baselineReachablePairs),
      impact: {
        affectedTripCount: impact.affectedTripCount,
        totalDirectedCityPairs: impact.totalDirectedCityPairs,
        baselineReachablePairs: impact.baselineReachablePairs,
        lostRoutes: impact.lostRoutes,
        affectedCities: impact.affectedCities,
        isolatedCities: impact.isolatedCities,
      },
    });
  }
  return critical.sort((a, b) =>
    b.impact.affectedTripCount - a.impact.affectedTripCount ||
    b.importance - a.importance ||
    a.segmentId.localeCompare(b.segmentId),
  );
}

function rankCityVulnerability(criticalSegments, cities) {
  const cityMap = new Map(cities.map((city) => [city.name, {
    city: city.name,
    lostInboundRoutes: 0,
    lostOutboundRoutes: 0,
    criticalClosuresAffectingCity: 0,
    totalLostRoutes: 0,
  }]));
  for (const segment of criticalSegments) {
    const affectedCities = new Set();
    for (const route of segment.impact.lostRoutes) {
      const from = cityMap.get(route.from);
      const to = cityMap.get(route.to);
      if (from) {
        from.lostOutboundRoutes++;
        from.totalLostRoutes++;
      }
      if (to) {
        to.lostInboundRoutes++;
        to.totalLostRoutes++;
      }
      affectedCities.add(route.from);
      affectedCities.add(route.to);
    }
    for (const name of affectedCities) cityMap.get(name).criticalClosuresAffectingCity++;
  }
  return [...cityMap.values()].sort((a, b) =>
    b.totalLostRoutes - a.totalLostRoutes ||
    b.criticalClosuresAffectingCity - a.criticalClosuresAffectingCity ||
    a.city.localeCompare(b.city),
  );
}

function createJob(type, metadata, run) {
  const running = [...jobs.values()].find((job) => job.status === "running");
  if (running) {
    const error = new Error(`Une analyse est déjà en cours (${running.id}).`);
    error.code = "ANALYSIS_BUSY";
    throw error;
  }
  const job = {
    id: `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    status: "queued",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    progress: { completedSources: 0, totalSources: null },
    metadata,
    result: null,
    error: null,
    cancelRequested: false,
  };
  jobs.set(job.id, job);
  while (jobs.size > MAX_JOBS) {
    const [oldestId, oldest] = jobs.entries().next().value;
    if (oldest.status === "running" || oldest.status === "queued") break;
    jobs.delete(oldestId);
  }
  setImmediate(async () => {
    job.status = "running";
    job.startedAt = new Date().toISOString();
    job.updatedAt = job.startedAt;
    try {
      job.result = await run(job);
      if (job.cancelRequested || job.result?.cancelled) job.status = "cancelled";
      else job.status = "completed";
    } catch (error) {
      job.status = "failed";
      job.error = error.message;
    } finally {
      job.updatedAt = new Date().toISOString();
      job.completedAt = job.updatedAt;
    }
  });
  return publicJob(job);
}

function publicJob(job) {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
    progress: job.progress,
    metadata: job.metadata,
    error: job.error,
    cancelRequested: job.cancelRequested,
  };
}

function getJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  return {
    ...publicJob(job),
    summary: job.status === "completed" ? {
      nodeCount: job.result.nodeCount,
      sourceCount: job.result.sourceCount,
      roadNodeResults: job.result.roadNodes.length,
      roadSegmentResults: job.result.roadSegments.length,
      cityResults: job.result.cities?.length ?? 0,
      normalization: job.result.normalization,
    } : undefined,
  };
}

function getJobResults(jobId, entity, query) {
  const job = jobs.get(jobId);
  if (!job) return null;
  if (job.status !== "completed") {
    const error = new Error("Les résultats ne sont disponibles qu'après la fin du calcul.");
    error.code = "ANALYSIS_NOT_READY";
    throw error;
  }
  if (!["roads", "segments", "cities"].includes(entity)) {
    throw new Error("entity doit être roads, segments ou cities.");
  }
  const rows = entity === "roads" ? job.result.roadNodes
    : entity === "segments" ? job.result.roadSegments
      : job.result.cities;
  if (!rows) throw new Error(`Résultats ${entity} indisponibles pour cette analyse.`);
  return {
    jobId,
    entity,
    mode: job.metadata.mode,
    ...pageResults(rows, query),
  };
}

function requestJobCancellation(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  if (job.status === "running" || job.status === "queued") job.cancelRequested = true;
  return publicJob(job);
}

async function startBetweennessJob({ mode = "preferred" } = {}) {
  validateMode(mode);
  return createJob("betweenness", { mode, exact: true }, async (job) => {
    job.progress = { phase: "loading_graph", completedSources: 0, totalSources: null };
    const [graph, cityRows] = await Promise.all([loadGraph(), getCityAccessPoints()]);
    const cities = normalizeCityTerminals(cityRows);
    const nodeCount = getNodeIds(graph).length;
    const segmentCount = createSegmentGroups(graph).size;
    job.metadata = { ...job.metadata, nodeCount, segmentCount };
    job.progress = { phase: "computing", completedSources: 0, totalSources: nodeCount };
    const result = await computeBetweenness(graph, {
      mode,
      onProgress: (progress) => {
        job.progress = progress;
        job.updatedAt = new Date().toISOString();
      },
      shouldCancel: () => job.cancelRequested,
    });
    if (result.cancelled) return result;
    const nodeScores = new Map(result.roadNodes.map((row) => [String(row.nodeId), row]));
    result.cities = cities.map((city) => {
      const score = nodeScores.get(String(city.osmId)) ?? { raw: 0, normalized: 0 };
      return {
        city: city.name,
        accessPoint: city.osmId,
        raw: score.raw,
        normalized: score.normalized,
        metric: "betweenness of the city's access-point intersection; not municipal-area centrality",
      };
    }).sort((a, b) => b.normalized - a.normalized || a.city.localeCompare(b.city));
    return result;
  });
}

async function getCriticalAnalysis(query = {}) {
  const started = process.hrtime.bigint();
  const [graph, cityRows] = await Promise.all([loadGraph(), getCityAccessPoints()]);
  const cities = normalizeCityTerminals(cityRows);
  if (criticalCacheGraph !== graph) {
    criticalCacheGraph = graph;
    criticalCacheResult = null;
    criticalCachePromise = (async () => {
      const criticalSegments = await analyzeCriticalSegmentsAsync(graph, cities);
      const result = {
        nodeCount: getNodeIds(graph).length,
        directedRelationshipCount: [...graph.values()].reduce((sum, edges) => sum + edges.length, 0),
        segmentCount: createSegmentGroups(graph).size,
        criticalSegments,
        vulnerability: rankCityVulnerability(criticalSegments, cities),
      };
      criticalCacheResult = result;
      return result;
    })();
  }
  try {
    if (!criticalCacheResult) await criticalCachePromise;
  } catch (error) {
    if (criticalCacheGraph === graph) {
      criticalCacheGraph = null;
      criticalCacheResult = null;
      criticalCachePromise = null;
    }
    throw error;
  }
  return {
    nodeCount: criticalCacheResult.nodeCount,
    directedRelationshipCount: criticalCacheResult.directedRelationshipCount,
    segmentCount: criticalCacheResult.segmentCount,
    durationMs: Number(process.hrtime.bigint() - started) / 1e6,
    criticalSegments: pageResults(criticalCacheResult.criticalSegments, query),
    vulnerableCities: pageResults(criticalCacheResult.vulnerability, query),
  };
}

async function getClosureImpact(segmentId) {
  const [graph, cityRows] = await Promise.all([loadGraph(), getCityAccessPoints()]);
  const cities = normalizeCityTerminals(cityRows);
  const groups = createSegmentGroups(graph);
  if (!groups.has(segmentId)) {
    const error = new Error(`Segment inconnu ou non admissible : ${segmentId}.`);
    error.code = "SEGMENT_NOT_FOUND";
    throw error;
  }
  const started = process.hrtime.bigint();
  return {
    ...await analyzeSegmentClosureAsync(graph, cities, segmentId),
    durationMs: Number(process.hrtime.bigint() - started) / 1e6,
  };
}

module.exports = {
  getNodeIds,
  normalizeCityTerminals,
  parsePage,
  pageResults,
  brandesSource,
  computeBetweenness,
  buildSplitGraph,
  findDominatorSegments,
  dominatorSegmentsForTargets,
  createSegmentGroups,
  analyzeSegmentClosure,
  analyzeSegmentClosureAsync,
  analyzeCriticalSegments,
  analyzeCriticalSegmentsAsync,
  rankCityVulnerability,
  createJob,
  getJob,
  getJobResults,
  requestJobCancellation,
  startBetweennessJob,
  getCriticalAnalysis,
  getClosureImpact,
};

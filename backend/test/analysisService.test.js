const test = require("node:test");
const assert = require("node:assert/strict");
require("dotenv").config();
const { buildGraph } = require("../src/services/routeEngine");
const {
  computeBetweenness,
  analyzeCriticalSegments,
  analyzeCriticalSegmentsAsync,
  analyzeSegmentClosure,
  analyzeSegmentClosureAsync,
  rankCityVulnerability,
  dominatorSegmentsForTargets,
  buildSplitGraph,
  pageResults,
} = require("../src/services/analysisService");

function graph(rows) {
  return buildGraph(rows.map(([segmentId, from, to, distanceKm = 1]) => ({
    edgeId: `${segmentId}:${from}->${to}`,
    segmentId,
    from,
    to,
    distanceKm,
    highway: "primary",
    access: null,
    closed: false,
  })));
}

function bidirectional(rows) {
  return graph(rows.flatMap(([id, from, to, distance]) => [
    [id, from, to, distance],
    [id, to, from, distance],
  ]));
}

test("Brandes pondéré donne la betweenness normalisée exacte sur une chaîne", async () => {
  const result = await computeBetweenness(bidirectional([
    ["ab", "a", "b"], ["bc", "b", "c"],
  ]), { mode: "shortest", yieldEvery: 1 });
  const scores = new Map(result.roadNodes.map((row) => [row.nodeId, row]));
  assert.equal(scores.get("b").raw, 2);
  assert.equal(scores.get("b").normalized, 1);
  assert.equal(scores.get("a").normalized, 0);
  assert.equal(scores.get("c").normalized, 0);
  assert.equal(result.sourceCount, 3);
});

test("Brandes partage la centralité sur deux chemins alternatifs de coût égal", async () => {
  const result = await computeBetweenness(graph([
    ["ab", "a", "b"], ["ad", "a", "d"],
    ["bc", "b", "c"], ["dc", "d", "c"],
  ]), { mode: "shortest" });
  const scores = new Map(result.roadNodes.map((row) => [row.nodeId, row]));
  assert.equal(scores.get("b").raw, 0.5);
  assert.equal(scores.get("d").raw, 0.5);
  assert.equal(scores.get("b").normalized, 0.5 / 6);
});

test("un segment-pont fermé isole la ville et rapporte les trajets directionnels touchés", () => {
  const network = bidirectional([["ab", "a", "b"], ["bc", "b", "c"]]);
  const cities = [{ name: "Alpha", osmId: "a" }, { name: "Beta", osmId: "b" }, { name: "Gamma", osmId: "c" }];
  const impact = analyzeSegmentClosure(network, cities, "bc");
  assert.equal(impact.affectedTripCount, 4);
  assert.deepEqual(impact.lostRoutes, [
    { from: "Alpha", to: "Gamma" },
    { from: "Beta", to: "Gamma" },
    { from: "Gamma", to: "Alpha" },
    { from: "Gamma", to: "Beta" },
  ]);
  assert.deepEqual(impact.affectedCities, [
    { city: "Alpha", inaccessibleFrom: ["Gamma"], cannotReach: ["Gamma"] },
    { city: "Beta", inaccessibleFrom: ["Gamma"], cannotReach: ["Gamma"] },
    { city: "Gamma", inaccessibleFrom: ["Alpha", "Beta"], cannotReach: ["Alpha", "Beta"] },
  ]);
  assert.deepEqual(impact.isolatedCities, ["Gamma"]);
});

test("un segment de transit important mais contournable n'est pas classé comme coupure critique", () => {
  const network = bidirectional([
    ["ab", "a", "b"], ["bc", "b", "c"], ["ac", "a", "c"],
  ]);
  const cities = [{ name: "Alpha", osmId: "a" }, { name: "Charlie", osmId: "c" }];
  assert.deepEqual(analyzeCriticalSegments(network, cities), []);
  assert.equal(analyzeSegmentClosure(network, cities, "ab").affectedTripCount, 0);
});

test("les analyses asynchrones donnent les mêmes résultats exacts", async () => {
  const network = bidirectional([["ab", "a", "b"], ["bc", "b", "c"]]);
  const cities = [{ name: "Alpha", osmId: "a" }, { name: "Beta", osmId: "b" }, { name: "Gamma", osmId: "c" }];
  assert.deepEqual(await analyzeCriticalSegmentsAsync(network, cities), analyzeCriticalSegments(network, cities));
  assert.deepEqual(await analyzeSegmentClosureAsync(network, cities, "bc"), analyzeSegmentClosure(network, cities, "bc"));
});

test("l'accessibilité orientée reste asymétrique après une fermeture", () => {
  const network = graph([["ab", "a", "b"], ["bc", "b", "c"]]);
  const cities = [{ name: "Alpha", osmId: "a" }, { name: "Beta", osmId: "b" }, { name: "Gamma", osmId: "c" }];
  const impact = analyzeSegmentClosure(network, cities, "bc");
  assert.deepEqual(impact.lostRoutes, [
    { from: "Alpha", to: "Gamma" },
    { from: "Beta", to: "Gamma" },
  ]);
  assert.equal(impact.totalDirectedCityPairs, 6);
  assert.equal(impact.baselineReachablePairs, 3);
});

test("les dominatrices identifient les arcs orientés obligatoires pour les terminaux", () => {
  const network = graph([["ab", "a", "b"], ["bd", "b", "d"]]);
  const candidates = dominatorSegmentsForTargets(buildSplitGraph(network), "a", ["d"]);
  assert.ok(candidates.has("ab"));
  assert.ok(candidates.has("bd"));
});

test("classe la vulnérabilité par nombre cumulé de trajets perdus", () => {
  const cities = [{ name: "Alpha" }, { name: "Beta" }, { name: "Gamma" }];
  const ranked = rankCityVulnerability([
    { impact: { lostRoutes: [{ from: "Alpha", to: "Gamma" }, { from: "Beta", to: "Gamma" }] } },
    { impact: { lostRoutes: [{ from: "Alpha", to: "Beta" }] } },
  ], cities);
  assert.deepEqual(ranked, [
    { city: "Alpha", lostInboundRoutes: 0, lostOutboundRoutes: 2, criticalClosuresAffectingCity: 2, totalLostRoutes: 2 },
    { city: "Gamma", lostInboundRoutes: 2, lostOutboundRoutes: 0, criticalClosuresAffectingCity: 1, totalLostRoutes: 2 },
    { city: "Beta", lostInboundRoutes: 1, lostOutboundRoutes: 1, criticalClosuresAffectingCity: 2, totalLostRoutes: 2 },
  ].sort((a, b) => b.totalLostRoutes - a.totalLostRoutes ||
    b.criticalClosuresAffectingCity - a.criticalClosuresAffectingCity ||
    a.city.localeCompare(b.city)));
});

test("pagine les résultats et refuse les bornes excessives", () => {
  assert.deepEqual(pageResults([1, 2, 3, 4], { limit: "2", offset: "1" }), {
    count: 4, limit: 2, offset: 1, results: [2, 3], hasMore: true,
  });
  assert.throws(() => pageResults([], { limit: "1000" }), /limit/);
});

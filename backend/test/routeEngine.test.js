const test = require("node:test");
const assert = require("node:assert/strict");
require("dotenv").config();
const {
  buildGraph,
  dijkstra,
  getRouteAlternatives,
} = require("../src/services/routeEngine");
const { getRouteCacheKey } = require("../src/services/cacheService");
const { findUndirectedBridgeEdges } = require("../src/services/routeService");

function graph(rows) {
  return buildGraph(rows.map(([edgeId, from, to, distanceKm, highway, maxspeed, closed = false, access = null]) => ({
    edgeId,
    segmentId: edgeId,
    from,
    to,
    distanceKm,
    highway,
    maxspeed,
    closed,
    access,
  })));
}

test("calcule le trajet le plus court et le plus rapide selon des critères distincts", () => {
  const network = graph([
    ["direct", "a", "b", 10, "primary", "30"],
    ["highway-1", "a", "c", 7, "primary", "100"],
    ["highway-2", "c", "b", 7, "primary", "100"],
  ]);
  const shortest = dijkstra(network, "a", "b", { mode: "shortest" });
  const fastest = dijkstra(network, "a", "b", { mode: "fastest" });
  assert.deepEqual(shortest.segments.map((edge) => edge.edgeId), ["direct"]);
  assert.deepEqual(fastest.segments.map((edge) => edge.edgeId), ["highway-1", "highway-2"]);
  assert.equal(shortest.distanceKm, 10);
  assert.ok(fastest.durationMinutes < shortest.durationMinutes);
});

test("exclut les segments fermés et propose jusqu'à trois routes distinctes", () => {
  const network = graph([
    ["ab", "a", "b", 1, "primary", "60", true],
    ["ac", "a", "c", 2, "primary", "60"],
    ["cb", "c", "b", 2, "primary", "60"],
    ["ad", "a", "d", 3, "primary", "60"],
    ["db", "d", "b", 3, "primary", "60"],
    ["ae", "a", "e", 4, "primary", "60"],
    ["eb", "e", "b", 4, "primary", "60"],
  ]);
  const routes = getRouteAlternatives(network, "a", "b", { mode: "shortest", limit: 3 });
  assert.equal(routes.length, 3);
  assert.deepEqual(routes.map((route) => route.segments.map((edge) => edge.edgeId)), [
    ["ac", "cb"],
    ["ad", "db"],
    ["ae", "eb"],
  ]);
  assert.equal(dijkstra(network, "a", "b", { mode: "shortest" }).distanceKm, 4);
});

test("les trois alternatives sont distinctes et correspondent aux trois coûts minimaux exacts", () => {
  const network = graph([
    ["ab", "a", "b", 1, "primary", "60"],
    ["bd", "b", "d", 2, "primary", "60"],
    ["ac", "a", "c", 1, "primary", "60"],
    ["cd", "c", "d", 2, "primary", "60"],
    ["ae", "a", "e", 2, "primary", "60"],
    ["ed", "e", "d", 2, "primary", "60"],
    ["af", "a", "f", 4, "primary", "60"],
    ["fd", "f", "d", 1, "primary", "60"],
    ["bc", "b", "c", 0.1, "primary", "60", true],
    ["private-a", "a", "p", 0.01, "primary", "120", false, "private"],
    ["private-d", "p", "d", 0.01, "primary", "120", false, "private"],
  ]);
  const routes = getRouteAlternatives(network, "a", "d", { mode: "shortest", limit: 3 });
  const actual = routes.map((route) => route.segments.map((edge) => edge.edgeId).join(","));
  assert.equal(new Set(actual).size, 3);
  assert.deepEqual(actual, ["ab,bd", "ac,cd", "ae,ed"]);
  for (const route of routes) {
    assert.equal(route.intersections[0], "a");
    assert.equal(route.intersections.at(-1), "d");
    assert.equal(route.segments.length, route.intersections.length - 1);
    route.segments.forEach((edge, index) => {
      assert.equal(edge.from, route.intersections[index]);
      assert.equal(edge.to, route.intersections[index + 1]);
      assert.equal(edge.closed, false);
    });
  }
});

test("refuse les distances invalides même sur un segment fermé", () => {
  assert.throws(() => graph([["bad", "a", "b", -1, "primary", "50", true]]), /Distance invalide/);
});

test("isole les clés de cache selon le mode et le sens de trajet", () => {
  assert.notEqual(getRouteCacheKey("Ngaoundéré", "Garoua", "shortest"), getRouteCacheKey("Ngaoundéré", "Garoua", "fastest"));
  assert.notEqual(getRouteCacheKey("Ngaoundéré", "Garoua"), getRouteCacheKey("Garoua", "Ngaoundéré"));
  assert.equal(getRouteCacheKey(" Ngaoundéré ", "GAROUA"), getRouteCacheKey("ngaoundéré", "garoua", "preferred"));
});

test("détecte les ponts sans récursion profonde", () => {
  const rows = [];
  for (let index = 0; index < 25000; index++) {
    rows.push([`edge-${index}`, `n${index}`, `n${index + 1}`, 1, "primary", "50"]);
  }
  const bridges = findUndirectedBridgeEdges(graph(rows));
  assert.equal(bridges.size, 25000);
  assert.ok(bridges.has(["n0", "n1"].join("\u0000")));
});

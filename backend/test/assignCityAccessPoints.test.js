const test = require("node:test");
const assert = require("node:assert/strict");
const neo4j = require("neo4j-driver");
const {
  neo4jIdToString, assertNonNegativeFiniteDistance, hasDirectedPath, assertExpectedCities,
  buildGraph, getCandidates, dijkstraReachable, selectBestTriplet, assertActiveRelations, isExpectedLockConstraint,
} = require("../src/database/assignCityAccessPoints");

test("convertit les identifiants Neo4j", () => {
  assert.equal(neo4jIdToString(neo4j.int("248764853")), "248764853");
  assert.equal(neo4jIdToString("abc"), "abc");
  assert.throws(() => neo4jIdToString({}), /entier Neo4j/);
});

test("rejette les distances invalides", () => {
  for (const distance of [NaN, Infinity, -1, "2"]) assert.throws(() => assertNonNegativeFiniteDistance(distance, "test"), /Distance invalide/);
});

test("BFS respecte les directions sans trier la file", () => {
  const graph = new Map([["a", new Set(["b", "c"])], ["b", new Set(["d"])], ["c", new Set()], ["d", new Set()]]);
  assert.equal(hasDirectedPath(graph, "a", "d"), true);
  assert.equal(hasDirectedPath(graph, "d", "a"), false);
});

test("valide exactement les trois villes", () => {
  const cities = ["Ngaoundéré", "Garoua", "Maroua"].map((name, index) => ({ name, latitude: index + 1, longitude: index + 2 }));
  assert.doesNotThrow(() => assertExpectedCities(cities));
  assert.throws(() => assertExpectedCities(cities.slice(0, 2)), /trois villes/);
});

function completeGraph() {
  const rows = [
    ["n", "g", 7.3277, 13.5847, 9.3017, 13.3977], ["g", "n", 9.3017, 13.3977, 7.3277, 13.5847],
    ["n", "m", 7.3277, 13.5847, 10.591, 14.3159], ["m", "n", 10.591, 14.3159, 7.3277, 13.5847],
    ["g", "m", 9.3017, 13.3977, 10.591, 14.3159], ["m", "g", 10.591, 14.3159, 9.3017, 13.3977],
  ];
  return buildGraph(rows.map(([from, to, fromLatitude, fromLongitude, toLatitude, toLongitude]) => ({ from, to, fromLatitude, fromLongitude, toLatitude, toLongitude, distanceKm: 1, access: null })));
}

test("accepte un triplet distinct et connecté et rejette les osmId dupliqués", () => {
  const { graph } = completeGraph();
  const candidates = new Map([["Ngaoundéré", [{ osmId: "n", distanceMeters: 1 }]], ["Garoua", [{ osmId: "g", distanceMeters: 2 }]], ["Maroua", [{ osmId: "m", distanceMeters: 3 }]]]);
  const selection = selectBestTriplet(candidates, graph);
  assert.equal(selection.totalDistanceMeters, 6);
  assert.equal(Object.keys(selection.routes).length, 6);
  assert.ok(Object.values(selection.routes).every(Boolean));
  candidates.set("Maroua", [{ osmId: "n", distanceMeters: 3 }]);
  assert.throws(() => selectBestTriplet(candidates, graph), /Aucun triplet distinct/);
});

test("rejette un trajet dirigé impossible et un point sans entrée ou sortie", () => {
  const graph = new Map([["n", [{ to: "g", distanceKm: 1 }]], ["g", [{ to: "m", distanceKm: 1 }]], ["m", []]]);
  const candidates = new Map([["Ngaoundéré", [{ osmId: "n", distanceMeters: 1 }]], ["Garoua", [{ osmId: "g", distanceMeters: 1 }]], ["Maroua", [{ osmId: "m", distanceMeters: 1 }]]]);
  assert.throws(() => selectBestTriplet(candidates, graph), /six trajets/);
  const points = new Map([["n", { latitude: 7.3277, longitude: 13.5847 }], ["g", { latitude: 9.3017, longitude: 13.3977 }], ["m", { latitude: 10.591, longitude: 14.3159 }]]);
  assert.deepEqual(getCandidates({ name: "Maroua", latitude: 10.591, longitude: 14.3159 }, graph, points), []);
});

test("borne les candidats et les trie de façon déterministe", () => {
  const rows = [];
  for (let index = 0; index < 25; index++) {
    const from = `n${String(index).padStart(2, "0")}`;
    const to = `n${String((index + 1) % 25).padStart(2, "0")}`;
    const coordinates = { fromLatitude: 7.3277, fromLongitude: 13.5847, toLatitude: 7.3277, toLongitude: 13.5847 };
    rows.push({ from, to, ...coordinates, distanceKm: 1, access: null });
  }
  const { graph, coordinates, incoming } = buildGraph(rows);
  const candidates = getCandidates({ latitude: 7.3277, longitude: 13.5847 }, graph, coordinates, incoming);
  assert.equal(candidates.length, 20);
  assert.deepEqual(candidates.map(({ osmId }) => osmId), Array.from({ length: 20 }, (_, index) => `n${String(index).padStart(2, "0")}`));
});

test("préserve le type original de l'osmId pour le MATCH Neo4j", () => {
  const coordinates = { fromLatitude: 7.3277, fromLongitude: 13.5847, toLatitude: 7.3277, toLongitude: 13.5847 };
  const { graph, coordinates: points, incoming, osmIdValues } = buildGraph([
    { from: 9, to: 10, ...coordinates, distanceKm: 1, access: null },
    { from: 10, to: 9, ...coordinates, distanceKm: 1, access: null },
  ]);
  const candidate = getCandidates({ latitude: 7.3277, longitude: 13.5847 }, graph, points, incoming, osmIdValues)
    .find(({ osmId }) => osmId === "9");
  assert.equal(candidate.osmId, "9");
  assert.equal(candidate.osmIdValue, 9);
});

test("Dijkstra respecte les segments interdits, leur sens et les coûts valides", () => {
  const rows = [
    { from: "a", to: "b", distanceKm: 2, access: null, highway: "primary" },
    { from: "b", to: "c", distanceKm: 1, access: "private" },
    { from: "a", to: "c", distanceKm: 5, access: null, surface: "gravel" },
  ];
  const { graph } = buildGraph(rows.map((edge) => ({
    ...edge,
    fromLatitude: 1, fromLongitude: 1, toLatitude: 1, toLongitude: 1,
  })));
  assert.deepEqual([...dijkstraReachable(graph, "a", ["b", "c"])].sort(), ["b", "c"]);
  assert.deepEqual([...dijkstraReachable(graph, "c", ["a"])], []);
});

test("refuse les distances invalides lors de la construction du graphe", () => {
  assert.throws(() => buildGraph([{
    from: "a", to: "b", fromLatitude: 1, fromLongitude: 1, toLatitude: 1, toLongitude: 1,
    distanceKm: NaN, access: null,
  }]), /Distance invalide/);
});

test("valide les trois relations actives attendues", () => {
  const assignments = [{ cityName: "Ngaoundéré", osmId: "n" }, { cityName: "Garoua", osmId: "g" }, { cityName: "Maroua", osmId: "m" }];
  assert.doesNotThrow(() => assertActiveRelations(new Map([["Ngaoundéré", ["n"]], ["Garoua", ["g"]], ["Maroua", ["m"]]]), assignments));
  assert.throws(() => assertActiveRelations(new Map([["Ngaoundéré", ["n", "x"]], ["Garoua", ["g"]], ["Maroua", ["m"]]]), assignments), /exactement une relation/);
});

test("accepte exactement la définition Neo4j de la contrainte de verrou", () => {
  const valid = { name: "maintenance_lock_name_unique", type: "NODE_PROPERTY_UNIQUENESS", entityType: "NODE", labelsOrTypes: ["MaintenanceLock"], properties: ["name"] };
  const record = { get: (field) => valid[field] };
  assert.equal(isExpectedLockConstraint(record), true);
  assert.equal(isExpectedLockConstraint({ get: (field) => ({ ...valid, type: "UNIQUENESS" })[field] }), false);
  assert.equal(isExpectedLockConstraint({ get: (field) => ({ ...valid, properties: ["name", "other"] })[field] }), false);
});

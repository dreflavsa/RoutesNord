const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  buildSyntheticDataset,
  serializeDataset,
  writeSyntheticDataset,
} = require("../src/database/generateSyntheticRoadNetwork");

const OPTIONS = { seed: "e7-validation-42", vertices: 24, segments: 41, cities: 3 };

function readJsonLines(content) {
  return content.trim().split("\n").map((line) => JSON.parse(line));
}

test("même graine et paramètres produisent exactement les mêmes fichiers", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routesnord-e7-repeat-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const first = writeSyntheticDataset(
    buildSyntheticDataset(OPTIONS),
    path.join(root, "first"),
  );
  const second = writeSyntheticDataset(
    buildSyntheticDataset(OPTIONS),
    path.join(root, "second"),
  );
  for (const file of fs.readdirSync(first).sort()) {
    assert.deepEqual(fs.readFileSync(path.join(first, file)), fs.readFileSync(path.join(second, file)));
  }
});

test("une graine différente produit un jeu différent", () => {
  const first = serializeDataset(buildSyntheticDataset(OPTIONS));
  const second = serializeDataset(buildSyntheticDataset({ ...OPTIONS, seed: "e7-validation-43" }));
  assert.notDeepEqual(first.get("intersections.jsonl"), second.get("intersections.jsonl"));
  assert.notDeepEqual(first.get("road_segments.jsonl"), second.get("road_segments.jsonl"));
});

test("les paires de segments sont distinctes jusque dans un graphe complet", () => {
  const dataset = buildSyntheticDataset({ seed: 7, vertices: 6, segments: 15, cities: 3 });
  const pairs = dataset.roadSegments.map(({ fromOsmId, toOsmId }) =>
    [fromOsmId, toOsmId].sort().join("|"));
  assert.equal(new Set(pairs).size, 15);
});

test("respecte les volumes, identifiants, extrémités, propriétés routières et poids", () => {
  const dataset = buildSyntheticDataset(OPTIONS);
  assert.equal(dataset.intersections.length, OPTIONS.vertices);
  assert.equal(dataset.roadSegments.length, OPTIONS.segments);
  assert.equal(dataset.cities.length, OPTIONS.cities);
  assert.equal(new Set(dataset.intersections.map(({ osmId }) => osmId)).size, OPTIONS.vertices);
  assert.equal(new Set(dataset.roadSegments.map(({ segmentId }) => segmentId)).size, OPTIONS.segments);
  const knownNodes = new Set(dataset.intersections.map(({ osmId }) => osmId));
  for (const road of dataset.roadSegments) {
    assert.ok(knownNodes.has(road.fromOsmId));
    assert.ok(knownNodes.has(road.toOsmId));
    assert.notEqual(road.fromOsmId, road.toOsmId);
    assert.ok(Number.isFinite(road.distanceKm) && road.distanceKm > 0);
    assert.ok(["primary", "secondary", "tertiary", "residential", "unclassified"].includes(road.highway));
    assert.ok(["asphalt", "compacted", "gravel"].includes(road.surface));
    assert.deepEqual(road.geometry[0], [
      dataset.intersections.find(({ osmId }) => osmId === road.fromOsmId).longitude,
      dataset.intersections.find(({ osmId }) => osmId === road.fromOsmId).latitude,
    ]);
    assert.deepEqual(road.geometry[1], [
      dataset.intersections.find(({ osmId }) => osmId === road.toOsmId).longitude,
      dataset.intersections.find(({ osmId }) => osmId === road.toOsmId).latitude,
    ]);
  }
  assert.equal(new Set(dataset.cityAccessPoints.map(({ osmId }) => osmId)).size, OPTIONS.cities);
  assert.ok(dataset.cityAccessPoints.every(({ osmId }) => knownNodes.has(osmId)));
  assert.equal(dataset.manifest.counts.intersections, OPTIONS.vertices);
  assert.equal(dataset.manifest.counts.roadSegments, OPTIONS.segments);
});

test("refuse les volumes impossibles et ne remplace jamais un dossier existant", (t) => {
  assert.throws(() => buildSyntheticDataset({ ...OPTIONS, segments: OPTIONS.vertices - 2 }));
  assert.throws(() => buildSyntheticDataset({ ...OPTIONS, cities: OPTIONS.vertices + 1 }));

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routesnord-e7-no-overwrite-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const existing = path.join(root, "existing");
  fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, "keep.txt"), "preserve");
  assert.throws(() => writeSyntheticDataset(buildSyntheticDataset(OPTIONS), existing));
  assert.equal(fs.readFileSync(path.join(existing, "keep.txt"), "utf8"), "preserve");
});

test("les JSONL écrits relisent les volumes demandés sans importer ni accéder aux bases", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routesnord-e7-format-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = writeSyntheticDataset(buildSyntheticDataset(OPTIONS), path.join(root, "dataset"));
  const intersections = readJsonLines(fs.readFileSync(path.join(output, "intersections.jsonl"), "utf8"));
  const roads = readJsonLines(fs.readFileSync(path.join(output, "road_segments.jsonl"), "utf8"));
  const cities = readJsonLines(fs.readFileSync(path.join(output, "cities.jsonl"), "utf8"));
  const links = readJsonLines(fs.readFileSync(path.join(output, "city_access_points.jsonl"), "utf8"));
  assert.equal(intersections.length, OPTIONS.vertices);
  assert.equal(roads.length, OPTIONS.segments);
  assert.equal(cities.length, OPTIONS.cities);
  assert.equal(links.length, OPTIONS.cities);
  assert.ok(intersections.every(({ source }) => source === "RoutesNord synthetic generator"));
  assert.ok(roads.every(({ source }) => source === "RoutesNord synthetic generator"));
});

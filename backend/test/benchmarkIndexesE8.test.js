const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildSyntheticDataset, writeSyntheticDataset } = require("../src/database/generateSyntheticRoadNetwork");
const {
  INDEX_NAMES,
  QUERIES,
  benchmark,
  parseArguments,
  percentGain,
  readDataset,
  summarize,
  validateTargetEnvironment,
} = require("../scripts/benchmarkIndexesE8");

const DATASET_OPTIONS = { seed: "e8-test", vertices: 12, segments: 18, cities: 4 };

test("les arguments E8 exigent un dataset et un nouveau rapport et bornent les répétitions", () => {
  assert.throws(() => parseArguments([]), /--dataset/);
  assert.throws(() => parseArguments(["--dataset", "/tmp/data", "--report", "/tmp/report", "--repetitions", "2"]), /entre 3 et 100/);
  assert.throws(() => parseArguments(["--dataset", "/tmp/data", "--report", "/tmp/report", "--unknown", "x"]), /inconnu/);
  const parsed = parseArguments(["--dataset", "/tmp/data", "--report", "/tmp/report", "--repetitions", "5"]);
  assert.equal(parsed.repetitions, 5);
  assert.equal(parsed.warmups, 2);
});

test("l'environnement refuse une base distante, le nom de production et les variables implicites", () => {
  assert.throws(() => validateTargetEnvironment({}), /Définissez explicitement/);
  const base = {
    NEO4J_E8_URI: "bolt://127.0.0.1:17687",
    NEO4J_E8_USER: "neo4j",
    NEO4J_E8_PASSWORD: "test-only",
  };
  assert.throws(() => validateTargetEnvironment({ ...base, NEO4J_E8_DATABASE: "neo4j" }), /routesnord-e8-/);
  assert.throws(() => validateTargetEnvironment({ ...base, NEO4J_E8_URI: "bolt://example.com:7687", NEO4J_E8_DATABASE: "routesnord-e8-test" }), /loopback/);
  assert.equal(validateTargetEnvironment({ ...base, NEO4J_E8_DATABASE: "routesnord-e8-test" }).database, "routesnord-e8-test");
});

test("les jeux E7 sans données ou incohérents sont refusés", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routesnord-e8-input-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => readDataset(root), /manifest.json absent/);
  const output = writeSyntheticDataset(
    buildSyntheticDataset(DATASET_OPTIONS),
    path.join(root, "dataset"),
  );
  const dataset = readDataset(output);
  assert.equal(dataset.intersections.length, DATASET_OPTIONS.vertices);
  const manifestPath = path.join(output, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.counts.roadSegments += 1;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => readDataset(output), /volumes des JSONL/);
});

test("calcule moyenne, médiane et variation de latence", () => {
  assert.deepEqual(summarize([9, 1, 5, 3]), {
    repetitions: 4,
    meanMs: 4.5,
    medianMs: 4,
    samplesMs: [9, 1, 5, 3],
  });
  assert.equal(percentGain(100, 75), 25);
  assert.equal(percentGain(100, 120), -20);
  assert.equal(percentGain(0, 0), null);
});

test("les deux cibles d'index sont uniques et sans ambiguïté", () => {
  assert.equal(new Set(INDEX_NAMES).size, 2);
  assert.deepEqual(QUERIES.map(({ index }) => index.name), INDEX_NAMES);
  assert.ok(QUERIES.every(({ index }) => !index.cypher.includes("IF NOT EXISTS")));
  assert.ok(QUERIES[0].cypher.includes("i.osmId IN $osmIds"));
  assert.ok(QUERIES[1].cypher.includes("c.name IN $names"));
});

test("refuse avant toute connexion si l'isolation Neo4j n'est pas explicite", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routesnord-e8-offline-"));
  try {
    const datasetDirectory = writeSyntheticDataset(
      buildSyntheticDataset(DATASET_OPTIONS),
      path.join(root, "dataset"),
    );
    await assert.rejects(benchmark({
      options: { datasetDirectory, reportPath: path.join(root, "report.json"), repetitions: 3, warmups: 0 },
      env: {},
    }), /Définissez explicitement/);
    assert.equal(fs.existsSync(path.join(root, "report.json")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("refuse un rapport existant ou placé dans le dossier du jeu E7", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routesnord-e8-output-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const datasetDirectory = writeSyntheticDataset(
    buildSyntheticDataset(DATASET_OPTIONS),
    path.join(root, "dataset"),
  );
  const env = {
    NEO4J_E8_URI: "bolt://127.0.0.1:17687",
    NEO4J_E8_USER: "neo4j",
    NEO4J_E8_PASSWORD: "test-only",
    NEO4J_E8_DATABASE: "routesnord-e8-test",
  };
  await assert.rejects(benchmark({
    options: { datasetDirectory, reportPath: path.join(datasetDirectory, "report.json"), repetitions: 3, warmups: 0 },
    env,
  }), /ne peut pas être écrit dans le répertoire/);
  const existingReport = path.join(root, "existing.json");
  fs.writeFileSync(existingReport, "preserve");
  await assert.rejects(benchmark({
    options: { datasetDirectory, reportPath: existingReport, repetitions: 3, warmups: 0 },
    env,
  }), /existe déjà/);
  assert.equal(fs.readFileSync(existingReport, "utf8"), "preserve");
});

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROAD_TYPES = ["primary", "secondary", "tertiary", "residential", "unclassified"];
const SURFACES = ["asphalt", "compacted", "gravel"];
const OUTPUT_FILES = [
  "intersections.jsonl",
  "road_segments.jsonl",
  "cities.jsonl",
  "city_access_points.jsonl",
  "manifest.json",
];
const MAX_VERTICES = 100_000;
const MAX_SEGMENTS = 250_000;

function hashSeed(seed) {
  return crypto.createHash("sha256").update(seed).digest("hex").slice(0, 16);
}

function makeRandom(seed) {
  const hash = crypto.createHash("sha256").update(seed).digest();
  let state = hash.readUInt32LE(0);
  if (state === 0) state = 0x6d2b79f5;
  const nextUint32 = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  };
  return () => {
    const high = nextUint32() & 0x1fffff;
    const low = nextUint32();
    return (high * 0x100000000 + low) / 0x20000000000000;
  };
}

function validateCount(value, name, { min, max }) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} doit être un entier entre ${min} et ${max}.`);
  }
}

function pairIndex(from, to, vertices) {
  return (from * (2 * vertices - from - 1)) / 2 + (to - from - 1);
}

function pairFromIndex(index, vertices) {
  let low = 0;
  let high = vertices - 1;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    const start = pairIndex(middle, middle + 1, vertices);
    if (start <= index) low = middle;
    else high = middle;
  }
  const start = pairIndex(low, low + 1, vertices);
  return [low, low + 1 + (index - start)];
}

function sampleWithoutReplacement(count, population, random) {
  const selected = new Set();
  for (let cursor = population - count; cursor < population; cursor += 1) {
    const candidate = Math.floor(random() * (cursor + 1));
    selected.add(selected.has(candidate) ? cursor : candidate);
  }
  return selected;
}

function haversineKm(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) *
    Math.sin(longitudeDelta / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function jsonl(rows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

function buildSyntheticDataset({ seed, vertices, segments, cities = 3 }) {
  if ((typeof seed !== "string" && typeof seed !== "number") || String(seed).length === 0 || String(seed).length > 128) {
    throw new Error("seed doit être une chaîne ou un nombre non vide de 128 caractères maximum.");
  }
  const normalizedSeed = String(seed);
  validateCount(vertices, "vertices", { min: 2, max: MAX_VERTICES });
  validateCount(cities, "cities", { min: 1, max: vertices });
  const maxPairs = (vertices * (vertices - 1)) / 2;
  validateCount(segments, "segments", { min: vertices - 1, max: Math.min(maxPairs, MAX_SEGMENTS) });

  const seedId = hashSeed(normalizedSeed);
  const random = makeRandom(normalizedSeed);
  const intersections = Array.from({ length: vertices }, (_, index) => {
    const row = Math.floor(index / 1000);
    const column = index % 1000;
    const latitude = Number((8 + row * 0.004 + (random() - 0.5) * 0.0004).toFixed(6));
    const longitude = Number((13 + column * 0.004 + (random() - 0.5) * 0.0004).toFixed(6));
    return {
      osmId: `synthetic-${seedId}-intersection-${String(index + 1).padStart(6, "0")}`,
      latitude,
      longitude,
      source: "RoutesNord synthetic generator",
    };
  });

  const chainPairs = Array.from({ length: vertices - 1 }, (_, from) => [from, from + 1]);
  const chainIndexes = new Set(chainPairs.map(([from, to]) => pairIndex(from, to, vertices)));
  const extraPopulation = maxPairs - chainIndexes.size;
  const extraIndexes = sampleWithoutReplacement(
    segments - chainPairs.length,
    extraPopulation,
    random,
  );
  const extraPairs = [];
  for (const rank of extraIndexes) {
    let actualIndex = rank;
    for (const excluded of chainIndexes) {
      if (excluded <= actualIndex) actualIndex += 1;
      else break;
    }
    extraPairs.push(pairFromIndex(actualIndex, vertices));
  }

  const roadSegments = [...chainPairs, ...extraPairs].map(([fromIndex, toIndex], index) => {
    const from = intersections[fromIndex];
    const to = intersections[toIndex];
    const distanceKm = Number(haversineKm(from, to).toFixed(6));
    if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
      throw new Error(`Distance synthétique invalide pour le segment ${index}.`);
    }
    const highway = ROAD_TYPES[index % ROAD_TYPES.length];
    return {
      segmentId: `synthetic-${seedId}-segment-${String(index + 1).padStart(6, "0")}`,
      osmWayId: `synthetic-${seedId}-way-${String(index + 1).padStart(6, "0")}`,
      fromOsmId: from.osmId,
      toOsmId: to.osmId,
      highway,
      name: `Synthetic Road ${String(index + 1).padStart(6, "0")}`,
      ref: null,
      surface: SURFACES[index % SURFACES.length],
      smoothness: null,
      oneway: index >= chainPairs.length && random() < 0.15 ? "yes" : null,
      access: null,
      maxspeed: `${highway === "primary" ? 60 : highway === "secondary" ? 50 : 30}`,
      distanceKm,
      geometry: [[from.longitude, from.latitude], [to.longitude, to.latitude]],
      source: "RoutesNord synthetic generator",
    };
  });

  const cityIndexes = Array.from({ length: cities }, (_, index) =>
    cities === 1 ? 0 : Math.round((index * (vertices - 1)) / (cities - 1)));
  const cityRows = cityIndexes.map((intersectionIndex, index) => {
    const point = intersections[intersectionIndex];
    return {
      id: `synthetic-${seedId}-city-${String(index + 1).padStart(3, "0")}`,
      name: `Synthetic City ${String(index + 1).padStart(3, "0")}`,
      region: "Synthetic",
      latitude: point.latitude,
      longitude: point.longitude,
      source: "RoutesNord synthetic generator",
      accessPointOsmId: point.osmId,
    };
  });
  const accessPoints = cityRows.map(({ name, accessPointOsmId }) => ({
    cityName: name,
    osmId: accessPointOsmId,
  }));
  const manifest = {
    formatVersion: 1,
    source: "RoutesNord synthetic generator",
    seed: normalizedSeed,
    counts: {
      intersections: intersections.length,
      roadSegments: roadSegments.length,
      cities: cityRows.length,
      directedRelationshipsAfterImport: roadSegments.reduce(
        (total, segment) => total + (segment.oneway === "yes" ? 1 : 2),
        0,
      ),
    },
    files: OUTPUT_FILES.filter((file) => file !== "manifest.json"),
  };

  return {
    intersections,
    roadSegments,
    cities: cityRows,
    cityAccessPoints: accessPoints,
    manifest,
  };
}

function serializeDataset(dataset) {
  return new Map([
    ["intersections.jsonl", jsonl(dataset.intersections)],
    ["road_segments.jsonl", jsonl(dataset.roadSegments)],
    ["cities.jsonl", jsonl(dataset.cities)],
    ["city_access_points.jsonl", jsonl(dataset.cityAccessPoints)],
    ["manifest.json", `${JSON.stringify(dataset.manifest, null, 2)}\n`],
  ]);
}

function writeSyntheticDataset(dataset, outputDirectory) {
  const outputPath = path.resolve(outputDirectory);
  fs.mkdirSync(outputPath);
  const createdFiles = [];
  try {
    for (const [fileName, content] of serializeDataset(dataset)) {
      const filePath = path.join(outputPath, fileName);
      fs.writeFileSync(filePath, content, { encoding: "utf8", flag: "wx" });
      createdFiles.push(filePath);
    }
  } catch (error) {
    for (const filePath of createdFiles) fs.unlinkSync(filePath);
    fs.rmdirSync(outputPath);
    throw error;
  }
  return outputPath;
}

function parseArguments(args) {
  const values = new Map();
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!["--seed", "--vertices", "--segments", "--cities", "--out"].includes(key) || values.has(key)) {
      throw new Error(`Argument inconnu ou dupliqué : ${key}`);
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Valeur manquante pour ${key}.`);
    values.set(key, value);
    index += 1;
  }
  for (const required of ["--seed", "--vertices", "--segments", "--out"]) {
    if (!values.has(required)) throw new Error(`Argument requis manquant : ${required}`);
  }
  const parseInteger = (key, fallback) => {
    if (!values.has(key)) return fallback;
    const value = values.get(key);
    if (!/^\d+$/.test(value)) throw new Error(`${key} doit être un entier.`);
    return Number(value);
  };
  return {
    seed: values.get("--seed"),
    vertices: parseInteger("--vertices"),
    segments: parseInteger("--segments"),
    cities: parseInteger("--cities", 3),
    outputDirectory: values.get("--out"),
  };
}

if (require.main === module) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const dataset = buildSyntheticDataset(options);
    const outputPath = writeSyntheticDataset(dataset, options.outputDirectory);
    console.log(`Jeu synthétique créé : ${outputPath}`);
    console.log(JSON.stringify(dataset.manifest.counts));
  } catch (error) {
    console.error(`Erreur : ${error.message}`);
    console.error("Usage: node src/database/generateSyntheticRoadNetwork.js --seed SEED --vertices N --segments E [--cities C] --out NOUVEAU_REPERTOIRE");
    process.exitCode = 1;
  }
}

module.exports = {
  buildSyntheticDataset,
  parseArguments,
  serializeDataset,
  writeSyntheticDataset,
};

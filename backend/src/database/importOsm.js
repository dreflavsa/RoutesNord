
require("dotenv").config();

const fs = require("fs");
const readline = require("readline");
const path = require("path");
const { driver } = require("../config/neo4j");

const BATCH_SIZE = 500;

const INTERSECTIONS_FILE = path.resolve("intersections.jsonl");
const SEGMENTS_FILE = path.resolve("road_segments.jsonl");

async function processFile(file, processBatch) {
  const reader = readline.createInterface({
    input: fs.createReadStream(file),
    crlfDelay: Infinity,
  });

  let batch = [];
  let total = 0;

  for await (const line of reader) {
    if (!line.trim()) continue;

    batch.push(JSON.parse(line));

    if (batch.length >= BATCH_SIZE) {
      await processBatch(batch);
      total += batch.length;
      batch = [];

      console.log(`${total} éléments traités...`);
    }
  }

  if (batch.length > 0) {
    await processBatch(batch);
    total += batch.length;
  }

  return total;
}

async function importIntersections(session) {
  console.log("\n=== IMPORT DES INTERSECTIONS ===");

  const total = await processFile(
    INTERSECTIONS_FILE,
    async (batch) => {
      await session.executeWrite((tx) =>
        tx.run(
          `
          UNWIND $rows AS row
          MERGE (i:Intersection {osmId: row.osmId})
          SET i.latitude = row.latitude,
              i.longitude = row.longitude,
              i.source = row.source
          `,
          { rows: batch }
        )
      );
    }
  );

  console.log(`Intersections importées : ${total}`);
}

async function importSegments(session) {
  console.log("\n=== IMPORT DES TRONÇONS ===");

  const total = await processFile(
    SEGMENTS_FILE,
    async (batch) => {
      const relationships = [];

      for (const segment of batch) {
        relationships.push({
          ...segment,
          direction: "forward",
        });

        // Uniquement les tronçons sans sens unique explicite
        // sont ajoutés dans les deux directions.
        if (segment.oneway !== "yes") {
          relationships.push({
            ...segment,
            direction: "reverse",
            fromOsmId: segment.toOsmId,
            toOsmId: segment.fromOsmId,
          });
        }
      }

      await session.executeWrite((tx) =>
        tx.run(
          `
          UNWIND $rows AS row

          MATCH (a:Intersection {osmId: row.fromOsmId})
          MATCH (b:Intersection {osmId: row.toOsmId})

          MERGE (a)-[r:ROAD_SEGMENT {
            segmentId: row.segmentId,
            direction: row.direction
          }]->(b)

          SET r.osmWayId = row.osmWayId,
              r.highway = row.highway,
              r.name = row.name,
              r.ref = row.ref,
              r.surface = row.surface,
              r.smoothness = row.smoothness,
              r.oneway = row.oneway,
              r.access = row.access,
              r.maxspeed = row.maxspeed,
              r.distanceKm = row.distanceKm,
              r.geometry = toString(row.geometry),
              r.source = row.source
          `,
          { rows: relationships }
        )
      );
    }
  );

  console.log(`Tronçons physiques importés : ${total}`);
}

async function main() {
  const session = driver.session();

  try {
    console.log("Démarrage de l'import RoutesNord...");

    await importIntersections(session);
    await importSegments(session);

    console.log("\nImport terminé avec succès.");
  } catch (error) {
    console.error("\nErreur pendant l'import :", error.message);
    process.exitCode = 1;
  } finally {
    await session.close();
    await driver.close();
  }
}

main();


require("dotenv").config();

const { driver } = require("../config/neo4j");
const cities = require("../data/cities");

async function seedCities() {
  const session = driver.session();

  try {
    console.log("Début de l'import des villes...");

    await session.run(`
      CREATE CONSTRAINT city_id_unique IF NOT EXISTS
      FOR (c:City)
      REQUIRE c.id IS UNIQUE
    `);

    const result = await session.run(
      `
      UNWIND $cities AS city
      MERGE (c:City {id: city.id})
      SET
        c.name = city.name,
        c.region = city.region,
        c.latitude = city.latitude,
        c.longitude = city.longitude,
        c.source = "RoutesNord"
      RETURN c.name AS name
      `,
      { cities }
    );

    console.log("Villes enregistrées :");

    for (const record of result.records) {
      console.log(`- ${record.get("name")}`);
    }

    console.log("Import terminé avec succès.");
  } catch (error) {
    console.error("Erreur pendant l'import :", error.message);
    process.exitCode = 1;
  } finally {
    await session.close();
    await driver.close();
  }
}

seedCities();

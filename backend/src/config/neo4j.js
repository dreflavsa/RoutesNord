          
const neo4j = require('neo4j-driver');

const URI = process.env.NEO4J_URI || 'bolt://localhost:7687';
const USER = process.env.NEO4J_USER || 'neo4j';
const PASSWORD = process.env.NEO4J_PASSWORD;

if (!PASSWORD) {
  throw new Error('NEO4J_PASSWORD est absente du fichier .env');
}

const driver = neo4j.driver(
  URI,
  neo4j.auth.basic(USER, PASSWORD)
);

async function verifyNeo4jConnection() {
  const session = driver.session();

  try {
    const result = await session.run(
      'RETURN "Neo4j connecté à RoutesNord" AS message'
    );
    return result.records[0].get('message');
  } finally {
    await session.close();
  }
}

module.exports = {
  driver,
  verifyNeo4jConnection,
};


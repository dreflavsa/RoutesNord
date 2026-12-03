
require("dotenv").config();

const express = require("express");
const cors = require("cors");

const cityRoutes = require("./routes/cityRoutes");
const roadRoutes = require("./routes/roadRoutes");
const routeRoutes = require("./routes/routeRoutes");
const cacheRoutes = require("./routes/cacheRoutes");
const analysisRoutes = require("./routes/analysisRoutes");

const {
  driver,
  verifyNeo4jConnection,
} = require("./config/neo4j");

const {
  redisClient,
  connectRedis,
} = require("./config/redis");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Routes existantes
app.use("/api/cities", cityRoutes);
app.use("/api/roads", roadRoutes);
app.use("/api/routes", routeRoutes);
app.use("/api/cache", cacheRoutes);
app.use("/api/analytics", analysisRoutes);

// Accueil de l'API
app.get("/api", (req, res) => {
  res.json({
    name: "RoutesNord API",
    version: "1.0.0",
    description: "API de gestion et de calcul des itinéraires du Grand Nord",
    status: "running",
  });
});

// État du serveur et des bases de données
app.get("/api/health", (req, res) => {
  const healthy = neo4jConnected && redisConnected;

  res.status(healthy ? 200 : 503).json({
    application: "RoutesNord",
    status: healthy ? "OK" : "DEGRADED",
    services: {
      neo4j: neo4jConnected ? "connected" : "disconnected",
      redis: redisConnected ? "connected" : "disconnected",
    },
    timestamp: new Date().toISOString(),
  });
});

let neo4jConnected = false;
let redisConnected = false;
let server;

async function startServer() {
  try {
    console.log("Connexion à Neo4j...");
    const neo4jMessage = await verifyNeo4jConnection();
    neo4jConnected = true;
    console.log(neo4jMessage);

    console.log("Connexion à Redis...");
    await connectRedis();
    const redisResponse = await redisClient.ping();

    if (redisResponse !== "PONG") {
      throw new Error("Redis n'a pas répondu correctement.");
    }

    redisConnected = true;
    console.log("Redis connecté :", redisResponse);

    server = app.listen(PORT, "0.0.0.0", () => {
      console.log("----------------------------------");
      console.log("       ROUTESNORD API");
      console.log("----------------------------------");
      console.log(`Serveur actif sur le port ${PORT}`);
      console.log(`Adresse locale : http://localhost:${PORT}`);
      console.log("Neo4j : connecté");
      console.log("Redis : connecté");
      console.log("----------------------------------");
    });
  } catch (error) {
    console.error("Échec du démarrage de RoutesNord :", error.message);

    if (redisClient.isOpen) {
      await redisClient.quit().catch(() => {});
    }

    await driver.close().catch(() => {});
    process.exitCode = 1;
  }
}

// Arrêt propre du serveur et des connexions
async function stopServer(signal) {
  console.log(`\nArrêt demandé (${signal})...`);

  if (server) {
    server.close();
  }

  try {
    if (redisClient.isOpen) {
      await redisClient.quit();
    }

    await driver.close();

    console.log("Connexions Redis et Neo4j fermées.");
    process.exit(0);
  } catch (error) {
    console.error("Erreur pendant l'arrêt :", error.message);
    process.exit(1);
  }
}

process.on("SIGINT", () => stopServer("SIGINT"));
process.on("SIGTERM", () => stopServer("SIGTERM"));

startServer();

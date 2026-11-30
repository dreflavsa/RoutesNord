const { driver } = require("../config/neo4j");

let graphCache = null;
let graphLoading = null;

// File de priorité minimale pour Dijkstra
class MinHeap {
  constructor() {
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
  }

  pop() {
    if (this.items.length === 0) return null;

    const min = this.items[0];
    const last = this.items.pop();

    if (this.items.length > 0) {
      this.items[0] = last;
      this.bubbleDown(0);
    }

    return min;
  }

  bubbleUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);

      if (this.items[parent].distance <= this.items[index].distance) {
        break;
      }

      [this.items[parent], this.items[index]] = [
        this.items[index],
        this.items[parent],
      ];

      index = parent;
    }
  }

  bubbleDown(index) {
    const length = this.items.length;

    while (true) {
      let smallest = index;
      const left = index * 2 + 1;
      const right = index * 2 + 2;

      if (
        left < length &&
        this.items[left].distance < this.items[smallest].distance
      ) {
        smallest = left;
      }

      if (
        right < length &&
        this.items[right].distance < this.items[smallest].distance
      ) {
        smallest = right;
      }

      if (smallest === index) break;

      [this.items[index], this.items[smallest]] = [
        this.items[smallest],
        this.items[index],
      ];

      index = smallest;
    }
  }

  get size() {
    return this.items.length;
  }
}

// Chargement du graphe depuis Neo4j
async function loadGraph() {
  if (graphCache) return graphCache;
  if (graphLoading) return graphLoading;

  graphLoading = (async () => {
    const session = driver.session();

    try {
      console.log("Chargement du réseau routier depuis Neo4j...");

      const result = await session.run(`
                MATCH (a:Intersection)-[r:ROAD_SEGMENT]->(b:Intersection)
                RETURN
                    a.osmId AS from,
                    b.osmId AS to,
                    r.segmentId AS segmentId,
                   r.distanceKm AS distanceKm,
                    r.highway AS highway,
                    r.name AS name,
                    r.ref AS ref,
                    r.access AS access,
                    r.surface AS surface
            `);

      const adjacency = new Map();

      for (const record of result.records) {
        const from = record.get("from");
        const to = record.get("to");
        const distanceKm = record.get("distanceKm");

        if (
          typeof distanceKm !== "number" ||
          !Number.isFinite(distanceKm) ||
          distanceKm < 0
        ) {
          continue;
        }

        if (!adjacency.has(from)) {
          adjacency.set(from, []);
        }

        adjacency.get(from).push({
          to,
          distanceKm,
          segmentId: record.get("segmentId"),
          highway: record.get("highway"),
          name: record.get("name"),
          ref: record.get("ref"),
          access: record.get("access"),
          surface: record.get("surface"),
        });
      }

      graphCache = adjacency;

      console.log(
        `Réseau chargé : ${adjacency.size} intersections accessibles.`,
      );

      return graphCache;
    } finally {
      await session.close();
    }
  })();

  try {
    return await graphLoading;
  } catch (error) {
    graphLoading = null;
    throw error;
  }
}

// Récupérer le point d'accès d'une ville
async function getCityAccessPoint(cityName) {
  const session = driver.session();

  try {
    const result = await session.run(
      `
            MATCH (c:City)-[:HAS_ACCESS_POINT]->(i:Intersection)
            WHERE toLower(c.name) = toLower($cityName)
            RETURN c.name AS city, i.osmId AS osmId
            `,
      { cityName },
    );

    if (result.records.length === 0) {
      throw new Error(`Ville inconnue ou sans point d'accès : ${cityName}`);
    }

    return {
      city: result.records[0].get("city"),
      osmId: result.records[0].get("osmId"),
    };
  } finally {
    await session.close();
  }
}
// Récupérer les coordonnées géographiques des intersections
async function getIntersectionCoordinates(osmIds) {
  const session = driver.session();

  try {
    const result = await session.run(
      `
      MATCH (i:Intersection)
      WHERE i.osmId IN $osmIds
      RETURN
        i.osmId AS osmId,
        i.latitude AS latitude,
        i.longitude AS longitude
      `,
      { osmIds },
    );

    const coordinates = new Map();

    for (const record of result.records) {
      coordinates.set(record.get("osmId"), {
        latitude: record.get("latitude"),
        longitude: record.get("longitude"),
      });
    }

    return osmIds.map((osmId) => ({
      osmId,
      ...coordinates.get(osmId),
    }));
  } finally {
    await session.close();
  }
}

// Coefficient de préférence selon le type de route
function getRoadWeight(highway) {
  const weights = {
    motorway: 1.0,
    motorway_link: 1.0,
    trunk: 1.0,
    trunk_link: 1.0,
    primary: 1.05,
    primary_link: 1.05,
    secondary: 1.12,
    secondary_link: 1.12,
    tertiary: 1.25,
    tertiary_link: 1.25,
    unclassified: 1.35,
    road: 1.5,
    residential: 1.45,
    living_street: 1.6,
    service: 1.8,
    track: 3.5,
  };

  return weights[highway] ?? 1.5;
}

// Algorithme de Dijkstra avec préférence pour les grands axes
function dijkstra(graph, start, destination) {
  const costs = new Map();
  const actualDistances = new Map();
  const previous = new Map();
  const heap = new MinHeap();

  costs.set(start, 0);
  actualDistances.set(start, 0);

  heap.push({ node: start, distance: 0 });

  while (heap.size > 0) {
    const current = heap.pop();

    if (current.distance !== costs.get(current.node)) {
      continue;
    }

    if (current.node === destination) {
      break;
    }

    const neighbors = graph.get(current.node) || [];

    for (const edge of neighbors) {
      // Ignorer les routes explicitement privées ou interdites
      if (["no", "private"].includes(String(edge.access ?? "").toLowerCase())) {
        continue;
      }
      const roadWeight = getRoadWeight(edge.highway);

      const surfaceWeights = {
        asphalt: 1.0,
        paved: 1.0,
        concrete: 1.0,
        compacted: 1.1,
        gravel: 1.15,
        ground: 1.25,
        dirt: 1.3,
        unpaved: 1.3,
        sand: 1.5,
        mud: 1.6,
      };

      const surfaceWeight =
        surfaceWeights[String(edge.surface ?? "").toLowerCase()] ?? 1.0;
      // Coût utilisé uniquement pour choisir le meilleur itinéraire
      const newCost =
        current.distance + edge.distanceKm * roadWeight * surfaceWeight;
      const oldCost = costs.get(edge.to) ?? Infinity;

      if (newCost < oldCost) {
        costs.set(edge.to, newCost);

        // Distance physique réelle, sans pénalité
        actualDistances.set(
          edge.to,
          actualDistances.get(current.node) + edge.distanceKm,
        );

        previous.set(edge.to, {
          from: current.node,
          edge,
        });

        heap.push({
          node: edge.to,
          distance: newCost,
        });
      }
    }
  }

  if (!costs.has(destination)) {
    return null;
  }

  const path = [];
  let currentNode = destination;

  while (currentNode !== start) {
    const step = previous.get(currentNode);

    if (!step) return null;

    path.push(step.edge);
    currentNode = step.from;
  }

  path.reverse();

  return {
    distanceKm: actualDistances.get(destination),
    segmentCount: path.length,
    segments: path,
    intersections: [start, ...path.map((segment) => segment.to)],
  };
}

// Fonction principale appelée par l'API
async function calculateRoute(fromName, toName) {
  const [start, destination] = await Promise.all([
    getCityAccessPoint(fromName),
    getCityAccessPoint(toName),
  ]);

  if (start.osmId === destination.osmId) {
    return {
      from: start.city,
      to: destination.city,
      distanceKm: 0,
      segmentCount: 0,
      segments: [],
      intersections: [start.osmId],
    };
  }

  const graph = await loadGraph();

  const result = dijkstra(graph, start.osmId, destination.osmId);

  if (!result) {
    return null;
  }

  const coordinates = await getIntersectionCoordinates(result.intersections);

  return {
    from: start.city,
    to: destination.city,
    distanceKm: Number(result.distanceKm.toFixed(3)),
    segmentCount: result.segmentCount,
    segments: result.segments,
    intersections: result.intersections,
    coordinates,
  };
}

module.exports = {
  calculateRoute,
};

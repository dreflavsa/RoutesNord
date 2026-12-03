const {
  calculateRoute,
  calculateAlternativeRoutes,
  getAccessibleCities,
} = require("../services/routeService");
const { redisClient } = require("../config/redis");
const { getRouteCacheKey, normalizeCityName } = require("../services/cacheService");
const { MODES } = require("../services/routeEngine");

const CACHE_TTL = 86400;

function parseRouteQuery(req) {
  const { from, to, mode = "preferred" } = req.query;
  if (typeof from !== "string" || typeof to !== "string" || !from.trim() || !to.trim()) {
    return { error: "Les paramètres from et to sont obligatoires.", status: 400 };
  }
  if (typeof mode !== "string" || !MODES.has(mode)) {
    return { error: `Le paramètre mode doit être : ${[...MODES].join(", ")}.`, status: 400 };
  }
  return { from: from.trim(), to: to.trim(), mode };
}

async function getRoute(req, res) {
  const params = parseRouteQuery(req);
  if (params.error) return res.status(params.status).json({ success: false, message: params.error });
  const { from, to, mode } = params;
  const cacheKey = getRouteCacheKey(from, to, mode);

  if (redisClient.isReady) {
    try {
      const cachedRoute = await redisClient.get(cacheKey);
      if (cachedRoute) {
        res.set("X-Cache", "HIT");
        return res.status(200).json({ success: true, route: JSON.parse(cachedRoute) });
      }
    } catch (error) {
      console.error("Lecture Redis impossible :", error.message);
    }
  }
  try {
    const route = await calculateRoute(from, to, mode);
    if (!route) {
      return res.status(404).json({
        success: false,
        message: `Aucun itinéraire trouvé entre ${from} et ${to}.`,
      });
    }
    let cacheStatus = "BYPASS";
    if (redisClient.isReady) {
      try {
        await redisClient.set(cacheKey, JSON.stringify(route), { EX: CACHE_TTL });
        cacheStatus = "MISS";
      } catch (error) {
        console.error("Écriture Redis impossible :", error.message);
      }
    }
    res.set("X-Cache", cacheStatus);
    return res.status(200).json({ success: true, route });
  } catch (error) {
    console.error("Erreur de calcul d'itinéraire :", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function getRouteAlternatives(req, res) {
  const params = parseRouteQuery(req);
  if (params.error) return res.status(params.status).json({ success: false, message: params.error });
  try {
    const routes = await calculateAlternativeRoutes(params.from, params.to, {
      mode: params.mode === "preferred" ? "fastest" : params.mode,
      limit: 3,
    });
    if (routes.length === 0) {
      return res.status(404).json({ success: false, message: `Aucun itinéraire trouvé entre ${params.from} et ${params.to}.` });
    }
    return res.status(200).json({ success: true, count: routes.length, routes });
  } catch (error) {
    console.error("Erreur de calcul des itinéraires alternatifs :", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function getAccessibleCitiesHandler(req, res) {
  const { from, maxDurationMinutes = "180" } = req.query;
  if (typeof from !== "string" || !from.trim()) {
    return res.status(400).json({ success: false, message: "Le paramètre from est obligatoire." });
  }
  const duration = Number(maxDurationMinutes);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 180) {
    return res.status(400).json({ success: false, message: "maxDurationMinutes doit être supérieur à zéro et inférieur ou égal à 180." });
  }
  try {
    const cities = await getAccessibleCities(from.trim(), duration);
    return res.status(200).json({ success: true, from: normalizeCityName(from), maxDurationMinutes: duration, count: cities.length, cities });
  } catch (error) {
    console.error("Erreur de recherche des villes accessibles :", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

module.exports = { getRoute, getRouteAlternatives, getAccessibleCitiesHandler };

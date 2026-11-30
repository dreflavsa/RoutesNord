const { calculateRoute } = require("../services/routeService");
const { redisClient } = require("../config/redis");

const CACHE_TTL = 86400; // 24 heures

async function getRoute(req, res) {
    try {
        const { from, to } = req.query;

        if (!from || !to) {
            return res.status(400).json({
                success: false,
                message: "Les paramètres from et to sont obligatoires.",
                example: "/api/routes?from=Ngaoundéré&to=Garoua",
            });
        }

        const departure = from.trim();
        const destination = to.trim();

        // Normaliser les noms pour éviter les doublons dans le cache.
        // L'ordre est conservé : A vers B est différent de B vers A.
        const normalizedFrom = departure.toLowerCase().replace(/\s+/g, " ");
        const normalizedTo = destination.toLowerCase().replace(/\s+/g, " ");

        const cacheKey = `routesnord:v1:route:${Buffer
            .from(`${normalizedFrom}|${normalizedTo}`)
            .toString("base64url")}`;

        // 1. Chercher d'abord l'itinéraire dans Redis.
        if (redisClient.isReady) {
            try {
                const cachedRoute = await redisClient.get(cacheKey);

                if (cachedRoute) {
                    console.log(`Cache Redis HIT : ${departure} -> ${destination}`);

                    res.set("X-Cache", "HIT");

                    return res.status(200).json({
                        success: true,
                        route: JSON.parse(cachedRoute),
                    });
                }
            } catch (cacheError) {
                console.error("Lecture Redis impossible :", cacheError.message);
            }
        }

        // 2. Si le cache ne contient rien, calculer l'itinéraire.
        console.log(`Calcul de l'itinéraire : ${departure} -> ${destination}`);

        const route = await calculateRoute(departure, destination);

        if (!route) {
            return res.status(404).json({
                success: false,
                message: `Aucun itinéraire trouvé entre ${departure} et ${destination}.`,
            });
        }

        // 3. Enregistrer le résultat dans Redis pour 24 heures.
        let cacheStatus = "BYPASS";

        if (redisClient.isReady) {
            try {
                await redisClient.set(
                    cacheKey,
                    JSON.stringify(route),
                    { EX: CACHE_TTL }
                );

                cacheStatus = "MISS";
                console.log(`Cache Redis enregistré : ${departure} -> ${destination}`);
            } catch (cacheError) {
                console.error("Écriture Redis impossible :", cacheError.message);
            }
        }

        res.set("X-Cache", cacheStatus);

        return res.status(200).json({
            success: true,
            route,
        });

    } catch (error) {
        console.error("Erreur de calcul d'itinéraire :", error.message);

        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
}

module.exports = { getRoute };

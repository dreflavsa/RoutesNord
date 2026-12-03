const {
    CACHE_MODES,
    getCacheStats,
    deleteRouteCache,
    clearRouteCache,
} = require("../services/cacheService");

async function getStats(req, res) {
    try {
        const stats = await getCacheStats();
        return res.status(200).json({ success: true, cache: stats });
    } catch (error) {
        return res.status(503).json({ success: false, message: error.message });
    }
}

async function deleteRoute(req, res) {
    try {
        const { from, to } = req.query;

        if (!from || !to) {
            return res.status(400).json({
                success: false,
                message: "Les paramètres from et to sont obligatoires.",
            });
        }

        const { mode } = req.query;
        if (mode !== undefined && typeof mode !== "string") {
            return res.status(400).json({ success: false, message: "Le paramètre mode doit être une valeur unique." });
        }
        if (mode !== undefined && !CACHE_MODES.includes(mode)) {
            return res.status(400).json({ success: false, message: `mode doit être : ${CACHE_MODES.join(", ")}.` });
        }
        const result = await deleteRouteCache(from, to, mode);

        return res.status(200).json({
            success: true,
            message: result.deleted
                ? `${result.deletedCount} itinéraire(s) supprimé(s) du cache.`
                : "Aucun itinéraire correspondant dans le cache.",
            deleted: result.deleted,
            deletedCount: result.deletedCount,
        });
    } catch (error) {
        return res.status(503).json({
            success: false,
            message: error.message,
        });
    }
}

async function clearCache(req, res) {
    try {
        const result = await clearRouteCache();

        return res.status(200).json({
            success: true,
            message: "Cache RoutesNord vidé.",
            deletedCount: result.deletedCount,
        });
    } catch (error) {
        return res.status(503).json({
            success: false,
            message: error.message,
        });
    }
}

module.exports = { getStats, deleteRoute, clearCache };

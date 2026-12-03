const { redisClient } = require("../config/redis");

const CACHE_PREFIX = "routesnord:v2:route:";
const CACHE_MODES = ["preferred", "shortest", "fastest"];

function normalizeCityName(value) {
    return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function getRouteCacheKey(from, to, mode = "preferred") {
    const normalizedFrom = from.trim().toLowerCase().replace(/\s+/g, " ");
    const normalizedTo = to.trim().toLowerCase().replace(/\s+/g, " ");

    return `${CACHE_PREFIX}${Buffer
        .from(JSON.stringify([mode, normalizedFrom, normalizedTo]))
        .toString("base64url")}`;
}

async function getCacheStats() {
    if (!redisClient.isReady) {
        throw new Error("Redis n'est pas disponible.");
    }

    let count = 0;

    for await (const key of redisClient.scanIterator({
        MATCH: `${CACHE_PREFIX}*`,
        COUNT: 100,
    })) {
        count++;
    }

    return {
        totalRoutes: count,
        prefix: CACHE_PREFIX,
    };
}

async function deleteRouteCache(from, to, mode) {
    if (!redisClient.isReady) {
        throw new Error("Redis n'est pas disponible.");
    }

    if (mode && !CACHE_MODES.includes(mode)) {
        throw new Error(`Mode de cache invalide : ${mode}.`);
    }
    const keys = (mode ? [mode] : CACHE_MODES).map((cacheMode) => getRouteCacheKey(from, to, cacheMode));
    const deletedCount = await redisClient.del(keys);

    return {
        deleted: deletedCount > 0,
        deletedCount,
        keys,
    };
}

async function clearRouteCache() {
    if (!redisClient.isReady) {
        throw new Error("Redis n'est pas disponible.");
    }

    let deletedCount = 0;

    for await (const key of redisClient.scanIterator({
        MATCH: `${CACHE_PREFIX}*`,
        COUNT: 100,
    })) {
        deletedCount += await redisClient.del(key);
    }

    return {
        deletedCount,
    };
}

async function invalidateSegmentRouteCache(segmentId, client = redisClient) {
    if (!client.isReady) {
        throw new Error("Redis n'est pas disponible.");
    }
    let deletedCount = 0;
    for await (const key of client.scanIterator({
        MATCH: `${CACHE_PREFIX}*`,
        COUNT: 100,
    })) {
        const value = await client.get(key);
        if (!value) continue;
        const route = JSON.parse(value);
        const usesSegment = Array.isArray(route.segments) && route.segments.some(
            (segment) => String(segment.segmentId ?? "") === segmentId,
        );
        if (usesSegment) deletedCount += await client.del(key);
    }
    return { deletedCount };
}

module.exports = {
    CACHE_PREFIX,
    CACHE_MODES,
    normalizeCityName,
    getRouteCacheKey,
    getCacheStats,
    deleteRouteCache,
    clearRouteCache,
    invalidateSegmentRouteCache,
};

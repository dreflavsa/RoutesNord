const { redisClient } = require("../config/redis");

const CACHE_PREFIX = "routesnord:v1:route:";

function getRouteCacheKey(from, to) {
    const normalizedFrom = from.trim().toLowerCase().replace(/\s+/g, " ");
    const normalizedTo = to.trim().toLowerCase().replace(/\s+/g, " ");

    return `${CACHE_PREFIX}${Buffer
        .from(`${normalizedFrom}|${normalizedTo}`)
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

async function deleteRouteCache(from, to) {
    if (!redisClient.isReady) {
        throw new Error("Redis n'est pas disponible.");
    }

    const key = getRouteCacheKey(from, to);
    const deleted = await redisClient.del(key);

    return {
        deleted: deleted === 1,
        key,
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

module.exports = {
    getRouteCacheKey,
    getCacheStats,
    deleteRouteCache,
    clearRouteCache,
};

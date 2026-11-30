const crypto = require("crypto");

function requireCacheAdmin(req, res, next) {
    const expectedToken = process.env.CACHE_ADMIN_TOKEN;
    const authorization = req.headers.authorization || "";
    const suppliedToken = authorization.startsWith("Bearer ")
        ? authorization.slice(7).trim()
        : "";

    if (!expectedToken) {
        return res.status(503).json({
            success: false,
            message: "La protection administrative du cache n'est pas configurée.",
        });
    }

    const expected = Buffer.from(expectedToken);
    const supplied = Buffer.from(suppliedToken);

    if (
        expected.length !== supplied.length ||
        !crypto.timingSafeEqual(expected, supplied)
    ) {
        return res.status(401).json({
            success: false,
            message: "Accès refusé : clé d'administration invalide.",
        });
    }

    next();
}

module.exports = { requireCacheAdmin };

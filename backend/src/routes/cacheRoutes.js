const express = require("express");
const router = express.Router();

const { requireCacheAdmin } = require("../middleware/cacheAdmin");

const {
    getStats,
    deleteRoute,
    clearCache,
} = require("../controllers/cacheController");

// Toutes les opérations nécessitent une authentification.
router.use(requireCacheAdmin);

router.get("/", getStats);
router.delete("/route", deleteRoute);
router.delete("/", clearCache);

module.exports = router;


const express = require("express");
const router = express.Router();

const {
  getRoute,
  getRouteAlternatives,
  getAccessibleCitiesHandler,
} = require("../controllers/routeController");

router.get("/alternatives", getRouteAlternatives);
router.get("/accessible", getAccessibleCitiesHandler);
router.get("/", getRoute);

module.exports = router;

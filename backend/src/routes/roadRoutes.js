const express = require("express");
const router = express.Router();

const { getRoads } = require("../controllers/roadController");

router.get("/", getRoads);

module.exports = router;

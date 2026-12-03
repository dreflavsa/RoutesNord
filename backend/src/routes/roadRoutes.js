const express = require("express");
const router = express.Router();

const {
  getRoads,
  listClosedSegments,
  listCriticalSegments,
  getSegmentStateHandler,
  updateSegmentStateHandler,
  updateSegmentClosure,
} = require("../controllers/roadController");
const { requireCacheAdmin } = require("../middleware/cacheAdmin");

router.get("/closed", listClosedSegments);
router.get("/critical", listCriticalSegments);
router.get("/:segmentId/state", getSegmentStateHandler);
router.patch("/:segmentId/state", requireCacheAdmin, updateSegmentStateHandler);
router.patch("/:segmentId/closure", requireCacheAdmin, updateSegmentClosure);
router.get("/", getRoads);

module.exports = router;

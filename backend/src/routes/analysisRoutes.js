const express = require("express");
const router = express.Router();
const {
  createBetweennessJob,
  readAnalysisJob,
  readAnalysisResults,
  cancelAnalysisJob,
  readCriticalSegments,
  readVulnerableCities,
  readClosureImpact,
} = require("../controllers/analysisController");

router.post("/betweenness/jobs", createBetweennessJob);
router.get("/jobs/:jobId/results", readAnalysisResults);
router.get("/jobs/:jobId", readAnalysisJob);
router.delete("/jobs/:jobId", cancelAnalysisJob);
router.get("/critical-segments", readCriticalSegments);
router.get("/vulnerable-cities", readVulnerableCities);
router.get("/closure-impact/:segmentId", readClosureImpact);

module.exports = router;

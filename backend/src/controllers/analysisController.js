const {
  startBetweennessJob,
  getJob,
  getJobResults,
  requestJobCancellation,
  getCriticalAnalysis,
  getClosureImpact,
} = require("../services/analysisService");

function analysisError(res, error) {
  const status = error.code === "ANALYSIS_BUSY" ? 409
    : error.code === "SEGMENT_NOT_FOUND" ? 404
      : error.message.includes("limit") || error.message.includes("offset") ||
        error.message.includes("mode") || error.message.includes("entity") ? 400 : 500;
  return res.status(status).json({ success: false, message: error.message });
}

async function createBetweennessJob(req, res) {
  try {
    const mode = req.body?.mode ?? req.query.mode ?? "preferred";
    const job = await startBetweennessJob({ mode });
    return res.status(202).json({ success: true, job });
  } catch (error) {
    return analysisError(res, error);
  }
}

function readAnalysisJob(req, res) {
  const job = getJob(req.params.jobId);
  if (!job) return res.status(404).json({ success: false, message: "Analyse inconnue." });
  return res.status(200).json({ success: true, job });
}

function readAnalysisResults(req, res) {
  try {
    const results = getJobResults(req.params.jobId, req.query.entity ?? "roads", req.query);
    if (!results) return res.status(404).json({ success: false, message: "Analyse inconnue." });
    return res.status(200).json({ success: true, ...results });
  } catch (error) {
    return analysisError(res, error);
  }
}

function cancelAnalysisJob(req, res) {
  const job = requestJobCancellation(req.params.jobId);
  if (!job) return res.status(404).json({ success: false, message: "Analyse inconnue." });
  return res.status(202).json({ success: true, job });
}

async function readCriticalSegments(req, res) {
  try {
    const analysis = await getCriticalAnalysis({
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.status(200).json({
      success: true,
      durationMs: analysis.durationMs,
      nodeCount: analysis.nodeCount,
      directedRelationshipCount: analysis.directedRelationshipCount,
      segmentCount: analysis.segmentCount,
      ...analysis.criticalSegments,
      segments: analysis.criticalSegments.results,
    });
  } catch (error) {
    return analysisError(res, error);
  }
}

async function readVulnerableCities(req, res) {
  try {
    const analysis = await getCriticalAnalysis({
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.status(200).json({
      success: true,
      ...analysis.vulnerableCities,
      cities: analysis.vulnerableCities.results,
    });
  } catch (error) {
    return analysisError(res, error);
  }
}

async function readClosureImpact(req, res) {
  try {
    const impact = await getClosureImpact(req.params.segmentId);
    return res.status(200).json({ success: true, ...impact });
  } catch (error) {
    return analysisError(res, error);
  }
}

module.exports = {
  createBetweennessJob,
  readAnalysisJob,
  readAnalysisResults,
  cancelAnalysisJob,
  readCriticalSegments,
  readVulnerableCities,
  readClosureImpact,
  analysisError,
};

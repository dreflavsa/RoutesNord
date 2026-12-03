const roads = require("../data/roads");
const cities = require("../data/cities");
const {
  getClosedSegments,
  getSegmentState,
  updateSegmentState,
  setSegmentClosed,
} = require("../services/roadService");
const { getCriticalAnalysis } = require("../services/analysisService");

const getRoads = (req, res) => {
  const roadsWithCities = roads.map((road) => {
    const fromCity = cities.find((city) => city.id === road.fromCityId);
    const toCity = cities.find((city) => city.id === road.toCityId);
    return {
      ...road,
      fromCity: fromCity ? fromCity.name : null,
      toCity: toCity ? toCity.name : null,
    };
  });
  return res.status(200).json({ success: true, count: roadsWithCities.length, roads: roadsWithCities });
};

async function listClosedSegments(req, res) {
  try {
    const segments = await getClosedSegments();
    return res.status(200).json({ success: true, count: segments.length, segments });
  } catch (error) {
    console.error("Erreur de lecture des segments fermés :", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function listCriticalSegments(req, res) {
  try {
    const analysis = await getCriticalAnalysis({
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.status(200).json({
      success: true,
      durationMs: analysis.durationMs,
      count: analysis.criticalSegments.count,
      limit: analysis.criticalSegments.limit,
      offset: analysis.criticalSegments.offset,
      hasMore: analysis.criticalSegments.hasMore,
      segments: analysis.criticalSegments.results,
    });
  } catch (error) {
    console.error("Erreur de calcul des segments critiques :", error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function updateSegmentClosure(req, res) {
  try {
    const result = await setSegmentClosed(req.params.segmentId, req.body || {});
    return res.status(200).json({
      success: true,
      message: result.closed ? "Segment fermé et cache des itinéraires invalidé." : "Segment rouvert et cache des itinéraires invalidé.",
      ...result,
    });
  } catch (error) {
    return segmentUpdateError(res, error);
  }
}

async function updateSegmentStateHandler(req, res) {
  try {
    const result = await updateSegmentState(req.params.segmentId, req.body || {});
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return segmentUpdateError(res, error);
  }
}

async function getSegmentStateHandler(req, res) {
  try {
    const state = await getSegmentState(req.params.segmentId);
    return res.status(200).json({ success: true, segment: state });
  } catch (error) {
    const status = error.code === "SEGMENT_NOT_FOUND" ? 404
      : error.code === "INVALID_SEGMENT_UPDATE" ? 400
        : error.code === "INCONSISTENT_SEGMENT_STATE" ? 409 : 500;
    return res.status(status).json({ success: false, message: error.message });
  }
}

function segmentUpdateError(res, error) {
    const status = getSegmentUpdateStatus(error);
    console.error("Erreur de modification du segment :", error.message);
    return res.status(status).json({
      success: false,
      message: error.message,
      ...(error.conflict ? {
        conflict: {
          reason: error.conflict.reason,
          currentVersion: error.conflict.currentVersion,
          updatedAt: error.conflict.updatedAt,
          updatedBy: error.conflict.updatedBy,
        },
      } : {}),
      ...(error.committed ? { committed: true, update: error.update } : {}),
    });
}

function getSegmentUpdateStatus(error) {
    return error.code === "INVALID_SEGMENT_UPDATE" ? 400
      : error.code === "SEGMENT_NOT_FOUND" ? 404
        : error.code === "VERSION_CONFLICT" || error.code === "INCONSISTENT_SEGMENT_STATE" ? 409
          : error.code === "REDIS_UNAVAILABLE" || error.code === "CACHE_INVALIDATION_FAILED" ? 503 : 500;
}

module.exports = {
  getRoads,
  listClosedSegments,
  listCriticalSegments,
  getSegmentStateHandler,
  updateSegmentStateHandler,
  updateSegmentClosure,
  getSegmentUpdateStatus,
};

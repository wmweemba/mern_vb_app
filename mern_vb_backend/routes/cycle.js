const express = require('express');
const router = express.Router();
const cycleController = require('../controllers/cycleController');
const { verifyToken } = require('../middleware/auth');
const { resolveGroup } = require('../middleware/resolveGroup');
const { checkTrial } = require('../middleware/checkTrial');

// What a new cycle from a chosen date would look like - same roles as below
router.get('/begin-new-cycle/preview', verifyToken, resolveGroup, checkTrial, cycleController.previewNewCycle);

// Begin new cycle - admin, treasurer, loan_officer only
router.post('/begin-new-cycle', verifyToken, resolveGroup, checkTrial, cycleController.beginNewCycle);

// Get historical reports
router.get('/historical-reports', verifyToken, resolveGroup, checkTrial, cycleController.getHistoricalReports);

// Get available cycles
router.get('/available-cycles', verifyToken, resolveGroup, checkTrial, cycleController.getAvailableCycles);

// Get the currently open cycle (dates + settings snapshot)
router.get('/current', verifyToken, resolveGroup, checkTrial, cycleController.getCurrentCycle);

module.exports = router;

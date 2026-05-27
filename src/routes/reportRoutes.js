const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const {
  getDashboardReport, getOrderReport, getInventoryReport, getProductionReport,
} = require('../controllers/reportController');

// All report routes are protected — Admin can access all
router.get('/dashboard', verifyToken, getDashboardReport);
router.get('/orders', verifyToken, allowRoles('Admin', 'Sales'), getOrderReport);
router.get('/inventory', verifyToken, allowRoles('Admin', 'Store Manager'), getInventoryReport);
router.get('/production', verifyToken, allowRoles('Admin', 'Production Manager'), getProductionReport);

module.exports = router;

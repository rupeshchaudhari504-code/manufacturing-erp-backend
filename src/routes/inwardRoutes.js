const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const { createInward, getInward } = require('../controllers/productionController');

// Inward routes
router.get('/', verifyToken, getInward);
router.post('/', verifyToken, allowRoles('Admin', 'Purchase Manager', 'Store Manager'), createInward);

module.exports = router;

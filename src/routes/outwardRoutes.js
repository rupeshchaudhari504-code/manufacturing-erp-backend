const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const { createOutward, getOutward, updateOutward } = require('../controllers/productionController');

// Outward routes
router.get('/', verifyToken, getOutward);
router.post('/', verifyToken, allowRoles('Admin', 'Sales', 'Store Manager'), createOutward);
router.put('/:id', verifyToken, allowRoles('Admin', 'Sales', 'Store Manager'), updateOutward);

module.exports = router;

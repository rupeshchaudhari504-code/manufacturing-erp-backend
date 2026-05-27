const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const {
  getProductions, createProduction, updateProduction,
  createInward, getInward,
  createOutward, getOutward, updateOutward,
} = require('../controllers/productionController');

// Production routes
router.get('/', verifyToken, getProductions);
router.post('/', verifyToken, allowRoles('Admin', 'Production Manager'), createProduction);
router.put('/:id', verifyToken, allowRoles('Admin', 'Production Manager'), updateProduction);

module.exports = router;

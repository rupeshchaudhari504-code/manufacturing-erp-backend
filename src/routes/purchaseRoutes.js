const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const {
  getPurchaseOrders, getPurchaseOrderById, createPurchaseOrder, updatePurchaseOrder,
  getVendors, createVendor, updateVendor, deleteVendor,
} = require('../controllers/purchaseController');

// Vendor routes
router.get('/vendors', verifyToken, getVendors);
router.post('/vendors', verifyToken, allowRoles('Admin', 'Purchase Manager'), createVendor);
router.put('/vendors/:id', verifyToken, allowRoles('Admin', 'Purchase Manager'), updateVendor);
router.delete('/vendors/:id', verifyToken, allowRoles('Admin'), deleteVendor);

// Purchase order routes
router.get('/', verifyToken, getPurchaseOrders);
router.get('/:id', verifyToken, getPurchaseOrderById);
router.post('/', verifyToken, allowRoles('Admin', 'Purchase Manager'), createPurchaseOrder);
router.put('/:id', verifyToken, allowRoles('Admin', 'Purchase Manager'), updatePurchaseOrder);

module.exports = router;

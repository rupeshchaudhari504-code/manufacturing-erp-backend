const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const {
  getInventory, getLowStock,
  getProducts, createProduct, updateProduct, deleteProduct,
  getBOM, createBOM, deleteBOM,
} = require('../controllers/inventoryController');

// Product routes
router.get('/products', verifyToken, getProducts);
router.post('/products', verifyToken, allowRoles('Admin', 'Store Manager'), createProduct);
router.put('/products/:id', verifyToken, allowRoles('Admin', 'Store Manager'), updateProduct);
router.delete('/products/:id', verifyToken, allowRoles('Admin'), deleteProduct);

// BOM routes
router.get('/bom', verifyToken, getBOM);
router.post('/bom', verifyToken, allowRoles('Admin', 'Production Manager'), createBOM);
router.delete('/bom/:id', verifyToken, allowRoles('Admin', 'Production Manager'), deleteBOM);

// Inventory routes
router.get('/', verifyToken, getInventory);
router.get('/lowstock', verifyToken, getLowStock);

module.exports = router;

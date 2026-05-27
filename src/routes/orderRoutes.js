const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const {
  getOrders, getOrderById, createOrder, updateOrder, deleteOrder,
  getCustomers, createCustomer, updateCustomer, deleteCustomer,
} = require('../controllers/orderController');

// Customer routes
router.get('/customers', verifyToken, getCustomers);
router.post('/customers', verifyToken, allowRoles('Admin', 'Sales'), createCustomer);
router.put('/customers/:id', verifyToken, allowRoles('Admin', 'Sales'), updateCustomer);
router.delete('/customers/:id', verifyToken, allowRoles('Admin'), deleteCustomer);

// Order routes
router.get('/', verifyToken, getOrders);
router.get('/:id', verifyToken, getOrderById);
router.post('/', verifyToken, allowRoles('Admin', 'Sales'), createOrder);
router.put('/:id', verifyToken, allowRoles('Admin', 'Sales'), updateOrder);
router.delete('/:id', verifyToken, allowRoles('Admin', 'Sales'), deleteOrder);

module.exports = router;

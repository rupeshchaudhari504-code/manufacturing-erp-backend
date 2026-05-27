const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const allowRoles = require('../middleware/allowRoles');
const {
  login, register, getMe, getUsers, updateUser, deleteUser, getRoles,
} = require('../controllers/authController');

// Public routes
router.post('/login', login);
router.post('/register', verifyToken, allowRoles('Admin'), register);

// Protected routes
router.get('/me', verifyToken, getMe);
router.get('/roles', verifyToken, getRoles);

// Admin only
router.get('/users', verifyToken, allowRoles('Admin'), getUsers);
router.put('/users/:id', verifyToken, allowRoles('Admin'), updateUser);
router.delete('/users/:id', verifyToken, allowRoles('Admin'), deleteUser);

module.exports = router;

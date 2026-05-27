const pool = require('../config/db');
const inventoryService = require('../services/inventoryService');

/**
 * GET /api/orders
 */
const getOrders = async (req, res) => {
  try {
    const { status, customer_id, page = 1, limit = 20, search } = req.query;
    const offset = (page - 1) * limit;

    let where = 'WHERE 1=1';
    const params = [];

    if (status) { where += ' AND co.status = ?'; params.push(status); }
    if (customer_id) { where += ' AND co.customer_id = ?'; params.push(customer_id); }
    if (search) {
      where += ' AND (c.customer_name LIKE ? OR co.id LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    // Count
    const [countRows] = await pool.query(
      `SELECT COUNT(*) as total FROM customer_orders co
       JOIN customers c ON co.customer_id = c.id
       ${where}`,
      params
    );

    // Fetch orders
    const [orders] = await pool.query(
      `SELECT co.*, c.customer_name, c.email as customer_email, c.phone as customer_phone,
              u.name as created_by_name
       FROM customer_orders co
       JOIN customers c ON co.customer_id = c.id
       JOIN users u ON co.created_by = u.id
       ${where}
       ORDER BY co.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    // Fetch items for each order
    for (const order of orders) {
      const [items] = await pool.query(
        `SELECT coi.*, p.product_name, p.unit, p.price
         FROM customer_order_items coi
         JOIN products p ON coi.product_id = p.id
         WHERE coi.order_id = ?`,
        [order.id]
      );
      order.items = items;
    }

    res.json({
      success: true,
      data: orders,
      pagination: {
        total: countRows[0].total,
        page: parseInt(page),
        limit: parseInt(limit),
        pages: Math.ceil(countRows[0].total / limit),
      },
    });
  } catch (error) {
    console.error('GetOrders error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/orders/:id
 */
const getOrderById = async (req, res) => {
  try {
    const { id } = req.params;

    const [orders] = await pool.query(
      `SELECT co.*, c.customer_name, c.email as customer_email, c.phone as customer_phone,
              u.name as created_by_name
       FROM customer_orders co
       JOIN customers c ON co.customer_id = c.id
       JOIN users u ON co.created_by = u.id
       WHERE co.id = ?`,
      [id]
    );

    if (orders.length === 0) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const [items] = await pool.query(
      `SELECT coi.*, p.product_name, p.unit, p.price
       FROM customer_order_items coi
       JOIN products p ON coi.product_id = p.id
       WHERE coi.order_id = ?`,
      [id]
    );

    orders[0].items = items;
    res.json({ success: true, data: orders[0] });
  } catch (error) {
    console.error('GetOrderById error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/orders
 */
const createOrder = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { customer_id, items } = req.body;

    if (!customer_id || !items || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Customer and at least one item are required.',
      });
    }

    await connection.beginTransaction();

    // Check inventory for all items
    const shortages = [];
    for (const item of items) {
      const stock = await inventoryService.getCurrentStock(item.product_id, connection);
      if (stock.available_qty < item.quantity) {
        const [product] = await connection.query(
          'SELECT product_name FROM products WHERE id = ?',
          [item.product_id]
        );
        shortages.push({
          product_id: item.product_id,
          product_name: product[0]?.product_name || `Product #${item.product_id}`,
          available: stock.available_qty,
          requested: item.quantity,
          shortage: item.quantity - stock.available_qty,
        });
      }
    }

    if (shortages.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Insufficient inventory for some items.',
        shortages,
      });
    }

    // Create order
    const [orderResult] = await connection.query(
      'INSERT INTO customer_orders (customer_id, status, created_by) VALUES (?, ?, ?)',
      [customer_id, 'Pending', req.user.id]
    );

    const orderId = orderResult.insertId;

    // Insert items and reserve stock
    for (const item of items) {
      await connection.query(
        'INSERT INTO customer_order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
        [orderId, item.product_id, item.quantity]
      );
      await inventoryService.reserveStock(item.product_id, item.quantity, connection);
    }

    await connection.commit();

    res.status(201).json({
      success: true,
      message: 'Order created successfully.',
      data: { id: orderId },
    });
  } catch (error) {
    await connection.rollback();
    console.error('CreateOrder error:', error);
    res.status(500).json({ success: false, message: error.message || 'Internal server error.' });
  } finally {
    connection.release();
  }
};

/**
 * PUT /api/orders/:id
 */
const updateOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ success: false, message: 'Status is required.' });
    }

    await pool.query('UPDATE customer_orders SET status = ? WHERE id = ?', [status, id]);

    res.json({ success: true, message: 'Order updated successfully.' });
  } catch (error) {
    console.error('UpdateOrder error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * DELETE /api/orders/:id
 */
const deleteOrder = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;

    await connection.beginTransaction();

    // Release reserved stock
    const [items] = await connection.query(
      'SELECT product_id, quantity FROM customer_order_items WHERE order_id = ?',
      [id]
    );

    for (const item of items) {
      await inventoryService.releaseStock(item.product_id, item.quantity, connection);
    }

    await connection.query('DELETE FROM customer_order_items WHERE order_id = ?', [id]);
    await connection.query('DELETE FROM customer_orders WHERE id = ?', [id]);

    await connection.commit();

    res.json({ success: true, message: 'Order deleted successfully.' });
  } catch (error) {
    await connection.rollback();
    console.error('DeleteOrder error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  } finally {
    connection.release();
  }
};

/**
 * GET /api/customers
 */
const getCustomers = async (req, res) => {
  try {
    const [customers] = await pool.query('SELECT * FROM customers ORDER BY customer_name');
    res.json({ success: true, data: customers });
  } catch (error) {
    console.error('GetCustomers error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/customers
 */
const createCustomer = async (req, res) => {
  try {
    const { customer_name, email, phone, address } = req.body;
    if (!customer_name) {
      return res.status(400).json({ success: false, message: 'Customer name is required.' });
    }
    const [result] = await pool.query(
      'INSERT INTO customers (customer_name, email, phone, address) VALUES (?, ?, ?, ?)',
      [customer_name, email || null, phone || null, address || null]
    );
    res.status(201).json({ success: true, data: { id: result.insertId }, message: 'Customer created.' });
  } catch (error) {
    console.error('CreateCustomer error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * PUT /api/customers/:id
 */
const updateCustomer = async (req, res) => {
  try {
    const { id } = req.params;
    const { customer_name, email, phone, address } = req.body;
    await pool.query(
      'UPDATE customers SET customer_name = ?, email = ?, phone = ?, address = ? WHERE id = ?',
      [customer_name, email, phone, address, id]
    );
    res.json({ success: true, message: 'Customer updated.' });
  } catch (error) {
    console.error('UpdateCustomer error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * DELETE /api/customers/:id
 */
const deleteCustomer = async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM customers WHERE id = ?', [id]);
    res.json({ success: true, message: 'Customer deleted.' });
  } catch (error) {
    console.error('DeleteCustomer error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getOrders, getOrderById, createOrder, updateOrder, deleteOrder,
  getCustomers, createCustomer, updateCustomer, deleteCustomer,
};

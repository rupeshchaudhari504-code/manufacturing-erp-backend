const pool = require('../config/db');

/**
 * GET /api/purchase
 */
const getPurchaseOrders = async (req, res) => {
  try {
    const { status, vendor_id, page = 1, limit = 20, search } = req.query;
    const offset = (page - 1) * limit;

    let where = 'WHERE 1=1';
    const params = [];

    if (status) { where += ' AND po.status = ?'; params.push(status); }
    if (vendor_id) { where += ' AND po.vendor_id = ?'; params.push(vendor_id); }
    if (search) {
      where += ' AND (v.vendor_name LIKE ? OR po.id LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    const [countRows] = await pool.query(
      `SELECT COUNT(*) as total FROM purchase_orders po
       JOIN vendors v ON po.vendor_id = v.id
       ${where}`,
      params
    );

    const [orders] = await pool.query(
      `SELECT po.*, v.vendor_name, v.email as vendor_email, v.phone as vendor_phone,
              u.name as created_by_name
       FROM purchase_orders po
       JOIN vendors v ON po.vendor_id = v.id
       JOIN users u ON po.created_by = u.id
       ${where}
       ORDER BY po.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    for (const order of orders) {
      const [items] = await pool.query(
        `SELECT poi.*, p.product_name, p.unit
         FROM purchase_order_items poi
         JOIN products p ON poi.product_id = p.id
         WHERE poi.purchase_order_id = ?`,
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
    console.error('GetPurchaseOrders error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/purchase/:id
 */
const getPurchaseOrderById = async (req, res) => {
  try {
    const { id } = req.params;

    const [orders] = await pool.query(
      `SELECT po.*, v.vendor_name, v.email as vendor_email, v.phone as vendor_phone,
              u.name as created_by_name
       FROM purchase_orders po
       JOIN vendors v ON po.vendor_id = v.id
       JOIN users u ON po.created_by = u.id
       WHERE po.id = ?`,
      [id]
    );

    if (orders.length === 0) {
      return res.status(404).json({ success: false, message: 'Purchase order not found.' });
    }

    const [items] = await pool.query(
      `SELECT poi.*, p.product_name, p.unit
       FROM purchase_order_items poi
       JOIN products p ON poi.product_id = p.id
       WHERE poi.purchase_order_id = ?`,
      [id]
    );

    orders[0].items = items;
    res.json({ success: true, data: orders[0] });
  } catch (error) {
    console.error('GetPurchaseOrderById error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/purchase
 */
const createPurchaseOrder = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { vendor_id, items } = req.body;

    if (!vendor_id || !items || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Vendor and at least one item are required.',
      });
    }

    await connection.beginTransaction();

    const [result] = await connection.query(
      'INSERT INTO purchase_orders (vendor_id, status, created_by) VALUES (?, ?, ?)',
      [vendor_id, 'Pending', req.user.id]
    );

    const poId = result.insertId;

    for (const item of items) {
      await connection.query(
        'INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity) VALUES (?, ?, ?)',
        [poId, item.product_id, item.quantity]
      );
    }

    await connection.commit();

    res.status(201).json({
      success: true,
      message: 'Purchase order created successfully.',
      data: { id: poId },
    });
  } catch (error) {
    await connection.rollback();
    console.error('CreatePurchaseOrder error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  } finally {
    connection.release();
  }
};

/**
 * PUT /api/purchase/:id
 */
const updatePurchaseOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ success: false, message: 'Status is required.' });
    }

    await pool.query('UPDATE purchase_orders SET status = ? WHERE id = ?', [status, id]);

    res.json({ success: true, message: 'Purchase order updated successfully.' });
  } catch (error) {
    console.error('UpdatePurchaseOrder error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/vendors
 */
const getVendors = async (req, res) => {
  try {
    const [vendors] = await pool.query('SELECT * FROM vendors ORDER BY vendor_name');
    res.json({ success: true, data: vendors });
  } catch (error) {
    console.error('GetVendors error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/vendors
 */
const createVendor = async (req, res) => {
  try {
    const { vendor_name, email, phone, address } = req.body;
    if (!vendor_name) {
      return res.status(400).json({ success: false, message: 'Vendor name is required.' });
    }
    const [result] = await pool.query(
      'INSERT INTO vendors (vendor_name, email, phone, address) VALUES (?, ?, ?, ?)',
      [vendor_name, email || null, phone || null, address || null]
    );
    res.status(201).json({ success: true, data: { id: result.insertId }, message: 'Vendor created.' });
  } catch (error) {
    console.error('CreateVendor error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * PUT /api/vendors/:id
 */
const updateVendor = async (req, res) => {
  try {
    const { id } = req.params;
    const { vendor_name, email, phone, address } = req.body;
    await pool.query(
      'UPDATE vendors SET vendor_name = ?, email = ?, phone = ?, address = ? WHERE id = ?',
      [vendor_name, email, phone, address, id]
    );
    res.json({ success: true, message: 'Vendor updated.' });
  } catch (error) {
    console.error('UpdateVendor error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * DELETE /api/vendors/:id
 */
const deleteVendor = async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM vendors WHERE id = ?', [id]);
    res.json({ success: true, message: 'Vendor deleted.' });
  } catch (error) {
    console.error('DeleteVendor error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getPurchaseOrders, getPurchaseOrderById, createPurchaseOrder, updatePurchaseOrder,
  getVendors, createVendor, updateVendor, deleteVendor,
};

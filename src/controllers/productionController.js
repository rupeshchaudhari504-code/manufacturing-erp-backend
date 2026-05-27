const pool = require('../config/db');
const inventoryService = require('../services/inventoryService');

/**
 * GET /api/production
 */
const getProductions = async (req, res) => {
  try {
    const { status, page = 1, limit = 20, search } = req.query;
    const offset = (page - 1) * limit;

    let where = 'WHERE 1=1';
    const params = [];

    if (status) { where += ' AND pr.status = ?'; params.push(status); }
    if (search) {
      where += ' AND p.product_name LIKE ?';
      params.push(`%${search}%`);
    }

    const [countRows] = await pool.query(
      `SELECT COUNT(*) as total FROM production pr
       JOIN products p ON pr.finished_product_id = p.id
       ${where}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT pr.*, p.product_name, p.unit, u.name as created_by_name
       FROM production pr
       JOIN products p ON pr.finished_product_id = p.id
       JOIN users u ON pr.created_by = u.id
       ${where}
       ORDER BY pr.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    // Attach BOM for each production entry
    for (const row of rows) {
      const [bom] = await pool.query(
        `SELECT b.*, rm.product_name as raw_material_name, rm.unit as raw_material_unit
         FROM bill_of_materials b
         JOIN products rm ON b.raw_material_id = rm.id
         WHERE b.finished_product_id = ?`,
        [row.finished_product_id]
      );
      row.bom = bom;
    }

    res.json({
      success: true,
      data: rows,
      pagination: {
        total: countRows[0].total,
        page: parseInt(page),
        limit: parseInt(limit),
        pages: Math.ceil(countRows[0].total / limit),
      },
    });
  } catch (error) {
    console.error('GetProductions error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/production
 * Creates a production entry using BOM.
 * Deducts raw materials and adds finished goods using a transaction.
 */
const createProduction = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { finished_product_id, quantity } = req.body;

    if (!finished_product_id || !quantity || quantity <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Finished product and quantity are required.',
      });
    }

    // Get BOM for the finished product
    const [bom] = await pool.query(
      `SELECT b.*, rm.product_name as raw_material_name
       FROM bill_of_materials b
       JOIN products rm ON b.raw_material_id = rm.id
       WHERE b.finished_product_id = ?`,
      [finished_product_id]
    );

    if (bom.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No Bill of Materials found for this product. Please configure BOM first.',
      });
    }

    await connection.beginTransaction();

    // Check and deduct raw materials
    const shortages = [];
    for (const material of bom) {
      const requiredQty = material.required_quantity * quantity;
      const stock = await inventoryService.getCurrentStock(material.raw_material_id, connection);

      if (stock.available_qty < requiredQty) {
        shortages.push({
          raw_material_id: material.raw_material_id,
          raw_material_name: material.raw_material_name,
          required: requiredQty,
          available: stock.available_qty,
          shortage: requiredQty - stock.available_qty,
        });
      }
    }

    if (shortages.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Insufficient raw materials for production.',
        shortages,
      });
    }

    // Deduct raw materials
    for (const material of bom) {
      const requiredQty = material.required_quantity * quantity;
      await inventoryService.decreaseStock(material.raw_material_id, requiredQty, connection);
    }

    // Increase finished goods
    await inventoryService.increaseStock(finished_product_id, quantity, connection);

    // Create production entry
    const [result] = await connection.query(
      'INSERT INTO production (finished_product_id, quantity, status, created_by) VALUES (?, ?, ?, ?)',
      [finished_product_id, quantity, 'Completed', req.user.id]
    );

    await connection.commit();

    res.status(201).json({
      success: true,
      message: 'Production completed successfully.',
      data: { id: result.insertId },
    });
  } catch (error) {
    await connection.rollback();
    console.error('CreateProduction error:', error);
    res.status(500).json({ success: false, message: error.message || 'Internal server error.' });
  } finally {
    connection.release();
  }
};

/**
 * PUT /api/production/:id
 */
const updateProduction = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ success: false, message: 'Status is required.' });
    }

    await pool.query('UPDATE production SET status = ? WHERE id = ?', [status, id]);
    res.json({ success: true, message: 'Production updated successfully.' });
  } catch (error) {
    console.error('UpdateProduction error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/inward
 * Receive materials against a purchase order — updates inventory.
 */
const createInward = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { purchase_order_id, received_date } = req.body;

    if (!purchase_order_id) {
      return res.status(400).json({
        success: false,
        message: 'Purchase order ID is required.',
      });
    }

    // Check PO exists and is Approved
    const [pos] = await pool.query(
      'SELECT * FROM purchase_orders WHERE id = ?',
      [purchase_order_id]
    );

    if (pos.length === 0) {
      return res.status(404).json({ success: false, message: 'Purchase order not found.' });
    }

    if (pos[0].status === 'Received') {
      return res.status(400).json({ success: false, message: 'This purchase order has already been received.' });
    }

    await connection.beginTransaction();

    // Get PO items
    const [items] = await connection.query(
      'SELECT * FROM purchase_order_items WHERE purchase_order_id = ?',
      [purchase_order_id]
    );

    // Increase inventory for each item
    for (const item of items) {
      await inventoryService.increaseStock(item.product_id, item.quantity, connection);
    }

    // Create inward record
    const [result] = await connection.query(
      'INSERT INTO inward (purchase_order_id, received_by, received_date) VALUES (?, ?, ?)',
      [purchase_order_id, req.user.id, received_date || new Date().toISOString().split('T')[0]]
    );

    // Update PO status to Received
    await connection.query(
      'UPDATE purchase_orders SET status = ? WHERE id = ?',
      ['Received', purchase_order_id]
    );

    await connection.commit();

    res.status(201).json({
      success: true,
      message: 'Materials received and inventory updated.',
      data: { id: result.insertId },
    });
  } catch (error) {
    await connection.rollback();
    console.error('CreateInward error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  } finally {
    connection.release();
  }
};

/**
 * GET /api/inward
 */
const getInward = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT iw.*, u.name as received_by_name,
              po.vendor_id, v.vendor_name
       FROM inward iw
       JOIN users u ON iw.received_by = u.id
       JOIN purchase_orders po ON iw.purchase_order_id = po.id
       JOIN vendors v ON po.vendor_id = v.id
       ORDER BY iw.received_date DESC`
    );

    // Attach items for each inward
    for (const row of rows) {
      const [items] = await pool.query(
        `SELECT poi.*, p.product_name, p.unit
         FROM purchase_order_items poi
         JOIN products p ON poi.product_id = p.id
         WHERE poi.purchase_order_id = ?`,
        [row.purchase_order_id]
      );
      row.items = items;
    }

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('GetInward error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/outward
 * Dispatch finished goods against a customer order.
 */
const createOutward = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { customer_order_id, dispatch_date } = req.body;

    if (!customer_order_id) {
      return res.status(400).json({
        success: false,
        message: 'Customer order ID is required.',
      });
    }

    // Check order exists
    const [orders] = await pool.query(
      'SELECT * FROM customer_orders WHERE id = ?',
      [customer_order_id]
    );

    if (orders.length === 0) {
      return res.status(404).json({ success: false, message: 'Customer order not found.' });
    }

    // Check if already dispatched
    const [existingOutward] = await pool.query(
      'SELECT id FROM outward WHERE customer_order_id = ?',
      [customer_order_id]
    );

    if (existingOutward.length > 0) {
      return res.status(400).json({ success: false, message: 'This order has already been dispatched.' });
    }

    await connection.beginTransaction();

    // Get order items
    const [items] = await connection.query(
      'SELECT * FROM customer_order_items WHERE order_id = ?',
      [customer_order_id]
    );

    // Consume reserved stock for each item
    for (const item of items) {
      await inventoryService.consumeReserved(item.product_id, item.quantity, connection);
    }

    // Create outward record
    const [result] = await connection.query(
      'INSERT INTO outward (customer_order_id, dispatch_date, status) VALUES (?, ?, ?)',
      [customer_order_id, dispatch_date || new Date().toISOString().split('T')[0], 'Shipped']
    );

    // Update order status to Completed
    await connection.query(
      'UPDATE customer_orders SET status = ? WHERE id = ?',
      ['Completed', customer_order_id]
    );

    await connection.commit();

    res.status(201).json({
      success: true,
      message: 'Order dispatched successfully.',
      data: { id: result.insertId },
    });
  } catch (error) {
    await connection.rollback();
    console.error('CreateOutward error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  } finally {
    connection.release();
  }
};

/**
 * GET /api/outward
 */
const getOutward = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT ow.*, co.customer_id, c.customer_name
       FROM outward ow
       JOIN customer_orders co ON ow.customer_order_id = co.id
       JOIN customers c ON co.customer_id = c.id
       ORDER BY ow.dispatch_date DESC`
    );

    for (const row of rows) {
      const [items] = await pool.query(
        `SELECT coi.*, p.product_name, p.unit, p.price
         FROM customer_order_items coi
         JOIN products p ON coi.product_id = p.id
         WHERE coi.order_id = ?`,
        [row.customer_order_id]
      );
      row.items = items;
    }

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('GetOutward error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * PUT /api/outward/:id
 */
const updateOutward = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!status) {
      return res.status(400).json({ success: false, message: 'Status is required.' });
    }
    await pool.query('UPDATE outward SET status = ? WHERE id = ?', [status, id]);
    res.json({ success: true, message: 'Outward status updated.' });
  } catch (error) {
    console.error('UpdateOutward error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getProductions, createProduction, updateProduction,
  createInward, getInward,
  createOutward, getOutward, updateOutward,
};

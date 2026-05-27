const pool = require('../config/db');
const inventoryService = require('../services/inventoryService');

/**
 * GET /api/inventory
 */
const getInventory = async (req, res) => {
  try {
    const { search, product_type, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

    let where = 'WHERE 1=1';
    const params = [];

    if (product_type) { where += ' AND p.product_type = ?'; params.push(product_type); }
    if (search) {
      where += ' AND p.product_name LIKE ?';
      params.push(`%${search}%`);
    }

    const [countRows] = await pool.query(
      `SELECT COUNT(*) as total FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       ${where}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT p.id, p.product_name, p.product_type, p.unit, p.price, p.minimum_stock,
              COALESCE(i.available_qty, 0) as available_qty,
              COALESCE(i.reserved_qty, 0) as reserved_qty,
              i.updated_at
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       ${where}
       ORDER BY p.product_name
       LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), parseInt(offset)]
    );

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
    console.error('GetInventory error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/inventory/lowstock
 */
const getLowStock = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.product_name, p.product_type, p.unit, p.minimum_stock,
              COALESCE(i.available_qty, 0) as available_qty,
              COALESCE(i.reserved_qty, 0) as reserved_qty
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       WHERE COALESCE(i.available_qty, 0) < p.minimum_stock
       ORDER BY (COALESCE(i.available_qty, 0) - p.minimum_stock) ASC`
    );

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('GetLowStock error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/products
 */
const getProducts = async (req, res) => {
  try {
    const { product_type } = req.query;
    let query = 'SELECT * FROM products';
    const params = [];
    if (product_type) {
      query += ' WHERE product_type = ?';
      params.push(product_type);
    }
    query += ' ORDER BY product_name';
    const [rows] = await pool.query(query, params);
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('GetProducts error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/products
 */
const createProduct = async (req, res) => {
  try {
    const { product_name, product_type, unit, price, minimum_stock } = req.body;
    if (!product_name || !product_type) {
      return res.status(400).json({ success: false, message: 'Product name and type are required.' });
    }
    const [result] = await pool.query(
      'INSERT INTO products (product_name, product_type, unit, price, minimum_stock) VALUES (?, ?, ?, ?, ?)',
      [product_name, product_type, unit || 'pcs', price || 0, minimum_stock || 0]
    );

    // Initialize inventory row
    await pool.query(
      'INSERT INTO inventory (product_id, available_qty, reserved_qty) VALUES (?, 0, 0)',
      [result.insertId]
    );

    res.status(201).json({ success: true, data: { id: result.insertId }, message: 'Product created.' });
  } catch (error) {
    console.error('CreateProduct error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * PUT /api/products/:id
 */
const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const { product_name, product_type, unit, price, minimum_stock } = req.body;
    await pool.query(
      'UPDATE products SET product_name = ?, product_type = ?, unit = ?, price = ?, minimum_stock = ? WHERE id = ?',
      [product_name, product_type, unit, price, minimum_stock, id]
    );
    res.json({ success: true, message: 'Product updated.' });
  } catch (error) {
    console.error('UpdateProduct error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * DELETE /api/products/:id
 */
const deleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM inventory WHERE product_id = ?', [id]);
    await pool.query('DELETE FROM products WHERE id = ?', [id]);
    res.json({ success: true, message: 'Product deleted.' });
  } catch (error) {
    console.error('DeleteProduct error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/bom
 */
const getBOM = async (req, res) => {
  try {
    const { finished_product_id } = req.query;
    let query = `SELECT b.*, fp.product_name as finished_product_name, rm.product_name as raw_material_name, rm.unit
                 FROM bill_of_materials b
                 JOIN products fp ON b.finished_product_id = fp.id
                 JOIN products rm ON b.raw_material_id = rm.id`;
    const params = [];
    if (finished_product_id) {
      query += ' WHERE b.finished_product_id = ?';
      params.push(finished_product_id);
    }
    query += ' ORDER BY fp.product_name, rm.product_name';
    const [rows] = await pool.query(query, params);
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('GetBOM error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/bom
 */
const createBOM = async (req, res) => {
  try {
    const { finished_product_id, raw_material_id, required_quantity } = req.body;
    if (!finished_product_id || !raw_material_id || !required_quantity) {
      return res.status(400).json({ success: false, message: 'All BOM fields are required.' });
    }
    const [result] = await pool.query(
      'INSERT INTO bill_of_materials (finished_product_id, raw_material_id, required_quantity) VALUES (?, ?, ?)',
      [finished_product_id, raw_material_id, required_quantity]
    );
    res.status(201).json({ success: true, data: { id: result.insertId }, message: 'BOM entry created.' });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'BOM entry already exists for this combination.' });
    }
    console.error('CreateBOM error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * DELETE /api/bom/:id
 */
const deleteBOM = async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM bill_of_materials WHERE id = ?', [id]);
    res.json({ success: true, message: 'BOM entry deleted.' });
  } catch (error) {
    console.error('DeleteBOM error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getInventory, getLowStock,
  getProducts, createProduct, updateProduct, deleteProduct,
  getBOM, createBOM, deleteBOM,
};

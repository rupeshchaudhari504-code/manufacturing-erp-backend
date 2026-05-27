const pool = require('../config/db');

/**
 * Central Inventory Service
 * Single source of truth for all inventory mutations.
 * Every function accepts an optional `connection` param for transaction support.
 */

const inventoryService = {
  /**
   * Increase available stock for a product.
   */
  async increaseStock(productId, qty, connection = null) {
    const db = connection || pool;
    const [existing] = await db.query(
      'SELECT id FROM inventory WHERE product_id = ?',
      [productId]
    );

    if (existing.length === 0) {
      await db.query(
        'INSERT INTO inventory (product_id, available_qty, reserved_qty) VALUES (?, ?, 0)',
        [productId, qty]
      );
    } else {
      await db.query(
        'UPDATE inventory SET available_qty = available_qty + ? WHERE product_id = ?',
        [qty, productId]
      );
    }
  },

  /**
   * Decrease available stock for a product.
   * Throws if insufficient stock.
   */
  async decreaseStock(productId, qty, connection = null) {
    const db = connection || pool;
    const [rows] = await db.query(
      'SELECT available_qty FROM inventory WHERE product_id = ?',
      [productId]
    );

    if (rows.length === 0 || rows[0].available_qty < qty) {
      const available = rows.length > 0 ? rows[0].available_qty : 0;
      const [product] = await db.query('SELECT product_name FROM products WHERE id = ?', [productId]);
      const name = product.length > 0 ? product[0].product_name : `Product #${productId}`;
      throw new Error(
        `Insufficient stock for "${name}". Available: ${available}, Required: ${qty}`
      );
    }

    await db.query(
      'UPDATE inventory SET available_qty = available_qty - ? WHERE product_id = ?',
      [qty, productId]
    );
  },

  /**
   * Reserve stock (move from available to reserved).
   * Used when a customer order is placed.
   */
  async reserveStock(productId, qty, connection = null) {
    const db = connection || pool;
    const [rows] = await db.query(
      'SELECT available_qty FROM inventory WHERE product_id = ?',
      [productId]
    );

    if (rows.length === 0 || rows[0].available_qty < qty) {
      const available = rows.length > 0 ? rows[0].available_qty : 0;
      const [product] = await db.query('SELECT product_name FROM products WHERE id = ?', [productId]);
      const name = product.length > 0 ? product[0].product_name : `Product #${productId}`;
      throw new Error(
        `Insufficient stock to reserve for "${name}". Available: ${available}, Requested: ${qty}`
      );
    }

    await db.query(
      'UPDATE inventory SET available_qty = available_qty - ?, reserved_qty = reserved_qty + ? WHERE product_id = ?',
      [qty, qty, productId]
    );
  },

  /**
   * Release reserved stock back to available.
   * Used when an order is cancelled.
   */
  async releaseStock(productId, qty, connection = null) {
    const db = connection || pool;
    await db.query(
      'UPDATE inventory SET available_qty = available_qty + ?, reserved_qty = GREATEST(reserved_qty - ?, 0) WHERE product_id = ?',
      [qty, qty, productId]
    );
  },

  /**
   * Get current stock for a product.
   */
  async getCurrentStock(productId, connection = null) {
    const db = connection || pool;
    const [rows] = await db.query(
      'SELECT * FROM inventory WHERE product_id = ?',
      [productId]
    );
    return rows.length > 0 ? rows[0] : { product_id: productId, available_qty: 0, reserved_qty: 0 };
  },

  /**
   * Consume reserved stock (decrease reserved_qty).
   * Used when an order is dispatched (outward).
   */
  async consumeReserved(productId, qty, connection = null) {
    const db = connection || pool;
    await db.query(
      'UPDATE inventory SET reserved_qty = GREATEST(reserved_qty - ?, 0) WHERE product_id = ?',
      [qty, productId]
    );
  },
};

module.exports = inventoryService;

const pool = require('../config/db');

/**
 * GET /api/reports/dashboard
 */
const getDashboardReport = async (req, res) => {
  try {
    // Total orders & by status
    const [orderStats] = await pool.query(
      `SELECT
        COUNT(*) as total_orders,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) as pending_orders,
        SUM(CASE WHEN status = 'Processing' THEN 1 ELSE 0 END) as processing_orders,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed_orders
       FROM customer_orders`
    );

    // Revenue (sum of price × quantity for completed orders)
    const [revenueResult] = await pool.query(
      `SELECT COALESCE(SUM(p.price * coi.quantity), 0) as total_revenue
       FROM customer_orders co
       JOIN customer_order_items coi ON co.id = coi.order_id
       JOIN products p ON coi.product_id = p.id
       WHERE co.status = 'Completed'`
    );

    // Inventory count
    const [inventoryCount] = await pool.query(
      'SELECT COUNT(*) as total_products, SUM(available_qty) as total_stock FROM inventory'
    );

    // Low stock count
    const [lowStock] = await pool.query(
      `SELECT COUNT(*) as count FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       WHERE COALESCE(i.available_qty, 0) < p.minimum_stock`
    );

    // Active production
    const [activeProduction] = await pool.query(
      "SELECT COUNT(*) as count FROM production WHERE status = 'Started'"
    );

    // Recent orders
    const [recentOrders] = await pool.query(
      `SELECT co.id, c.customer_name, co.status, co.created_at
       FROM customer_orders co
       JOIN customers c ON co.customer_id = c.id
       ORDER BY co.created_at DESC LIMIT 5`
    );

    // Monthly order trend (last 6 months)
    const [monthlyOrders] = await pool.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m') as month,
              COUNT(*) as count
       FROM customer_orders
       WHERE created_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
       GROUP BY month
       ORDER BY month`
    );

    // Monthly revenue trend
    const [monthlyRevenue] = await pool.query(
      `SELECT DATE_FORMAT(co.created_at, '%Y-%m') as month,
              COALESCE(SUM(p.price * coi.quantity), 0) as revenue
       FROM customer_orders co
       JOIN customer_order_items coi ON co.id = coi.order_id
       JOIN products p ON coi.product_id = p.id
       WHERE co.status = 'Completed'
         AND co.created_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
       GROUP BY month
       ORDER BY month`
    );

    res.json({
      success: true,
      data: {
        total_orders: orderStats[0].total_orders,
        pending_orders: orderStats[0].pending_orders,
        processing_orders: orderStats[0].processing_orders,
        completed_orders: orderStats[0].completed_orders,
        total_revenue: revenueResult[0].total_revenue,
        total_products: inventoryCount[0].total_products,
        total_stock: inventoryCount[0].total_stock,
        low_stock_count: lowStock[0].count,
        active_production: activeProduction[0].count,
        recent_orders: recentOrders,
        monthly_orders: monthlyOrders,
        monthly_revenue: monthlyRevenue,
      },
    });
  } catch (error) {
    console.error('DashboardReport error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/reports/orders
 */
const getOrderReport = async (req, res) => {
  try {
    const { from, to } = req.query;

    let dateFilter = '';
    const params = [];
    if (from) { dateFilter += ' AND co.created_at >= ?'; params.push(from); }
    if (to) { dateFilter += ' AND co.created_at <= ?'; params.push(to + ' 23:59:59'); }

    const [statusBreakdown] = await pool.query(
      `SELECT status, COUNT(*) as count
       FROM customer_orders co
       WHERE 1=1 ${dateFilter}
       GROUP BY status`,
      params
    );

    const [monthlyTrend] = await pool.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m') as month, COUNT(*) as count
       FROM customer_orders co
       WHERE 1=1 ${dateFilter}
       GROUP BY month ORDER BY month`,
      params
    );

    const [topCustomers] = await pool.query(
      `SELECT c.customer_name, COUNT(co.id) as order_count,
              COALESCE(SUM(p.price * coi.quantity), 0) as total_value
       FROM customer_orders co
       JOIN customers c ON co.customer_id = c.id
       JOIN customer_order_items coi ON co.id = coi.order_id
       JOIN products p ON coi.product_id = p.id
       WHERE 1=1 ${dateFilter}
       GROUP BY c.id, c.customer_name
       ORDER BY total_value DESC
       LIMIT 10`,
      params
    );

    res.json({
      success: true,
      data: { status_breakdown: statusBreakdown, monthly_trend: monthlyTrend, top_customers: topCustomers },
    });
  } catch (error) {
    console.error('OrderReport error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/reports/inventory
 */
const getInventoryReport = async (req, res) => {
  try {
    // By product type
    const [byType] = await pool.query(
      `SELECT p.product_type, COUNT(*) as count,
              SUM(COALESCE(i.available_qty, 0)) as total_available,
              SUM(COALESCE(i.reserved_qty, 0)) as total_reserved
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       GROUP BY p.product_type`
    );

    // Low stock items
    const [lowStock] = await pool.query(
      `SELECT p.id, p.product_name, p.product_type, p.unit, p.minimum_stock,
              COALESCE(i.available_qty, 0) as available_qty
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id
       WHERE COALESCE(i.available_qty, 0) < p.minimum_stock
       ORDER BY (COALESCE(i.available_qty, 0) - p.minimum_stock) ASC`
    );

    // Stock value
    const [stockValue] = await pool.query(
      `SELECT SUM(p.price * COALESCE(i.available_qty, 0)) as total_value
       FROM products p
       LEFT JOIN inventory i ON p.id = i.product_id`
    );

    res.json({
      success: true,
      data: {
        by_type: byType,
        low_stock: lowStock,
        total_stock_value: stockValue[0].total_value || 0,
      },
    });
  } catch (error) {
    console.error('InventoryReport error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * GET /api/reports/production
 */
const getProductionReport = async (req, res) => {
  try {
    const { from, to } = req.query;

    let dateFilter = '';
    const params = [];
    if (from) { dateFilter += ' AND pr.created_at >= ?'; params.push(from); }
    if (to) { dateFilter += ' AND pr.created_at <= ?'; params.push(to + ' 23:59:59'); }

    const [statusBreakdown] = await pool.query(
      `SELECT status, COUNT(*) as count, SUM(quantity) as total_quantity
       FROM production pr
       WHERE 1=1 ${dateFilter}
       GROUP BY status`,
      params
    );

    const [monthlyTrend] = await pool.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m') as month,
              COUNT(*) as count, SUM(quantity) as total_quantity
       FROM production pr
       WHERE 1=1 ${dateFilter}
       GROUP BY month ORDER BY month`,
      params
    );

    const [topProducts] = await pool.query(
      `SELECT p.product_name, SUM(pr.quantity) as total_produced
       FROM production pr
       JOIN products p ON pr.finished_product_id = p.id
       WHERE 1=1 ${dateFilter}
       GROUP BY p.id, p.product_name
       ORDER BY total_produced DESC LIMIT 10`,
      params
    );

    res.json({
      success: true,
      data: { status_breakdown: statusBreakdown, monthly_trend: monthlyTrend, top_products: topProducts },
    });
  } catch (error) {
    console.error('ProductionReport error:', error);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = { getDashboardReport, getOrderReport, getInventoryReport, getProductionReport };

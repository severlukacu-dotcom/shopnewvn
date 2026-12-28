const express = require('express')
const catalog = require('./catalog')
const settings = require('./settings')
const crypto = require('node:crypto')
const { openDatabase, balance, ShopError } = require('./database')
const { installAuth, customer, limit } = require('./auth')
const { payments, payosConfig } = require('./payments')

function createApp(db, gateway = payosConfig(process.env), env = process.env) {
  const config = settings(db, gateway, env)
  const products = catalog(db)
  // The free Render instance loses its SQLite file at redeploy. Keep a unique,
  // deployment-specific demo login in Render's environment, never in Git.
  if (config.demo && env.PROMART_ADMIN_PASSWORD) {
    const password = env.PROMART_ADMIN_PASSWORD
    if (password.length < 16 || password.length > 128) throw new Error('Invalid demo admin password length')
    const email = 'admin@promart.test'
    const existing = db.prepare('SELECT salt,hash FROM admins WHERE email=?').get(email)
    const salt = existing?.salt || crypto.randomBytes(16).toString('hex')
    const hash = crypto.scryptSync(password, salt, 64).toString('hex')
    if (hash !== existing?.hash) {
      db.prepare('DELETE FROM admin_sessions WHERE email=?').run(email)
      db.prepare('INSERT INTO admins VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET hash=excluded.hash').run(
        email,
        salt,
        hash,
      )
    }
  }
  const app = express()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY_HOPS) {
    const hops = Number(process.env.TRUST_PROXY_HOPS)
    if (!Number.isSafeInteger(hops) || hops < 1) throw new Error('Invalid TRUST_PROXY_HOPS')
    app.set('trust proxy', hops)
  }
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    })
    next()
  })
  app.get('/healthz', (req, res) => res.json({ ok: true }))
  app.get('/admin', (req, res) => res.sendFile(__dirname + '/public/admin.html'))
  app.use(express.static(__dirname + '/public'))
  app.use('/icons', express.static(__dirname + '/node_modules/simple-icons/icons'))
  app.use('/fonts', express.static(__dirname + '/node_modules/@fontsource/be-vietnam-pro'))
  app.get('/lucide.js', (req, res) => res.sendFile(__dirname + '/node_modules/lucide/dist/umd/lucide.min.js'))
  app.use('/api', express.json({ limit: '16kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method === 'POST') {
      if (!req.is('application/json') || !req.body || Array.isArray(req.body))
        throw new ShopError(400, 'Yêu cầu không hợp lệ.')
      if (req.path !== '/payos/webhook' && req.get('Sec-Fetch-Site') === 'cross-site')
        throw new ShopError(403, 'Sai nguồn yêu cầu.')
    }
    next()
  })
  installAuth(app, db, process.env.NODE_ENV === 'production' || !!gateway)
  const pay = payments(db, config, products)
  pay.install(app)

  const orderList = db.prepare(`
    SELECT o.*, p.code,p.method,p.status FROM orders o LEFT JOIN payments p ON o.id=p.order_id
    WHERE (? IS NULL OR o.email=?) ORDER BY o.created DESC
  `)
  function orders(email = null) {
    return orderList.all(email, email).map((o) => ({ ...o, items: JSON.parse(o.items) }))
  }

  app.get('/api/shop', (req, res) => {
    res.json({
      products: products.list(),
      demo: config.demo,
      email: req.email,
      balance: req.email ? balance(db, req.email) : 0,
      payos: config.enabled(),
    })
  })
  app.get('/api/wallet', customer, (req, res) => {
    const history = db
      .prepare(
        `
      SELECT code,amount,order_id AS orderId,method,status,created,paid_at AS paidAt
      FROM payments WHERE email=? AND (order_id IS NULL OR method='wallet')
      ORDER BY created DESC
    `,
      )
      .all(req.email)
    res.json({ balance: balance(db, req.email), history })
  })
  app.get('/api/orders', customer, (req, res) => res.json(orders(req.email)))
  // Only old, unpaid test orders can be cancelled locally. New bank links use payOS.
  app.post('/api/orders/:id/cancel', customer, (req, res) => {
    const result = db
      .prepare(
        `UPDATE orders SET state='Đã hủy' WHERE id=? AND email=?
      AND state='Chờ xác nhận' AND NOT EXISTS(SELECT 1 FROM payments WHERE order_id=orders.id)`,
      )
      .run(req.params.id, req.email)
    if (!result.changes) throw new ShopError(409, 'Không thể hủy đơn này.')
    res.json({})
  })

  app.use('/api/admin', (req, res, next) => {
    if (!req.admin) throw new ShopError(401, 'Vui lòng đăng nhập quản trị.')
    next()
  })
  products.install(app)
  config.install(app)
  app.get('/api/admin/dashboard', (req, res) => {
    const transactions = db
      .prepare(
        `
      SELECT code,email,amount,order_id AS orderId,method,status,created,paid_at AS paidAt
      FROM payments ORDER BY created DESC
    `,
      )
      .all()
    const customers = db
      .prepare(
        `
      SELECT u.email,COALESCE(SUM(w.delta),0) AS balance FROM users u
      LEFT JOIN wallet_entries w ON u.email=w.email GROUP BY u.email ORDER BY u.email
    `,
      )
      .all()
    res.json({
      email: req.admin,
      payos: config.enabled(),
      settings: config.info(),
      products: products.list(true),
      logos: products.logos,
      categories: products.categories,
      orders: orders(),
      transactions,
      customers,
    })
  })
  app.post('/api/admin/orders/:id/complete', (req, res) => {
    const result = db
      .prepare(
        `UPDATE orders SET state='Hoàn tất' WHERE id=? AND state='Đã thanh toán'
      AND EXISTS(SELECT 1 FROM payments WHERE order_id=orders.id AND status='paid')`,
      )
      .run(req.params.id)
    if (!result.changes) throw new ShopError(409, 'Chỉ có thể hoàn tất đơn đã thanh toán và chưa giao.')
    res.json({})
  })
  app.post('/api/admin/payments/:code/check', limit(30), async (req, res) => {
    const p = pay.find(req.params.code)
    if (!p) throw new ShopError(404, 'Không tìm thấy giao dịch.')
    await pay.reconcile(p)
    res.json({ status: pay.find(p.code).status })
  })
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy yêu cầu.' }))
  app.use((err, req, res, next) => {
    if (err instanceof ShopError) return res.status(err.status).json({ error: err.message })
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')
      return res.status(400).json({ error: 'Dữ liệu không hợp lệ.' })
    console.error('Request failed:', err.name, err.code)
    res.status(500).json({ error: 'Có lỗi khi xử lý. Vui lòng kiểm tra lịch sử trước khi thử lại.' })
  })
  return app
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000)
  createApp(openDatabase()).listen(port, '0.0.0.0', () => console.log('ProMart • port ' + port))
}
module.exports = createApp

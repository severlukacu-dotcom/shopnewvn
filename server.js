const traffic = require('./traffic')
const offers = require('./offers')
const commerce = require('./commerce')
const { identity, audit } = require('./identity')
const storefront = require('./storefront')
const orderBatch = require('./public/order-batch')
const policy = require('./policy')
const express = require('express')
const catalog = require('./catalog')
const { delivery } = require('./delivery')
const settings = require('./settings')
const { connect, ShopError } = require('./database')
const { installAuth, customer, limit, syncAdmin, validEmail } = require('./auth')
const { payments, payosConfig } = require('./payments')

async function createApp(db, gateway, env = process.env) {
  if (gateway === undefined) gateway = payosConfig(env)
  const config = await settings(db, gateway, env)
  const fulfillment = await delivery(db, env.PROMART_CONFIG_KEY)
  const products = await catalog(db, fulfillment, env.NODE_ENV === 'production' && !config.demo ? 0 : 10)
  await syncAdmin(db, env)
  const app = express()
  app.disable('x-powered-by')
  if (env.TRUST_PROXY_HOPS) {
    const hops = Number(env.TRUST_PROXY_HOPS)
    if (!Number.isSafeInteger(hops) || hops < 1) throw new Error('Invalid TRUST_PROXY_HOPS')
    app.set('trust proxy', hops)
  }
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' https:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    })
    next()
  })
  app.get('/app-icon.png', async (_, res) => {
    const icon = await require('sharp')(__dirname + '/public/logo.svg', { density: 1024 })
      .resize(512, 512, { fit: 'contain', background: '#fff' })
      .png()
      .toBuffer()
    res.type('png').send(icon)
  })
  app.get('/healthz', async (req, res) => {
    await db.ping()
    res.json({ ok: true })
  })
  const site = require('./site')(db, env)
  site.installPublic(app)
  app.get('/tai-khoan', (_, res) => {
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' })
    res.sendFile(__dirname + '/public/index.html')
  })
  app.get('/huong-dan', (_, res) => res.sendFile(__dirname + '/public/guide.html'))
  app.get('/chinh-sach', (req, res) => res.sendFile(__dirname + '/public/policies.html'))
  app.get(['/admin', '/admin.html'], (_, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow')
    res.set('Content-Security-Policy', res.get('Content-Security-Policy') + "; worker-src 'self' blob:")
    next()
  })
  app.get('/admin', (req, res) => res.sendFile(__dirname + '/public/admin.html'))
  app.use(express.static(__dirname + '/public'))
  app.use('/icons', express.static(__dirname + '/node_modules/simple-icons/icons'))
  app.use('/fonts', express.static(__dirname + '/node_modules/@fontsource/be-vietnam-pro'))
  app.get('/csv-reader.js', (_, res) => res.sendFile(__dirname + '/node_modules/papaparse/papaparse.min.js'))
  const pdf = __dirname + '/node_modules/pdfjs-dist/'
  for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'pdf.renderer.min.mjs']) {
    app.get('/pdf/' + file, (_, res) => res.sendFile(pdf + 'legacy/build/' + file))
  }
  for (const dir of ['cmaps', 'standard_fonts', 'wasm']) app.use('/pdf/' + dir, express.static(pdf + dir))
  app.get('/webauthn.js', (_, res) =>
    res.sendFile(__dirname + '/node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'),
  )
  app.get('/lucide.js', (req, res) => res.sendFile(__dirname + '/node_modules/lucide/dist/umd/lucide.min.js'))
  // Allow admin batches and multi-item checkouts with per-product license conditions.
  app.use(['/api/admin/design', '/api/admin/site', '/api/admin/products'], express.json({ limit: '8mb' }))
  app.use('/api/admin/orders/complete-batch', express.json({ limit: '128kb' }))
  app.use('/api/admin/import', express.json({ limit: '2mb' }))
  app.use('/api/photo', express.json({ limit: '2mb' }))
  app.post(['/api/orders/:id/support', '/api/admin/orders/:id/support'], express.json({ limit: '5mb' }))
  app.use(['/api/payments'], express.json({ limit: '256kb' }))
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
  const secure = env.NODE_ENV === 'production' || !!gateway
  const access = identity(db, env, secure)
  await access.providers.refresh()
  app.use(
    [
      '/api/shop',
      '/api/admin/dashboard',
      '/api/admin/connections',
      '/api/google',
      '/api/otp',
      '/api/passkeys',
      '/api/profile',
      '/api/watch',
    ],
    async (req, res, next) => {
      await access.providers.refresh()
      next()
    },
  )
  traffic.installPublic(app, db)
  site.guard(app)
  config.receipt = access.receipt
  installAuth(app, db, secure, access)
  access.installPublic(app)
  require('./passkeys')(app, db, env, access, secure)
  commerce.installPublic(app, db, products)
  app.use('/api', async (req, res, next) => {
    if (
      ['/shop', '/admin/dashboard', '/payments', '/payos/webhook'].includes(req.path) ||
      (req.method === 'POST' && (req.path.startsWith('/admin/pay') || req.path.startsWith('/payments/')))
    )
      await config.refresh()
    next()
  })
  const pay = payments(db, config, products)
  pay.install(app)
  storefront.installPublic(app, db)

  const notifications = require('./notifications').install(app, db, env, access, products)
  const backup = require('./backup')(env)
  app.locals.sweep = async () => {
    await Promise.all([
      pay.sweep(),
      notifications().finally(() => access.flush()),
      backup.run(),
      db.cleanSessions('push_devices'),
      db.cleanSessions('traffic'),
      db.cleanSessions('traffic_links'),
    ])
  }
  app.locals.backup = backup
  const newest = (a, b) => b.created - a.created
  async function transactions(filter = {}) {
    return (await db.rows('payments', filter))
      .sort(newest)
      .map(
        ({
          code,
          email,
          amount,
          order_id,
          method,
          status,
          created,
          paid_at,
          terms,
          accepted,
          bonus,
          campaign,
        }) => ({
          bonus: bonus || 0,
          campaign: campaign || null,
          code,
          email,
          amount,
          orderId: order_id,
          method,
          status,
          created,
          paidAt: paid_at,
          terms,
          accepted,
        }),
      )
  }
  async function orders(filter, txs) {
    const chats = await storefront.conversations(db, filter)
    const byOrder = new Map(txs.map((p) => [p.orderId, p]))
    return (await db.rows('orders', filter)).sort(newest).map(({ item_costs, ...o }) => {
      const { code, method, status, terms, accepted, paidAt } = byOrder.get(o.id) || {}
      const items = JSON.parse(o.items)
      return {
        ...o,
        partial:
          status === 'paid' &&
          o.state === 'Đã thanh toán' &&
          items.some((p) => p.deliveredAt || p.delivery === 'auto'),
        paidAt,
        ...(filter.email ? { cost: undefined } : {}),
        seller: o.seller ? JSON.parse(o.seller) : null,
        items,
        code,
        method,
        status,
        terms,
        accepted,
        messages: storefront.history(chats.get(o.id) || []),
      }
    })
  }
  app.get('/api/media/:id', async (req, res) => {
    const id = Number(req.params.id)
    if (
      !Number.isSafeInteger(id) ||
      !(await db.one('products', { id, active: 1 })) ||
      (await site.read()).maintenance
    )
      throw new ShopError(404, 'Sản phẩm chưa mở bán.')
    const media = await db.one('media', { id })
    res.json({
      images: media ? JSON.parse(media.images) : [],
      video: media?.video || '',
      spec: media?.spec ? JSON.parse(media.spec) : null,
    })
  })
  app.get('/api/shop', async (req, res) => {
    const [{ maintenance }, items, balance, programs, gift] = await Promise.all([
      site.read(),
      products.list(),
      req.email ? db.balance(req.email) : 0,
      offers.programs(db),
      offers.availableGift(db, req.email),
    ])
    res.json({
      terms: policy.version,
      programs,
      gift,
      maintenance,
      products: maintenance ? [] : await commerce.catalogStats(db, items),
      connections: access.ready,
      serverTime: Date.now(),
      demo: config.demo,
      email: req.email,
      balance,
      payos: config.enabled(),
    })
  })
  app.get('/api/wallet', customer, async (req, res) => {
    const history = (await transactions({ email: req.email })).filter(
      (p) => !p.orderId || p.method === 'wallet',
    )
    const payments = new Map(history.map((p) => [p.code, p]))
    let balance = 0
    const entries = (await db.rows('wallet_entries', { email: req.email }))
      .sort(
        (a, b) =>
          (a.sequence || 0) - (b.sequence || 0) ||
          a.created - b.created ||
          b.delta - a.delta ||
          a.code - b.code,
      )
      .map(({ code, created, delta }) => {
        const before = balance
        balance += delta
        const p = payments.get(code)
        return {
          code,
          created,
          delta,
          before,
          after: balance,
          orderId: p?.orderId || null,
          bonus: p?.bonus || 0,
          campaign: p?.campaign || null,
        }
      })
      .reverse()
    res.json({ balance, history, entries })
  })
  app.get('/api/orders/:id/delivery', customer, limit(40), fulfillment.receive)
  app.get('/api/orders', customer, async (req, res) => {
    const filter = { email: req.email }
    res.json(await orders(filter, await transactions(filter)))
  })
  app.post('/api/orders/:id/cancel', customer, async (req, res) => {
    const id = req.params.id
    const changed = await db.transaction(async (tx) => {
      if (await tx.one('payments', { order_id: id })) return false
      return tx.update('orders', { id, email: req.email, state: 'Chờ xác nhận' }, { state: 'Đã hủy' })
    })
    if (!changed) throw new ShopError(409, 'Không thể hủy đơn này.')
    res.json({})
  })
  // Admin requests log their final HTTP status after the response. Drain pending
  // writes on graceful shutdown, before closing the MongoDB connection.
  const auditWrites = new Set()
  app.locals.flushAudit = () => Promise.all(auditWrites)
  app.use('/api/admin', (req, res, next) => {
    if (!req.admin) throw new ShopError(401, 'Vui lòng đăng nhập quản trị.')
    const common = ['/dashboard', '/factor'].includes(req.path)
    const staffOk =
      req.role === 'catalog'
        ? /^\/products(?:\/\d+)?$/.test(req.path)
        : req.role === 'support' &&
          (/^\/orders\/[a-z0-9-]+\/(support|complete)$/.test(req.path) ||
            (req.method === 'GET' &&
              /^\/orders\/[a-z0-9-]+\/support\/images\/[a-f0-9-]{36}$/.test(req.path)) ||
            req.path === '/orders/complete-batch' ||
            req.path === '/warranty')
    if (req.role !== 'owner' && !common && !staffOk)
      throw new ShopError(403, 'Vai trò hiện tại không cho phép thao tác này.')
    if (req.method === 'POST') {
      const label =
        req.path.slice(0, 110) +
        (typeof req.body?.email === 'string' ? ' · ' + req.body.email.slice(0, 254) : '') +
        (req.path.endsWith('/complete') && validProducts(req.body?.products)
          ? ' · SP ' + req.body.products.join(', ')
          : '')
      res.once('finish', () => {
        const write = audit(db, req.admin, label + ' · ' + res.statusCode).catch(() =>
          console.warn('Không lưu được nhật ký.'),
        )
        auditWrites.add(write)
        write.finally(() => auditWrites.delete(write))
      })
    }
    next()
  })
  traffic.installAdmin(app, db)
  offers.install(app, db)
  require('./monitor')(app, db, config, access.providers)
  site.installAdmin(app)
  access.installAdmin(app)
  commerce.installAdmin(app, db)
  storefront.installAdmin(app, db)
  products.install(app)
  config.install(app)
  app.get('/api/admin/dashboard', async (req, res) => {
    const owner = req.role === 'owner'
    const [txs, users, entries, items] = await Promise.all([
      req.role === 'catalog' ? [] : transactions(),
      owner ? db.rows('users') : [],
      owner ? db.rows('wallet_entries') : [],
      req.role === 'support' ? [] : products.list(true),
    ])
    const balances = new Map()
    for (const entry of entries) balances.set(entry.email, (balances.get(entry.email) || 0) + entry.delta)
    const customers = users
      .map(({ email, blocked, verified, display_name }) => ({
        email,
        blocked: !!blocked,
        verified: !!verified,
        name: display_name,
        balance: balances.get(email) || 0,
      }))
      .sort((a, b) => a.email.localeCompare(b.email))
    const allOrders = req.role === 'catalog' ? [] : await orders({}, txs)
    if (!owner) for (const o of allOrders) delete o.cost
    const [vouchers, staff, log, cases, theme] = await Promise.all([
      owner ? db.rows('vouchers') : [],
      owner ? db.rows('admins') : [],
      owner ? db.rows('audit') : [],
      req.role !== 'catalog' ? db.rows('warranties') : [],
      commerce.design(db),
    ])
    res.json({
      email: req.admin,
      role: req.role,
      serverTime: Date.now(),
      mfa: req.mfa,
      providers: owner ? access.providers.status() : undefined,
      connections: access.ready,
      backup: backup.status(),
      cases,
      design: theme,
      vouchers,
      campaigns: owner ? await db.rows('campaigns') : [],
      suppliers: owner ? await db.rows('suppliers') : [],
      staff: staff.filter((a) => a.role).map(({ email, role, factor }) => ({ email, role, mfa: !!factor })),
      log: log.sort(newest).slice(0, 150),
      storefront: await storefront.profile(db),
      payos: config.enabled(),
      settings: owner ? config.info() : {},
      site: owner ? await site.read() : undefined,
      media: Object.fromEntries(
        (req.role === 'support' ? [] : await db.mediaInfo()).map((m) => [
          m.id,
          { count: m.count, video: m.video, specKind: m.spec_kind || null },
        ]),
      ),
      products: items,
      logos: products.logos,
      categories: products.categories,
      orders: allOrders,
      transactions: owner ? txs : [],
      customers,
    })
  })
  // Payment, stock and wallet operations are deliberately outside fulfillment.
  function validProducts(list) {
    return (
      Array.isArray(list) &&
      list.length > 0 &&
      new Set(list).size === list.length &&
      list.every((n) => Number.isSafeInteger(n) && n >= 0)
    )
  }
  async function completeOrder(tx, id, emails, productIds) {
    const order = await tx.one('orders', { id, state: 'Đã thanh toán' })
    if (!order || !(await tx.one('payments', { order_id: id, status: 'paid' }))) return false
    const items = JSON.parse(order.items)
    const remaining = orderBatch.manual({ ...order, items })
    const chosen = productIds ? remaining.filter(({ item }) => productIds.includes(item.id)) : remaining
    if (
      !chosen.length ||
      (productIds && chosen.length !== productIds.length) ||
      (emails && !orderBatch.covered(chosen, emails))
    )
      return false
    const now = Date.now()
    for (const { item } of chosen) item.deliveredAt = now
    const done = chosen.length === remaining.length
    const updated = await tx.update(
      'orders',
      { id, state: 'Đã thanh toán', items: order.items },
      { items: JSON.stringify(items), ...(done ? { state: 'Hoàn tất', completed: now } : {}) },
    )
    if (!updated) return false
    const gems = chosen.some(({ item }) => item.gemOrder)
    await require('./notifications').queue(
      tx,
      order.email,
      !done
        ? 'Một phần đơn hàng đã được giao'
        : gems
          ? 'Đơn nạp ngọc đã hoàn tất'
          : 'Gói của bạn đã được nâng cấp',
      !done || gems ? 'don-hang' : 'goi-pro',
    )
    return done ? 'completed' : 'partial'
  }
  app.post('/api/admin/orders/:id/complete', async (req, res) => {
    const products = req.body?.products
    if (products !== undefined && !validProducts(products))
      throw new ShopError(400, 'Kiểm tra sản phẩm đã chọn.')
    const result = await db.transaction((tx) => completeOrder(tx, req.params.id, null, products))
    if (!result)
      throw new ShopError(
        409,
        'Chỉ có thể giao sản phẩm đã thanh toán và còn chờ giao. Hãy làm mới danh sách.',
      )
    res.json(products ? { partial: result === 'partial' } : {})
  })
  app.post('/api/admin/orders/complete-batch', limit(12), async (req, res) => {
    const { ids, emails, products } = req.body
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > orderBatch.maximum ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) ||
      (products !== undefined &&
        (!products ||
          typeof products !== 'object' ||
          Array.isArray(products) ||
          Object.keys(products).length !== ids.length ||
          ids.some((id) => !validProducts(products[id])))) ||
      !Array.isArray(emails) ||
      !emails.length ||
      emails.length > orderBatch.maximum ||
      emails.some((email) => typeof email !== 'string' || !validEmail(email) || /[,;]/.test(email))
    )
      throw new ShopError(
        400,
        'Kiểm tra danh sách đơn và email nhận hàng. Tối đa 100 đơn và 100 email mỗi lần.',
      )
    const recipients = new Set(emails.map((email) => email.toLowerCase()))
    // Never expand an email to new orders here. Only the IDs confirmed in the preview may change.
    const result = await db.transaction(async (tx) => {
      const completed = [],
        partial = [],
        skipped = []
      for (const id of ids) {
        const status = await completeOrder(tx, id, recipients, products?.[id])
        if (status) {
          const detail = products
            ? ' · SP ' + products[id].join(', ') + (status === 'partial' ? ' · Giao một phần' : ' · Hoàn tất')
            : ''
          await audit(tx, req.admin, 'Duyệt theo email · /orders/' + id + '/complete' + detail)
          if (status === 'partial') partial.push(id)
          else completed.push(id)
        } else skipped.push(id)
      }
      return { completed, skipped, ...(products ? { partial } : {}) }
    })
    res.json(result)
  })
  app.post('/api/admin/payments/:code/check', limit(30), async (req, res) => {
    const p = await pay.find(req.params.code)
    if (!p) throw new ShopError(404, 'Không tìm thấy giao dịch.')
    await pay.reconcile(p)
    res.json({ status: (await pay.find(p.code)).status })
  })
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy yêu cầu.' }))
  app.use((err, req, res, next) => {
    if (err instanceof ShopError)
      return res.status(err.status).json({ error: err.message, reimport: err.reimport })
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')
      return res.status(400).json({ error: 'Dữ liệu không hợp lệ.' })
    console.error('Request failed:', err.name, err.code)
    res.status(500).json({ error: 'Có lỗi khi xử lý. Vui lòng kiểm tra lịch sử trước khi thử lại.' })
  })
  return app
}

async function start() {
  const db = await connect()
  try {
    const app = await createApp(db)
    const sweep = () =>
      app.locals.sweep().catch(() => console.warn('Không thể kiểm tra giao dịch quá hạn. Sẽ thử lại.'))
    const port = Number(process.env.PORT || 3000)
    const server = app.listen(port, '0.0.0.0', () => console.log('ProMart • ' + db.name + ' • port ' + port))
    const timer = setInterval(sweep, 60000)
    timer.unref()
    sweep()
    process.once('SIGTERM', () => {
      clearInterval(timer)
      server.close(async () => {
        await app.locals.flushAudit()
        await db.close()
      })
    })
  } catch (err) {
    await db.close()
    throw err
  }
}
if (require.main === module)
  start().catch((err) => {
    // Driver errors may contain hostnames or credentials.
    if (err instanceof ShopError) console.error(err.message)
    else
      console.error(
        'Không thể khởi động ProMart. Kiểm tra MONGODB_URI, quyền truy cập Atlas và khóa cấu hình.',
        err.name,
      )
    process.exitCode = 1
  })
module.exports = createApp

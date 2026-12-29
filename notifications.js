const crypto = require('node:crypto')
const push = require('web-push')
const { customer, limit } = require('./auth')
const { put } = require('./commerce')
const { ShopError } = require('./database')
const digest = (s) => crypto.createHash('sha256').update(s).digest('hex')

// Queue inside the business transaction. No order contents or codes on the lock screen.
async function queue(tx, email, title, tab) {
  if (!(await tx.one('push_devices', { email }))) return
  const now = Date.now()
  await tx.insert('push_queue', {
    id: crypto.randomUUID(),
    email,
    title,
    tab,
    created: now,
    attempts: 0,
    due: now,
  })
}
function subscription(input) {
  const { endpoint, keys } = input || {}
  const fail = () => {
    throw new ShopError(400, 'Đăng ký thông báo không hợp lệ.')
  }
  if (typeof endpoint !== 'string' || endpoint.length > 2048 || !URL.canParse(endpoint)) fail()
  const u = new URL(endpoint)
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    u.hash ||
    u.href !== endpoint ||
    !/^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/.test(
      u.hostname,
    )
  )
    fail()
  if (
    typeof keys?.auth !== 'string' ||
    typeof keys.p256dh !== 'string' ||
    !/^[\w-]{22}$/.test(keys.auth) ||
    !/^[\w-]{87}$/.test(keys.p256dh)
  )
    fail()
  const value = { endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } }
  return { id: digest(endpoint), value }
}
function install(app, db, env, access, products, send = push.sendNotification) {
  const url = env.APP_URL || env.RENDER_EXTERNAL_URL
  const origin = URL.canParse(url) && new URL(url).protocol === 'https:' ? new URL(url).origin : null
  const enabled = !!origin && env.PROMART_CONFIG_KEY?.length >= 32
  async function vapid() {
    if (!enabled) throw new ShopError(503, 'Cần tên miền HTTPS và khóa cấu hình để bật thông báo.')
    const id = 'webpush-v1'
    let row = await db.one('operations', { id })
    if (!row) {
      const keys = push.generateVAPIDKeys()
      await db.transaction(async (tx) => {
        if (!(await tx.one('operations', { id })))
          await tx.insert('operations', {
            id,
            payload: access.seal(JSON.stringify(keys), id),
            updated: Date.now(),
          })
      })
      row = await db.one('operations', { id })
    }
    return { subject: origin, ...JSON.parse(access.open(row.payload, id)) }
  }
  app.get('/api/push/key', customer, limit(20), async (req, res) => {
    res.json({ key: (await vapid()).publicKey })
  })
  app.post('/api/push', customer, limit(20), async (req, res) => {
    const { id, value } = subscription(req.body.subscription)
    const email = req.email
    if (req.body.action === 'status')
      return res.json({ active: !!(await db.one('push_devices', { id, email, session: req.sessionToken })) })
    if (req.body.action === 'off') {
      await db.remove('push_devices', { id, email })
      return res.json({ active: false })
    }
    if (req.body.action !== 'on') throw new ShopError(400, 'Chọn bật hoặc tắt thông báo.')
    const vapidDetails = await vapid()
    try {
      push.generateRequestDetails(value, 'test', { vapidDetails })
    } catch {
      throw new ShopError(400, 'Khóa thông báo không hợp lệ.')
    }
    await db.transaction(async (tx) => {
      if ((await tx.count('push_devices', { email })) >= 10 && !(await tx.one('push_devices', { id, email })))
        throw new ShopError(400, 'Đã đủ 10 thiết bị.')
      const session = await tx.one('sessions', { token: req.sessionToken, email })
      if (!session || session.expires <= Date.now()) throw new ShopError(401, 'Cần đăng nhập lại.')
      await put(tx, 'push_devices', {
        id,
        email,
        expires: session.expires,
        payload: access.seal(JSON.stringify(value), id),
        session: req.sessionToken,
      })
    })
    res.json({ active: true })
  })
  app.post('/api/watch', customer, limit(20), async (req, res) => {
    const { product, enabled } = req.body,
      email = req.email
    if (!Number.isSafeInteger(product) || typeof enabled !== 'boolean')
      throw new ShopError(400, 'Chọn sản phẩm.')
    const id = product + ':' + email
    if (!enabled) await db.remove('watches', { id })
    else {
      if (!access.ready.mail) throw new ShopError(503, 'Cửa hàng chưa bật gửi email.')
      if (!(await db.one('users', { email }))?.verified)
        throw new ShopError(403, 'Xác minh email trong Tài khoản → Bảo mật trước khi đăng ký.')
      const item = (await products.list()).find((p) => p.id === product)
      if (!item || item.locked || item.stock > 0)
        throw new ShopError(409, 'Sản phẩm đã đổi trạng thái. Vui lòng tải lại.')
      await db.transaction((tx) => put(tx, 'watches', { id, email, product, created: Date.now() }))
    }
    res.json({ enabled })
  })
  async function restock() {
    if (!access.ready.mail) return
    const watches = await db.rows('watches')
    if (!watches.length) return
    try {
      await require('./site').check(db)
    } catch (error) {
      if (error.status === 503) return
      throw error
    }
    const available = new Set(
      (await products.list()).filter((p) => p.stock > 0 && !p.locked).map((p) => p.id),
    )
    for (const w of watches.filter((w) => available.has(w.product)).slice(0, 50)) {
      await db.transaction(async (tx) => {
        const u = await tx.one('users', { email: w.email })
        const p = (await products.list(false, tx)).find((p) => p.id === w.product)
        if (!p || !p.stock || p.locked || !(await tx.remove('watches', { id: w.id, created: w.created })))
          return
        if (!u?.verified || u.blocked) return
        const message =
          p.name +
          ' đã có hàng trở lại. Số lượng có thể thay đổi. ' +
          (origin ? origin + '/?product=' + p.id : 'Mở ProMart để xem gói.')
        await access.enqueue(tx, w.email, 'ProMart · Sản phẩm đã có hàng', message)
        await queue(tx, w.email, 'Gói bạn theo dõi đã có hàng', 'thong-bao')
        await tx.insert('alerts', { id: crypto.randomUUID(), email: w.email, message, created: Date.now() })
      })
    }
  }
  async function deliver() {
    if (!enabled) return
    for (const row of (await db.rows('push_queue')).filter((p) => p.due <= Date.now()).slice(0, 20)) {
      const { id, email, tab, title } = row
      if (!(await db.update('push_queue', { id, due: row.due }, { due: Date.now() + 180000 }))) continue
      let retry = false
      for (const device of await db.rows('push_devices', { email })) {
        const filter = { id: device.id, session: device.session }
        const session = await db.one('sessions', { email, token: device.session })
        if (!session || session.expires <= Date.now()) {
          await db.remove('push_devices', filter)
          continue
        }
        try {
          await send(JSON.parse(access.open(device.payload, device.id)), JSON.stringify({ title, tab, id }), {
            vapidDetails: await vapid(),
            TTL: 3600,
            timeout: 8000,
          })
        } catch (e) {
          if ([404, 410].includes(e.statusCode)) await db.remove('push_devices', filter)
          else retry = true
        }
      }
      if (retry && row.attempts < 3)
        await db.update(
          'push_queue',
          { id },
          { attempts: row.attempts + 1, due: Date.now() + 60000 * 2 ** row.attempts },
        )
      else await db.remove('push_queue', { id })
    }
  }
  let busy = false
  return async () => {
    if (busy) return
    busy = true
    try {
      await restock()
      await deliver()
    } finally {
      busy = false
    }
  }
}
module.exports = { install, queue }

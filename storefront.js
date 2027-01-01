const { randomUUID } = require('node:crypto')
const { ShopError } = require('./database')
const { customer, limit, validEmail } = require('./auth')

const fields = { name: 160, registration: 140, address: 250, email: 254, phone: 25, hours: 100 }
async function profile(db) {
  const row = await db.one('storefront', { id: 1 })
  return Object.fromEntries(Object.keys(fields).map((key) => [key, row?.[key] || '']))
}
function validate(body) {
  const values = {}
  for (const [key, max] of Object.entries(fields)) {
    const value = body[key] ?? ''
    if (typeof value !== 'string' || value.length > max || /[\x00-\x1f]/.test(value))
      throw new ShopError(400, 'Thông tin cửa hàng không hợp lệ hoặc quá dài.')
    values[key] = value.trim()
  }
  if (values.email && (!validEmail(values.email) || !/^[a-z0-9._%+-]+@[a-z0-9.-]+$/i.test(values.email)))
    throw new ShopError(400, 'Kiểm tra email hỗ trợ công khai.')
  if (values.phone && !/^\+?[\d ().-]{7,24}$/.test(values.phone))
    throw new ShopError(400, 'Kiểm tra số điện thoại công khai.')
  return values
}

// Only join conversations for orders in the caller's scope. Author and buyer are never taken from the body.
async function conversations(db, filter) {
  const messages = await db.rows('support_messages', filter)
  return Map.groupBy(
    messages.sort((a, b) => a.created - b.created),
    (message) => message.order_id,
  )
}
function history(messages) {
  return messages.map(({ author, text, created, ticket, stage }) => ({
    author,
    text,
    created,
    ...(ticket ? { ticket, stage } : stage === 'resolved' ? { resolved: true } : {}),
  }))
}
function thread(db, staff) {
  return async (req, res) => {
    const order = await db.one('orders', { id: req.params.id, ...(staff ? {} : { email: req.email }) })
    if (!order) throw new ShopError(404, 'Không tìm thấy đơn hàng.')
    const messages = (await conversations(db, { order_id: order.id, email: order.email })).get(order.id) || []
    res.json(history(messages))
  }
}
function message(db, staff) {
  return async (req, res) => {
    const text = req.body.text
    if (typeof text !== 'string' || !text.trim() || text.length > 1200)
      throw new ShopError(400, 'Vui lòng nhập nội dung từ 1 đến 1.200 ký tự.')
    const order = await db.one('orders', { id: req.params.id, ...(staff ? {} : { email: req.email }) })
    if (!order) throw new ShopError(404, 'Không tìm thấy đơn hàng.')
    await db.transaction(async (tx) => {
      await tx.insert('support_messages', {
        ...(staff && req.body.resolve === true ? { stage: 'resolved' } : {}),
        id: randomUUID(),
        order_id: order.id,
        email: order.email,
        author: staff ? 'shop' : 'buyer',
        text: text.trim(),
        created: Date.now(),
      })
      if (staff)
        await require('./notifications').queue(
          tx,
          order.email,
          'Cửa hàng đã trả lời yêu cầu hỗ trợ',
          'ho-tro',
        )
    })
    res.status(201).json({ ok: true })
  }
}
function installPublic(app, db) {
  app.get('/api/storefront', async (_, res) => res.json(await profile(db)))
  app.get('/api/orders/:id/support', customer, limit(60), thread(db, false))
  app.post('/api/orders/:id/support', customer, limit(10), message(db, false))
}
function installAdmin(app, db) {
  app.get('/api/admin/orders/:id/support', limit(60), thread(db, true))
  app.post('/api/admin/orders/:id/support', limit(30), message(db, true))
  app.post('/api/admin/storefront', async (req, res) => {
    const values = validate(req.body)
    await db.transaction(async (tx) => {
      if (await tx.one('storefront', { id: 1 })) await tx.update('storefront', { id: 1 }, values)
      else await tx.insert('storefront', { id: 1, ...values })
    })
    res.json(values)
  })
}
module.exports = { profile, conversations, history, installPublic, installAdmin }

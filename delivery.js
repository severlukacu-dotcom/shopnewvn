const { createCipheriv, createDecipheriv, createHmac, randomBytes } = require('node:crypto')
const { ShopError } = require('./database')
const { validEmail } = require('./auth')

// Snapshot the delivery destination at checkout, not when the payment arrives.
function recipients(data, item, buyer) {
  const addresses = data.recipients?.[item.id]
  if (item.delivery === 'auto') {
    if (addresses !== undefined) throw new ShopError(409, 'Cách giao hàng đã đổi. Hãy tải lại giỏ hàng.')
    return []
  }
  if (data.recipients === undefined) return Array(item.q).fill(buyer)
  if (!Array.isArray(addresses) || addresses.length !== item.q)
    throw new ShopError(400, 'Mỗi gói nâng cấp cần một email nhận hàng.')
  return addresses.map((value) => {
    const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
    if (!validEmail(email)) throw new ShopError(400, 'Kiểm tra email nhận gói Pro.')
    return email
  })
}

async function delivery(db, secret) {
  const derive = (purpose) =>
    secret?.length >= 32
      ? createHmac('sha256', secret)
          .update('promart:delivery:v1:' + purpose)
          .digest()
      : null
  const key = derive('payload')
  const indexKey = derive('duplicate-check')
  function decrypt(unit) {
    const bytes = Buffer.from(unit.payload)
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(12, 28))
    decipher.setAAD(Buffer.from(unit.product + ':' + unit.id))
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()
  }
  const first = await db.one('delivery_units')
  if (first) {
    try {
      decrypt(first)
    } catch {
      throw new ShopError(503, 'Kiểm tra PROMART_CONFIG_KEY để mở kho giao tự động.')
    }
  }
  async function importUnits(tx, product, input = '') {
    if (!key) throw new ShopError(503, 'Cần PROMART_CONFIG_KEY để mã hóa kho giao tự động.')
    if (typeof input !== 'string') throw new ShopError(400, 'Danh sách nhập kho không hợp lệ.')
    const lines = input
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean)
    if (lines.length > 50 || lines.some((v) => v.length > 1500 || /[\x00-\x1f]/.test(v)))
      throw new ShopError(400, 'Nhập tối đa 50 dòng, mỗi dòng không quá 1.500 ký tự.')
    for (const line of lines) {
      const id = createHmac('sha256', indexKey).update(line).digest('hex')
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(product + ':' + id))
      const bytes = Buffer.concat([cipher.update(line, 'utf8'), cipher.final()])
      const payload = Buffer.concat([iv, cipher.getAuthTag(), bytes])
      try {
        await tx.insert('delivery_units', { id, product, state: 'available', order_id: null, payload })
      } catch (err) {
        if (err.code === 11000 || err.errcode === 1555 || err.errcode === 2067)
          throw new ShopError(409, 'Có dòng trùng trong lô hoặc đã nhập trước đây. Chưa lưu lô này.')
        throw err
      }
    }
    return tx.count('delivery_units', { product, state: 'available' })
  }

  async function move(tx, product, q, orderId, action) {
    const hold = action === 'hold'
    const filter = hold ? { product, state: 'available' } : { product, state: 'held', order_id: orderId }
    const next = { hold: 'held', sell: 'delivered', release: 'available' }[action]
    for (let i = 0; i < q; i++) {
      const row = await tx.one('delivery_units', filter)
      if (
        !row ||
        !(await tx.update(
          'delivery_units',
          { ...filter, id: row.id },
          { state: next, order_id: action === 'release' ? null : orderId },
        ))
      )
        throw new ShopError(409, 'Kho giao tự động đã thay đổi. Vui lòng kiểm tra lại.')
    }
  }

  async function receive(req, res) {
    const id = req.params.id
    const order = await db.one('orders', { id, email: req.email })
    if (!order) throw new ShopError(404, 'Không tìm thấy đơn hàng.')
    const payment = await db.one('payments', { order_id: id, email: req.email, status: 'paid' })
    if (!payment) throw new ShopError(409, 'Chỉ nhận gói Pro sau khi thanh toán được xác nhận.')
    const units = await db.rows('delivery_units', { order_id: id, state: 'delivered' })
    const items = JSON.parse(order.items).map((item) => {
      const { name, months, q } = item
      if (item.delivery === 'auto') {
        const values = units.filter((u) => u.product === item.id).map(decrypt)
        if (values.length !== q) throw new ShopError(409, 'Vui lòng liên hệ cửa hàng để kiểm tra đơn này.')
        return { name, months, delivery: 'auto', values }
      }
      return {
        name,
        months,
        delivery: 'manual',
        emails: item.recipients || [order.email],
        complete: order.state === 'Hoàn tất',
      }
    })
    res.json({ code: payment.code, items })
  }
  return { importUnits, move, receive }
}
module.exports = { delivery, recipients }

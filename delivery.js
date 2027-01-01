const {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} = require('node:crypto')
const { ShopError } = require('./database')
const { validEmail } = require('./auth')

// Snapshot the delivery destination at checkout, not when the payment arrives.
function recipients(data, item, buyer) {
  const addresses = data.recipients?.[item.id]
  if (item.delivery === 'auto') {
    if (addresses !== undefined) throw new ShopError(409, 'Cách giao hàng đã đổi. Hãy tải lại giỏ hàng.')
    return []
  }
  if (item.gemOrder && !Array.isArray(addresses))
    throw new ShopError(400, 'Nhập email tài khoản Duolingo nhận ngọc.')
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
  function encrypt(product, id, line) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(product + ':' + id))
    const bytes = Buffer.concat([cipher.update(line, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), bytes])
  }

  // Check the entire sheet before writing any part of it. The line number
  // refers to the original editor input, including blank lines.
  async function prepareImport(tx, req, sheet) {
    const seen = new Map()
    const rows = (sheet || [req.body]).map((row, i) => {
      const input = row?.units === undefined ? '' : row.units
      const product = sheet ? row?.id : Number(req.params.id)
      const sheetRow = sheet
        ? Number.isInteger(row?.sheetRow) && row.sheetRow >= 2 && row.sheetRow <= 101
          ? row.sheetRow
          : i + 2
        : undefined
      const prefix = sheet ? 'Hàng Excel ' + sheetRow + ' · ' : ''
      if (typeof input !== 'string') throw new ShopError(400, prefix + 'Danh sách nhập kho không hợp lệ.')
      const entries = []
      for (const [index, raw] of input.split(/\r?\n/).entries()) {
        const line = raw.trim()
        if (!line) continue
        if (!indexKey) throw new ShopError(503, 'Cần PROMART_CONFIG_KEY để mã hóa kho giao tự động.')
        if (entries.length >= 50 || line.length > 1500 || /[\x00-\x1f]/.test(line))
          throw new ShopError(400, prefix + 'Nhập tối đa 50 dòng, mỗi dòng không quá 1.500 ký tự.')
        const id = createHmac('sha256', indexKey).update(line).digest('hex')
        const where = prefix + 'Dòng mã ' + (index + 1)
        if (seen.has(id))
          throw new ShopError(
            409,
            where + ' trùng với ' + seen.get(id).where + '. Hãy xóa dòng lặp trong lô.',
          )
        const entry = { id, product, line, where, number: index + 1, sheetRow }
        seen.set(id, entry)
        entries.push(entry)
      }
      return entries
    })
    const ids = [...seen.keys()]
    const existing = new Map()
    for (let i = 0; i < ids.length; i += 500) {
      for (const unit of await tx.matchUnits(ids.slice(i, i + 500))) existing.set(unit.id, unit)
    }
    const repeats = []
    for (const entry of seen.values()) {
      const prior = existing.get(entry.id)
      if (!prior) continue
      const { where, product, number, sheetRow } = entry
      if (prior.state === 'available')
        throw new ShopError(
          409,
          where + ' đang có sẵn trong kho sản phẩm #' + prior.product + '. Bỏ dòng này để tránh cộng trùng.',
        )
      if (prior.state === 'held')
        throw new ShopError(409, where + ' đang được giữ cho đơn chờ thanh toán. Không thể nhập lại.')
      if (prior.state !== 'delivered' || !prior.code || !prior.order_id)
        throw new ShopError(409, where + ' cần đối soát đơn cũ trước khi nhập.')
      if (product !== prior.product)
        throw new ShopError(
          409,
          where + ' đã giao cho sản phẩm #' + prior.product + '. Chỉ có thể nhập lại vào đúng sản phẩm cũ.',
        )
      if (req.role !== 'owner')
        throw new ShopError(403, where + ' đã giao. Chỉ chủ cửa hàng có thể xác nhận nhập lại.')
      repeats.push({ product, line: number, sheetRow, code: prior.code })
    }
    const { reimportToken, ...body } = req.body
    if (repeats.length) {
      // Bind approval to this admin session, exact request and previous sales.
      const sign = (expires) =>
        createHmac('sha256', derive('reimport'))
          .update(JSON.stringify([expires, req.adminSession, req.path, body, repeats]))
          .digest('hex')
      if (reimportToken === undefined) {
        const expires = Date.now() + 300000
        const err = new ShopError(
          409,
          'Có ' + repeats.length + ' dòng đã giao. Xác nhận nhập lại trước khi lưu lô này.',
        )
        err.reimport = { token: expires + '.' + sign(expires), entries: repeats }
        throw err
      }
      const match = typeof reimportToken === 'string' && /^(\d{13})\.([0-9a-f]{64})$/.exec(reimportToken)
      if (
        !match ||
        Number(match[1]) <= Date.now() ||
        !timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(Number(match[1]))))
      )
        throw new ShopError(409, 'Xác nhận đã hết hạn hoặc lô hàng đã thay đổi. Kiểm tra và lưu lại.')
    } else if (reimportToken !== undefined) {
      throw new ShopError(409, 'Kho đã thay đổi. Hãy tải lại trước khi nhập.')
    }

    return async function addUnits(product, index = 0) {
      if (!key) throw new ShopError(503, 'Cần PROMART_CONFIG_KEY để mã hóa kho giao tự động.')
      let reissued = 0
      for (const { id, line } of rows[index]) {
        const prior = existing.get(id)
        try {
          if (prior) {
            // Preserve the paid order's encrypted copy. Only the canonical ID
            // can return to available stock, so concurrent imports cannot clone it.
            const filter = { id, product, state: 'delivered', order_id: prior.order_id }
            const old = await tx.one('delivery_units', filter)
            if (!old) throw new ShopError(409, 'Hàng đã thay đổi. Vui lòng kiểm tra kho.')
            const archive = 'history:' + randomUUID()
            await tx.insert('delivery_units', {
              ...filter,
              id: archive,
              payload: encrypt(product, archive, decrypt(old)),
            })
            if (!(await tx.update('delivery_units', filter, { state: 'available', order_id: null })))
              throw new ShopError(409, 'Kho đã thay đổi. Chưa nhập lại hàng.')
            reissued++
          } else {
            await tx.insert('delivery_units', {
              id,
              product,
              state: 'available',
              order_id: null,
              payload: encrypt(product, id, line),
            })
          }
        } catch (err) {
          if (err.code === 11000 || err.errcode === 1555 || err.errcode === 2067)
            throw new ShopError(409, 'Kho vừa thay đổi. Hãy tải lại và kiểm tra lô hàng.')
          throw err
        }
      }
      if (reissued)
        await tx.insert('audit', {
          id: randomUUID(),
          actor: req.admin,
          action: 'Xác nhận nhập lại ' + reissued + ' dòng đã giao · Sản phẩm #' + product,
          created: Date.now(),
        })
      return tx.count('delivery_units', { product, state: 'available' })
    }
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
      const { name, months, days = 0, q } = item
      if (item.delivery === 'auto') {
        const values = units.filter((u) => u.product === item.id).map(decrypt)
        if (values.length !== q) throw new ShopError(409, 'Vui lòng liên hệ cửa hàng để kiểm tra đơn này.')
        return { name, months, days, delivery: 'auto', values }
      }
      return {
        name,
        months,
        days,
        delivery: 'manual',
        ...(item.gemOrder ? { gemOrder: item.gemOrder } : {}),
        emails: item.recipients || [order.email],
        complete: !!item.deliveredAt || order.state === 'Hoàn tất',
      }
    })
    res.json({ code: payment.code, items })
  }
  return { prepareImport, move, receive }
}
module.exports = { delivery, recipients }

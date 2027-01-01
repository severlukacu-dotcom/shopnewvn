const gemRules = require('./public/gems')
const { ShopError } = require('./database')
const { limit, customer } = require('./auth')
const sharp = require('sharp')
const voucherRules = require('./public/voucher-rules')
function validateVoucher(fn, ...args) {
  try {
    return fn(...args)
  } catch (error) {
    invalid(error.message)
  }
}
const invalid = (message) => {
  throw new ShopError(400, message)
}
const string = (v, max, required = false) => {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim()))
    invalid('Kiểm tra nội dung và độ dài các trường.')
  return v.trim()
}
const code = (text) => {
  const id = string(text, 24, true).toUpperCase()
  if (id.length < 3 || !/^[A-Z0-9_-]+%?$/.test(id))
    invalid('Mã dài 3–24 ký tự gồm chữ không dấu, số, gạch dưới, gạch ngang và có thể kết thúc bằng %.')
  return id
}
async function discount(tx, voucher, subtotal, hold = false, email) {
  if (!voucher) return { amount: subtotal, discount: 0, voucher: null }
  const id = code(voucher),
    v = await tx.one('vouchers', { id }),
    now = Date.now()
  if (!v?.enabled) invalid('Mã giảm giá không tồn tại hoặc đã tắt.')
  if (now < v.starts) invalid('Mã giảm giá chưa đến thời gian sử dụng.')
  if (now >= v.ends) invalid('Mã giảm giá đã hết hạn.')
  if (v.used >= v.capacity) invalid('Mã đã hết lượt hoặc đang được giữ cho đơn khác.')
  if (subtotal < v.minimum) invalid('Mã này áp dụng cho đơn từ ' + v.minimum.toLocaleString('vi-VN') + 'đ.')
  const price = validateVoucher(voucherRules.calculate, v.kind, v.amount, subtotal)
  if (v.welcome) {
    const filter = { email, gift: id }
    if (!email || !(hold ? await tx.update('users', filter, { gift: null }) : await tx.one('users', filter)))
      throw new ShopError(403, 'Mã dành cho tài khoản mới được tặng và chỉ dùng một lần.')
  }
  if (hold && !(await tx.update('vouchers', { id, used: v.used, enabled: 1 }, { used: v.used + 1 })))
    throw new ShopError(409, 'Mã vừa thay đổi.')
  return { ...price, voucher: id }
}
async function catalogStats(db, products) {
  const [orders, reviews] = await Promise.all([db.soldItems(), db.rows('reviews')])
  const sold = new Map()
  const sales = new Map()
  for (const o of orders) {
    const items = JSON.parse(o.items)
    const subtotal = items.reduce((sum, p) => sum + p.price * p.q, 0)
    if (!subtotal || !o.total) continue
    for (const p of items) {
      sold.set(p.id, (sold.get(p.id) || 0) + p.q)
      sales.set(p.id, (sales.get(p.id) || 0) + o.total * ((p.price * p.q) / subtotal))
    }
  }
  // Only the ranking is public. Prorate order discounts across all lines.
  const ranking = new Map(
    products
      .filter((p) => sales.has(p.id))
      .sort((a, b) => sales.get(b.id) - sales.get(a.id) || a.id - b.id)
      .map((p, i) => [p.id, i + 1]),
  )
  const grouped = Map.groupBy(reviews, (r) => r.product)
  return products.map((p) => {
    const votes = grouped.get(p.id) || []
    return {
      ...p,
      sold: sold.get(p.id) || 0,
      rank: ranking.get(p.id) || null,
      votes: votes.length,
      rating: votes.length ? +(votes.reduce((a, b) => a + b.stars, 0) / votes.length).toFixed(1) : null,
    }
  })
}
async function image(value, width) {
  if (!value) return ''
  const bytes = await imageBytes(value, width)
  return 'data:image/webp;base64,' + bytes.toString('base64')
}
async function imageBytes(value, width) {
  if (
    typeof value !== 'string' ||
    value.length > 1500000 ||
    !/^data:image\/(png|jpeg|webp);base64,/.test(value)
  )
    invalid('Chọn ảnh PNG, JPG hoặc WebP dung lượng nhỏ.')
  try {
    const img = sharp(Buffer.from(value.split(',')[1], 'base64'), { limitInputPixels: 16000000 })
    if (!['png', 'jpeg', 'webp'].includes((await img.metadata()).format)) throw Error()
    return await img
      .rotate()
      .resize(width, width, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()
  } catch {
    invalid('Ảnh không hợp lệ hoặc quá lớn.')
  }
}
async function design(db) {
  const row = await db.one('design', { id: 1 })
  return row
    ? { ...row, banners: JSON.parse(row.banners) }
    : { title: 'ProMart', logo: '', color: '#3156ed', messenger: '', zalo: '', banners: [], warning: 3 }
}
async function put(tx, table, values) {
  if (await tx.one(table, { id: values.id })) await tx.update(table, { id: values.id }, values)
  else await tx.insert(table, values)
}
function installPublic(app, db, products) {
  app.get('/api/design', async (req, res) => res.json(await design(db)))
  app.post('/api/discount', customer, limit(30), async (req, res) => {
    const { voucher, cart } = req.body
    if (!cart || typeof cart !== 'object' || Array.isArray(cart)) invalid('Giỏ hàng không hợp lệ.')
    const list = await products.list()
    let subtotal = 0
    for (const [id, q] of Object.entries(cart)) {
      const p = gemRules.line(
        list.find((p) => String(p.id) === id),
        q,
      )
      if (!p || p.locked || p.q > p.stock) invalid('Vui lòng tải lại sản phẩm.')
      subtotal += p.price * p.q
    }
    res.json({ subtotal, ...(await discount(db, code(voucher), subtotal, false, req.email)) })
  })
  app.get('/api/reviews/:id', async (req, res) => {
    const rows = await db.rows('reviews', { product: Number(req.params.id) })
    res.json(
      rows
        .sort((a, b) => b.created - a.created)
        .slice(0, 30)
        .map(({ stars, note, created }) => ({ stars, note, created })),
    )
  })
  app.post('/api/reviews', customer, limit(12), async (req, res) => {
    const { product, stars } = req.body
    const note = string(req.body.note, 400)
    if (!Number.isSafeInteger(product) || !Number.isInteger(stars) || stars < 1 || stars > 5)
      invalid('Chọn từ 1 đến 5 sao.')
    const email = req.email
    const eligible = (await db.soldItems(email)).some((o) =>
      JSON.parse(o.items).some((p) => p.id === product),
    )
    if (!eligible) throw new ShopError(403, 'Chỉ người đã thanh toán gói này mới có thể đánh giá.')
    await db.transaction((tx) =>
      put(tx, 'reviews', { id: product + ':' + email, product, email, stars, note, created: Date.now() }),
    )
    res.json({ ok: true })
  })
  app.post('/api/warranty', customer, limit(6), async (req, res) => {
    const id = string(req.body.id, 64, true),
      email = req.email,
      issue = string(req.body.issue, 1200, true)
    await db.transaction(async (tx) => {
      const order = await tx.one('orders', { id, email })
      if (!order || !['Hoàn tất', 'Đã thanh toán'].includes(order.state))
        throw new ShopError(404, 'Không tìm thấy đơn đã thanh toán.')
      const items = JSON.parse(order.items)
      const p = items.find(
        (item) => item.id === (req.body.product ?? (items.length === 1 ? items[0].id : null)),
      )
      if (!p) invalid('Chọn đúng sản phẩm trong đơn để bảo hành.')
      const previous = (await tx.rows('warranties', { email })).filter((w) => (w.order_id || w.id) === id)
      if (previous.some((w) => w.state !== 'closed' && (w.product == null || w.product === p.id)))
        throw new ShopError(409, 'Sản phẩm đang được xử lý. Hãy gửi thêm thông tin trong mục Hỗ trợ.')
      const ticket = previous.length ? crypto.randomUUID() : id
      await tx.insert('warranties', {
        id: ticket,
        order_id: id,
        product: p.id,
        product_name: p.name,
        email,
        issue,
        created: Date.now(),
        updated: Date.now(),
        reply: '',
        state: 'open',
      })
      await tx.insert('support_messages', {
        id: crypto.randomUUID(),
        email,
        order_id: id,
        author: 'buyer',
        ticket,
        stage: 'open',
        text: 'Bảo hành · ' + p.name + ' · ' + issue,
        created: Date.now(),
      })
    })
    res.json({ ok: true })
  })
  app.post('/api/photo', customer, limit(6), async (req, res) => {
    const photo = await image(req.body.photo, 192)
    await db.update('users', { email: req.email }, { photo })
    res.json({ photo })
  })
}
function installAdmin(app, db) {
  app.post('/api/admin/warranty', async (req, res) => {
    const id = string(req.body.id, 64, true),
      reply = string(req.body.reply, 1200, true),
      state = req.body.state
    if (!['working', 'closed'].includes(state)) invalid('Kiểm tra trạng thái.')
    await db.transaction(async (tx) => {
      const old = await tx.one('warranties', { id })
      if (!old) invalid('Không tìm thấy yêu cầu.')
      if (old.state === 'closed') throw new ShopError(409, 'Yêu cầu đã đóng.')
      await tx.update('warranties', { id }, { reply, state, updated: Date.now() })
      await require('./notifications').queue(tx, old.email, 'Cập nhật yêu cầu bảo hành', 'bao-hanh')
      await tx.insert('support_messages', {
        id: crypto.randomUUID(),
        email: old.email,
        order_id: old.order_id || id,
        ticket: id,
        stage: state,
        author: 'shop',
        text: 'Bảo hành · ' + (old.product_name ? old.product_name + ' · ' : '') + reply,
        created: Date.now(),
      })
    })
    res.json({ ok: true })
  })
  app.post('/api/admin/vouchers', async (req, res) => {
    const { kind, minimum, capacity, starts, ends, enabled } = req.body,
      id = code(req.body.id)
    const amount = validateVoucher(voucherRules.parse, kind, req.body.amount)
    if (
      ![minimum, capacity, starts, ends].every(Number.isSafeInteger) ||
      minimum < 0 ||
      capacity < 1 ||
      starts < 0 ||
      ends > 8640000000000000 ||
      starts >= ends ||
      typeof enabled !== 'boolean'
    )
      invalid('Kiểm tra giá trị, số lượt và thời gian áp dụng.')
    await db.transaction(async (tx) => {
      const old = await tx.one('vouchers', { id })
      const used = old?.used || 0
      const welcome = req.body.welcome ?? !!old?.welcome
      if (typeof welcome !== 'boolean' || (old && welcome !== !!old.welcome))
        invalid('Không thể đổi nhóm nhận của mã đã tạo.')
      if (
        welcome &&
        enabled &&
        (await tx.rows('vouchers', { welcome: 1, enabled: 1 })).some(
          (v) => v.id !== id && starts < v.ends && ends > v.starts,
        )
      )
        invalid('Đã có mã chào mừng trùng thời gian. Hãy tắt mã cũ hoặc đổi lịch.')
      if (capacity < used) invalid('Giới hạn không được thấp hơn số lượt đã dùng hoặc đang giữ.')
      await put(tx, 'vouchers', {
        id,
        kind,
        amount,
        minimum,
        capacity,
        starts,
        ends,
        enabled: +enabled,
        used,
        welcome: +welcome,
      })
    })
    res.json({ ok: true })
  })
  app.post('/api/admin/design', limit(10), async (req, res) => {
    const { color, warning, banners } = req.body
    const title = string(req.body.title, 30, true),
      zalo = string(req.body.zalo, 15),
      messenger = string(req.body.messenger, 80)
    if (
      !/^#[0-9a-f]{6}$/i.test(color) ||
      typeof color !== 'string' ||
      !Number.isInteger(warning) ||
      warning < 0 ||
      warning > 10000 ||
      (zalo && !/^\d{9,15}$/.test(zalo)) ||
      (messenger && !/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(messenger)) ||
      !Array.isArray(banners) ||
      banners.length > 5
    )
      invalid('Kiểm tra màu, liên hệ, ngưỡng tồn kho và số banner.')
    const previous = await design(db)
    const logo = req.body.logo === previous.logo ? previous.logo : await image(req.body.logo, 160)
    const slides = []
    for (const b of banners) {
      if (!b || typeof b !== 'object') invalid('Banner không hợp lệ.')
      const photo = previous.banners.some((x) => x.photo === b.photo) ? b.photo : await image(b.photo, 900)
      const target = string(b.target, 40)
      if (target && !/^(catalog|guide|\d{1,9})$/.test(target)) invalid('Liên kết banner không hợp lệ.')
      slides.push({ title: string(b.title, 54, true), text: string(b.text, 100), target, photo })
    }
    const values = { id: 1, title, color, zalo, messenger, logo, banners: JSON.stringify(slides), warning }
    await db.transaction((tx) => put(tx, 'design', values))
    res.json({ ok: true })
  })
}
module.exports = { installPublic, installAdmin, discount, catalogStats, design, put, image, imageBytes }

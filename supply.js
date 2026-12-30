const planTerm = require('./public/duration')
const { randomUUID } = require('node:crypto')
const { ShopError } = require('./database')
const { limit } = require('./auth')
function invalid(message) {
  throw new ShopError(400, message)
}
async function supplier(tx, id, previous) {
  if (!id) return null
  if (typeof id !== 'string') invalid('Kiểm tra nhà cung cấp.')
  const record = await tx.one('suppliers', { id })
  if (!record || (!record.active && id !== previous)) invalid('Nhà cung cấp không còn hoạt động.')
  return id
}
async function record(tx, product, values, quantity, actor) {
  await tx.insert('purchases', {
    id: randomUUID(),
    product,
    supplier: values.supplier || null,
    cost: values.cost ?? null,
    quantity,
    created: Date.now(),
    actor,
  })
}
function install(app, db, fields, fulfillment) {
  app.post('/api/admin/suppliers', async (req, res) => {
    const { id, version, name, contact, note, active } = req.body
    if (
      typeof active !== 'boolean' ||
      [
        [name, 80],
        [contact, 180],
        [note, 500],
      ].some(([v, len]) => typeof v !== 'string' || v.length > len) ||
      !name.trim()
    )
      invalid('Kiểm tra tên và thông tin liên hệ.')
    const values = { name: name.trim(), contact: contact.trim(), note: note.trim(), active: +active }
    if (id == null) {
      const next = randomUUID()
      await db.insert('suppliers', { id: next, ...values, version: 1 })
      return res.json({ id: next })
    }
    if (
      typeof id !== 'string' ||
      !Number.isSafeInteger(version) ||
      !(await db.update('suppliers', { id, version }, { ...values, version: version + 1 }))
    )
      throw new ShopError(409, 'Hồ sơ đã thay đổi. Tải lại trước khi sửa.')
    res.json({ id })
  })
  app.get('/api/admin/purchases', async (req, res) => {
    res.json((await db.rows('purchases')).sort((a, b) => b.created - a.created).slice(0, 250))
  })
  app.post('/api/admin/import', limit(20), async (req, res) => {
    const { batch, rows } = req.body
    if (
      typeof batch !== 'string' ||
      !/^([a-f0-9-]{36})$/.test(batch) ||
      !Array.isArray(rows) ||
      !rows.length ||
      rows.length > 100
    )
      invalid('Nhập từ 1 đến 100 dòng theo mẫu.')
    try {
      const count = await db.transaction(async (tx) => {
        if (await tx.one('imports', { id: batch }))
          throw new ShopError(409, 'Lô này đã được nhập. Hãy tải lại kho.')
        const addUnits = await fulfillment.prepareImport(tx, req, rows)
        await tx.insert('imports', { id: batch, created: Date.now(), actor: req.admin })
        const existing = await tx.rows('products')
        const byId = new Map(existing.map((p) => [p.id, p]))
        const keys = new Set(existing.map((p) => p.name.trim().toLowerCase() + '/' + planTerm.key(p)))
        const touched = new Set()
        let next = existing.reduce((n, p) => Math.max(n, p.id + 1), 0)
        for (const [i, r] of rows.entries()) {
          try {
            if (!r || typeof r !== 'object') invalid('Dòng trống.')
            const { id, quantity, cost, units = '' } = r
            if (
              !Number.isInteger(quantity) ||
              quantity < 0 ||
              quantity > 1000000 ||
              typeof units !== 'string' ||
              (cost != null && (!Number.isInteger(cost) || cost < 0 || cost > 100000000))
            )
              invalid('Kiểm tra số lượng hoặc giá nhập.')
            const lines = units.split(/\r?\n/).filter((s) => s.trim())
            if (lines.length && lines.length !== quantity) invalid('Số mã giao tự động phải khớp số lượng.')
            let product, values
            if (id != null) {
              if (r.months != null || r.days != null) invalid('Khi cộng kho, để trống hai cột Tháng và Ngày.')
              const p = byId.get(id)
              if (!p || touched.has(id) || !quantity) invalid('ID không có, trùng dòng hoặc số lượng bằng 0.')
              if (r.version !== p.version) throw new ShopError(409, 'Tồn kho vừa thay đổi, hãy mở lại tệp.')
              if ((p.delivery === 'auto') !== !!lines.length)
                invalid('Kho tự động cần mã giao, kho thủ công chỉ nhận số lượng.')
              product = id
              touched.add(id)
              if (r.supplier && r.supplier !== p.supplier)
                invalid('Nguồn hàng khác. Hãy cập nhật và duyệt nguồn trên sản phẩm trước.')
              const stock = lines.length ? await addUnits(id, i) : p.stock + quantity
              if (stock > 1000000) invalid('Vượt số lượng tối đa.')
              values = { stock, cost: cost ?? p.cost ?? null, supplier: await supplier(tx, p.supplier) }
              if (
                !(await tx.update(
                  'products',
                  { id, version: p.version },
                  { ...values, version: p.version + 1 },
                ))
              )
                throw new ShopError(409, 'Hãy tải lại tồn kho.')
            } else {
              product = next++
              values = fields({
                name: r.name,
                desc: r.desc,
                months: r.months ?? 0,
                days: r.days ?? 0,
                category: r.category,
                logo: r.logo || 'package',
                cost,
                price: r.price,
                stock: quantity,
                source: r.source || '',
                license: r.license || '',
                delivery: lines.length ? 'auto' : 'manual',
                active: false,
                locked: false,
                rights: 'pending',
              })
              const unique = values.name.toLowerCase() + '/' + planTerm.key(values)
              if (keys.has(unique)) invalid('Trùng tên và thời hạn. Dùng ID nếu cần cộng kho.')
              keys.add(unique)
              values.supplier = await supplier(tx, r.supplier)
              if (lines.length) values.stock = await addUnits(product, i)
              await tx.insert('products', { ...values, id: product, version: 1, reserved: 0 })
            }
            await record(tx, product, values, quantity, req.admin)
          } catch (e) {
            if (e instanceof ShopError) throw new ShopError(e.status, 'Dòng ' + (i + 2) + ' · ' + e.message)
            throw e
          }
        }
        return rows.length
      })
      res.json({ count })
    } catch (err) {
      if (err.code === 11000) throw new ShopError(409, 'Lô hàng bị trùng hoặc kho vừa thay đổi.')
      throw err
    }
  })
}
module.exports = { install, supplier, record }

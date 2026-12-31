const gemRules = require('./public/gems')
const planTerm = require('./public/duration')
const supply = require('./supply')
const defaults = require('./products')
const { ShopError } = require('./database')

const categories = ['AI', 'Giải trí', 'Thiết kế', 'Công việc', 'Học tập']
const logos = {
  package: 'Gói dịch vụ',
  openai: 'ChatGPT',
  youtube: 'YouTube',
  canva: 'Canva',
  adobelightroom: 'Lightroom',
  spotify: 'Spotify',
  googlegemini: 'Gemini',
  netflix: 'Netflix',
  notion: 'Notion',
  adobephotoshop: 'Photoshop',
  adobepremierepro: 'Premiere Pro',
  figma: 'Figma',
  google: 'Google',
  apple: 'Apple',
  zoom: 'Zoom',
  discord: 'Discord',
  github: 'GitHub',
  dropbox: 'Dropbox',
  grammarly: 'Grammarly',
  duolingo: 'Duolingo',
}

function fields(body, tiers = null) {
  if (tiers !== null) {
    if (
      !gemRules.valid(tiers) ||
      body.delivery !== 'manual' ||
      body.family != null ||
      body.sale_price != null
    )
      throw new ShopError(
        400,
        'Kiểm tra ba mốc giá và thưởng ngọc. Gói nạp theo email không dùng thời hạn hay Flash Sale.',
      )
    tiers = tiers.map(({ price, bonus }) => ({ price, bonus }))
    body = { ...body, price: tiers[0].price, old: tiers[0].price, months: 0, days: 0 }
  }
  const { logo, price, old, months = 0, days = 0, category, active, delivery = 'manual' } = body
  if (!['manual', 'auto'].includes(delivery)) throw new ShopError(400, 'Cách giao hàng không hợp lệ.')
  const { license = '', lead = '' } = body
  if (typeof license !== 'string' || license.length > 800 || typeof lead !== 'string' || lead.length > 100)
    throw new ShopError(400, 'Kiểm tra điều kiện sử dụng và thời gian giao hàng.')
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const desc = typeof body.desc === 'string' ? body.desc.trim() : ''
  if (!name || name.length > 80 || !desc || desc.length > 1000)
    throw new ShopError(400, 'Nhập tên tối đa 80 ký tự và mô tả tối đa 1.000 ký tự.')
  if (
    typeof logo !== 'string' ||
    !Object.hasOwn(logos, logo) ||
    !categories.includes(category) ||
    typeof active !== 'boolean'
  )
    throw new ShopError(400, 'Kiểm tra danh mục, biểu tượng và trạng thái sản phẩm.')
  if (!tiers && !planTerm.valid({ months, days }))
    throw new ShopError(
      400,
      'Nhập số tháng (0–120) và số ngày (0–366) bằng số nguyên. Thời hạn tối thiểu là 1 ngày.',
    )
  if (
    !Number.isInteger(price) ||
    price < 2000 ||
    price > 100000000 ||
    (old != null && (!Number.isInteger(old) || old < price || old > 100000000))
  )
    throw new ShopError(400, 'Giá bán từ 2.000đ đến 100.000.000đ. Giá gốc không được thấp hơn giá bán.')
  if (
    !Number.isSafeInteger(body.stock) ||
    body.stock < 0 ||
    body.stock > 1000000 ||
    typeof body.locked !== 'boolean'
  )
    throw new ShopError(400, 'Nhập số lượng nguyên từ 0 đến 1.000.000 và chọn trạng thái khóa.')
  const source = body.source ?? '',
    rights = body.rights ?? 'legacy'
  const {
    cost = null,
    valid_to = null,
    family = null,
    sale_price = null,
    sale_start = null,
    sale_end = null,
  } = body
  if (
    (cost !== null && (!Number.isInteger(cost) || cost < 0 || cost > 100000000)) ||
    typeof source !== 'string' ||
    source.length > 400 ||
    !['legacy', 'pending', 'approved', 'blocked'].includes(rights) ||
    (rights === 'approved' && (!source.trim() || !license.trim())) ||
    (valid_to !== null && (!Number.isSafeInteger(valid_to) || valid_to < 0 || valid_to > 8640000000000000)) ||
    (family !== null && (!Number.isSafeInteger(family) || family < 0))
  )
    throw new ShopError(400, 'Kiểm tra giá vốn, nguồn cấp và điều kiện phân phối.')
  if (
    sale_price != null &&
    (!Number.isInteger(sale_price) ||
      sale_price < 2000 ||
      sale_price >= price ||
      !Number.isSafeInteger(sale_start) ||
      !Number.isSafeInteger(sale_end) ||
      sale_end <= sale_start ||
      sale_end > 8640000000000000 ||
      sale_start < 0)
  )
    throw new ShopError(400, 'Giá Flash Sale cần thấp hơn giá bán và có thời gian bắt đầu, kết thúc hợp lệ.')
  return {
    ...(tiers ? { gem_config: JSON.stringify(tiers) } : {}),
    cost,
    source: source.trim(),
    rights,
    valid_to,
    family,
    sale_price,
    sale_start: sale_price ? sale_start : null,
    sale_end: sale_price ? sale_end : null,
    name,
    logo,
    price,
    old: old ?? price,
    months,
    days,
    category,
    description: desc,
    license: license.trim(),
    lead: lead.trim(),
    active: +active,
    stock: body.stock,
    delivery,
    locked: +body.locked,
  }
}

async function prepareSpec(value) {
  const reject = (message) => {
    throw new ShopError(400, message)
  }
  const clean = (v, max) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))
      reject('Kiểm tra nội dung mô tả. Mỗi ô cần có nội dung và không vượt quá ' + max + ' ký tự.')
    return v.trim()
  }
  if (value == null) return value
  const { kind } = value
  if (kind === 'text') return { kind, text: clean(value.text, 30000) }
  if (kind === 'table') {
    if (!Array.isArray(value.rows) || !value.rows.length || value.rows.length > 60)
      reject('Bảng cần từ 1 đến 60 dòng.')
    const rows = value.rows.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) reject('Bảng cần hai cột Tính năng và Mô tả.')
      return [clean(pair[0], 150), clean(pair[1], 2000)]
    })
    return { kind, rows }
  }
  if (kind === 'pages') {
    if (!Array.isArray(value.pages) || !value.pages.length || value.pages.length > 5)
      reject('Tài liệu cần từ 1 đến 5 trang.')
    const pages = []
    let size = 0
    for (const source of value.pages) {
      if (typeof source !== 'string' || !source || (size += source.length) > 3000000)
        reject('Tệp quá lớn. Vui lòng giảm dung lượng PDF.')
      pages.push(await require('./commerce').image(source, 1800))
    }
    return { kind, pages }
  }
  reject('Định dạng mô tả không hợp lệ.')
}

async function prepareMedia(input) {
  if (input === undefined) return
  const { images, video } = input || {}
  if (
    typeof video !== 'string' ||
    video.length > 1200 ||
    (video &&
      (!URL.canParse(video) ||
        new URL(video).protocol !== 'https:' ||
        new URL(video).username ||
        new URL(video).password ||
        !/\.(mp4|webm)$/i.test(new URL(video).pathname)))
  )
    throw new ShopError(400, 'Nhập liên kết HTTPS trực tiếp tới video MP4 hoặc WebM.')
  if (images !== undefined && (!Array.isArray(images) || images.length > 3 || images.some((v) => !v)))
    throw new ShopError(400, 'Chọn tối đa 3 ảnh.')
  const result = { video, spec: await prepareSpec(input.spec) }
  if (images) {
    const clean = []
    for (const value of images) clean.push(await require('./commerce').image(value, 1200))
    result.images = JSON.stringify(clean)
  }
  return result
}
async function saveMedia(tx, id, media) {
  if (!media) return
  const old = await tx.one('media', { id })
  const images = media.images ?? old?.images ?? '[]'
  // Missing fields preserve a saved description when editing price, stock or photos.
  const spec = media.spec === undefined ? (old?.spec ?? null) : media.spec ? JSON.stringify(media.spec) : null
  const spec_kind = media.spec === undefined ? (old?.spec_kind ?? null) : (media.spec?.kind ?? null)
  if (!media.video && images === '[]' && !spec) await tx.remove('media', { id })
  else
    await require('./commerce').put(tx, 'media', {
      id,
      images,
      count: JSON.parse(images).length,
      video: media.video,
      spec,
      spec_kind,
    })
}
async function catalog(db, fulfillment, initialStock) {
  await db.transaction(async (tx) => {
    const existing = await tx.rows('products')
    if (!existing.length)
      for (const p of defaults)
        await tx.insert('products', {
          id: p.id,
          version: 1,
          reserved: 0,
          ...fields({ ...p, active: true, stock: initialStock, locked: false }),
        })
    // Existing stores keep their product IDs, edits, visibility and stock across redeploys.
    if (!existing.some((p) => p.gem_config)) {
      const id = existing.length ? Math.max(...existing.map((p) => p.id)) + 1 : defaults.length
      const tiers = [
        { price: 20000, bonus: 3000 },
        { price: 30000, bonus: 6500 },
        { price: 40000, bonus: 6500 },
      ]
      await tx.insert('products', {
        id,
        version: 1,
        reserved: 0,
        ...fields(
          {
            name: 'Ngọc Duolingo',
            logo: 'duolingo',
            category: 'Học tập',
            delivery: 'manual',
            desc: 'Chọn gói hoặc nhập từ 40.000 đến 100.000 ngọc. Xem số ngọc tặng và tổng nhận trước khi đặt.',
            lead: 'Shop xác nhận và nạp thủ công theo email Duolingo.',
            license:
              'Một lần nạp cho một tài khoản. Kiểm tra đúng email Duolingo trước khi thanh toán. Không cung cấp mật khẩu hay OTP.',
            active: true,
            stock: 0,
            locked: false,
            rights: 'pending',
          },
          tiers,
        ),
      })
    }
  })
  async function checkFamily(tx, values, id) {
    if (values.family === null) return
    const root = await tx.one('products', { id: values.family })
    if (
      !root ||
      root.gem_config ||
      root.family != null ||
      root.id === id ||
      planTerm.same(root, values) ||
      (await tx.rows('products', { family: root.id })).some((p) => p.id !== id && planTerm.same(p, values))
    )
      throw new ShopError(400, 'Chọn sản phẩm gốc và thời hạn chưa có trong nhóm.')
  }
  async function list(admin = false, tx = db) {
    const items = await tx.rows('products', admin ? {} : { active: 1 })
    const now = Date.now()
    return items
      .sort((a, b) => a.id - b.id)
      .map(
        ({
          description,
          gem_config,
          active,
          locked,
          version,
          reserved,
          cost,
          supplier,
          source,
          rights,
          valid_to,
          sale_price,
          sale_start,
          sale_end,
          ...p
        }) => {
          const blocked = ['blocked', 'pending'].includes(rights) || (valid_to != null && valid_to <= now)
          const sale = sale_price && sale_start <= now && now < sale_end
          return {
            ...p,
            ...(gem_config ? { gemTiers: JSON.parse(gem_config) } : {}),
            days: p.days ?? 0,
            delivery: p.delivery || 'manual',
            license: p.license || '',
            lead: p.lead || '',
            desc: description,
            locked: !!locked || (!admin && blocked),
            ...(admin
              ? {
                  cost,
                  supplier: supplier || null,
                  source: source || '',
                  rights: rights || 'legacy',
                  valid_to,
                  sale_price,
                  sale_start,
                  sale_end,
                  blocked,
                }
              : {
                  ...(sale ? { price: sale_price, old: p.price, saleEnd: sale_end } : {}),
                  ...(sale_price && sale_start > now ? { saleStart: sale_start } : {}),
                  approved: rights === 'approved' && !blocked,
                }),
            ...(admin ? { active: !!active, version, reserved } : {}),
          }
        },
      )
  }
  // Available stock excludes units held by pending bank orders. Admin edits only the available count.
  async function adjust(tx, items, action, orderId) {
    for (const { id, q, delivery = 'manual' } of items) {
      const product = await tx.one('products', { id })
      if (!product) throw new ShopError(409, 'Sản phẩm không còn tồn tại.')
      let { stock, reserved, version } = product
      if (action === 'hold') {
        if (
          !product.active ||
          product.locked ||
          ['pending', 'blocked'].includes(product.rights) ||
          (product.valid_to != null && product.valid_to <= Date.now())
        )
          throw new ShopError(409, product.name + ' đang tạm ngừng bán.')
        if (stock < q) throw new ShopError(409, product.name + ' chỉ còn ' + stock + ' sản phẩm.')
        stock -= q
        reserved += q
      } else {
        if (reserved < q) throw new Error('Invalid stock reservation')
        reserved -= q
        if (action === 'release') stock += q
      }
      if (delivery === 'auto') await fulfillment.move(tx, id, q, orderId, action)
      const changed = await tx.update('products', { id, version }, { stock, reserved, version: version + 1 })
      if (!changed) throw new ShopError(409, 'Tồn kho đã thay đổi. Vui lòng thử lại.')
    }
  }
  function install(app) {
    supply.install(app, db, fields, fulfillment)
    app.get('/api/admin/products/:id', async (req, res) => {
      const id = Number(req.params.id)
      if (!Number.isSafeInteger(id) || !(await db.one('products', { id })))
        throw new ShopError(404, 'Không tìm thấy sản phẩm.')
      const m = await db.one('media', { id })
      res.json({ spec: m?.spec ? JSON.parse(m.spec) : null })
    })
    app.post('/api/admin/products', async (req, res) => {
      const media = await prepareMedia(req.body.media)
      const values = fields(req.body)
      if (req.role === 'catalog') values.rights = 'pending'
      if (req.body.rights === 'legacy') values.rights = 'pending'
      try {
        const id = await db.transaction(async (tx) => {
          const next = (await tx.rows('products')).reduce((n, p) => Math.max(n, p.id + 1), 0)
          values.supplier = req.role === 'owner' ? await supply.supplier(tx, req.body.supplier) : null
          await checkFamily(tx, values, next)
          let stock = values.stock
          if (values.delivery === 'auto') {
            const addUnits = await fulfillment.prepareImport(tx, req)
            stock = await addUnits(next)
          }
          await tx.insert('products', { id: next, version: 1, reserved: 0, ...values, stock })
          await saveMedia(tx, next, media)
          await supply.record(tx, next, values, stock, req.admin)
          return next
        })
        res.status(201).json({ id })
      } catch (err) {
        if (err.code === 11000) throw new ShopError(409, 'Danh mục vừa thay đổi. Hãy thử lưu lại.')
        throw err
      }
    })
    app.post('/api/admin/products/:id', async (req, res) => {
      const id = Number(req.params.id)
      const version = req.body.version
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(version))
        throw new ShopError(400, 'Thiếu phiên bản sản phẩm.')
      const media = await prepareMedia(req.body.media)
      const changes = await db.transaction(async (tx) => {
        const current = await tx.one('products', { id, version })
        if (!current) return 0
        const previous = current.delivery || 'manual'
        const values = fields(
          {
            ...current,
            delivery: previous,
            license: current.license || '',
            lead: current.lead || '',
            ...req.body,
          },
          current.gem_config ? (req.body.gemTiers ?? JSON.parse(current.gem_config)) : null,
        )
        if (
          req.role === 'catalog' &&
          (values.rights !== (current.rights || 'legacy') ||
            values.source !== (current.source || '') ||
            values.valid_to !== (current.valid_to ?? null) ||
            values.license !== (current.license || '') ||
            !planTerm.same(values, current) ||
            values.name !== current.name)
        )
          values.rights = 'pending'
        if (current.rights && current.rights !== 'legacy' && values.rights === 'legacy')
          throw new ShopError(400, 'Cần xác minh quyền phân phối.')
        values.supplier = current.supplier || null
        if (req.role === 'owner' && req.body.supplier !== undefined) {
          values.supplier = await supply.supplier(tx, req.body.supplier, current.supplier)
          if (values.supplier !== (current.supplier || null) && values.rights === 'legacy')
            values.rights = 'pending'
        }
        await checkFamily(tx, values, id)
        if (
          (await tx.rows('products', { family: id })).some(
            (p) => values.family != null || planTerm.same(p, values),
          )
        )
          throw new ShopError(400, 'Kiểm tra thời hạn các biến thể của sản phẩm.')
        if (current.reserved && previous !== values.delivery)
          throw new ShopError(409, 'Sản phẩm đang được giữ cho đơn chờ thanh toán. Chưa thể đổi cách giao.')
        let stock = values.stock
        if (values.delivery === 'auto') {
          const addUnits = await fulfillment.prepareImport(tx, req)
          stock = await addUnits(id)
        }
        await saveMedia(tx, id, media)
        const added = Math.max(0, stock - current.stock)
        if (added && values.supplier) await supply.supplier(tx, values.supplier)
        if (added || values.cost !== (current.cost ?? null) || values.supplier !== (current.supplier || null))
          await supply.record(tx, id, values, added, req.admin)
        if (!(await tx.update('products', { id, version }, { ...values, stock, version: version + 1 })))
          throw new ShopError(409, 'Kho vừa thay đổi. Vui lòng tải lại.')
        return true
      })
      if (!changes) throw new ShopError(409, 'Sản phẩm hoặc tồn kho đã thay đổi. Hãy tải lại trước khi sửa.')
      res.json({ id })
    })
  }
  return { list, adjust, install, logos, categories }
}

module.exports = catalog

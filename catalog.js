const defaults = require('./products')
const { atomic, ShopError } = require('./database')

const categories = ['AI', 'Giải trí', 'Thiết kế', 'Công việc']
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

function fields(body) {
  const { logo, price, old, months, category, active } = body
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
  if (!Number.isInteger(months) || months < 1 || months > 120)
    throw new ShopError(400, 'Thời hạn phải từ 1 đến 120 tháng.')
  if (
    !Number.isInteger(price) ||
    price < 2000 ||
    price > 100000000 ||
    (old != null && (!Number.isInteger(old) || old < price || old > 100000000))
  )
    throw new ShopError(400, 'Giá bán từ 2.000đ đến 100.000.000đ. Giá gốc không được thấp hơn giá bán.')
  return [name, logo, price, old ?? price, months, category, desc, +active]
}

function catalog(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS products(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, logo TEXT NOT NULL,
    price INTEGER NOT NULL, old INTEGER NOT NULL, months INTEGER NOT NULL,
    category TEXT NOT NULL, description TEXT NOT NULL, active INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
  ) STRICT`)
  const insert = db.prepare(`INSERT INTO products(id,name,logo,price,old,months,category,description,active)
    VALUES(?,?,?,?,?,?,?,?,?)`)
  atomic(db, () => {
    if (!db.prepare('SELECT 1 FROM products LIMIT 1').get()) {
      for (const p of defaults) insert.run(p.id, ...fields({ ...p, active: true }))
    }
  })
  const columns = 'id,name,logo,price,old,months,category,description AS "desc"'
  function list(admin = false) {
    return db
      .prepare(
        'SELECT ' +
          columns +
          (admin ? ',active,version FROM products' : ' FROM products WHERE active=1') +
          ' ORDER BY id',
      )
      .all()
  }
  function install(app) {
    app.post('/api/admin/products', (req, res) => {
      const row = insert.run(null, ...fields(req.body))
      res.status(201).json({ id: row.lastInsertRowid })
    })
    app.post('/api/admin/products/:id', (req, res) => {
      const version = req.body.version
      if (!Number.isSafeInteger(version)) throw new ShopError(400, 'Thiếu phiên bản sản phẩm.')
      const result = db
        .prepare(
          `UPDATE products SET name=?,logo=?,price=?,old=?,months=?,category=?,description=?,
        active=?, version=version+1 WHERE id=? AND version=?`,
        )
        .run(...fields(req.body), req.params.id, version)
      if (!result.changes) throw new ShopError(409, 'Sản phẩm đã thay đổi. Hãy tải lại trước khi sửa.')
      res.json({ id: +req.params.id })
    })
  }
  return { list, install, logos, categories }
}

module.exports = catalog

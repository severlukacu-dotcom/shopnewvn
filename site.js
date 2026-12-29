const fs = require('node:fs')
const sharp = require('sharp')
const { ShopError } = require('./database')
const { put, image } = require('./commerce')
const { limit } = require('./auth')
const index = fs.readFileSync(__dirname + '/public/index.html', 'utf8')
const sections = ['hero', 'catalog', 'recent', 'shortcuts']
const defaults = {
  title: 'ProMart – Cửa hàng tài khoản Premium',
  description:
    'Khám phá các gói AI, thiết kế và giải trí tại ProMart. So sánh thời hạn và theo dõi đơn hàng.',
  message: 'Cửa hàng đang bảo trì. Bạn vẫn có thể xem đơn đã mua và liên hệ hỗ trợ trong tài khoản.',
  maintenance: false,
  sections,
  hidden: [],
  columns: 4,
  share: false,
  updated: 0,
}
const esc = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
async function read(db) {
  const row = await db.one('operations', { id: 'site' })
  return row ? { ...defaults, ...JSON.parse(row.payload), updated: row.updated } : defaults
}
async function check(tx) {
  const site = await read(tx)
  if (site.maintenance) throw new ShopError(503, site.message)
}
function site(db, env) {
  const base = env.APP_URL || env.RENDER_EXTERNAL_URL || ''
  const origin = URL.canParse(base) && /^https?:/.test(base) ? new URL(base).origin : ''
  function installPublic(app) {
    app.get(['/', '/index.html'], async (req, res) => {
      const s = await read(db)
      res.set('Cache-Control', 'no-store')
      if (s.maintenance && !/^\d{12}$/.test(req.query.payment || '')) {
        return res.status(503).set('Retry-After', '600')
          .send(`<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Đang bảo trì</title>
    <link rel="stylesheet" href="/style.css"><style>main{width:min(92%,520px);margin:14vh auto;padding:36px;background:white;border:1px solid #dbe3f0;border-radius:20px;text-align:center}p{line-height:1.7;overflow-wrap:anywhere}a{display:block;margin-top:20px;color:#2545ca}</style>
    <main><img width="62" src="/logo.svg" alt=""><h1>Đang bảo trì</h1><p>${esc(s.message)}</p><a href="/tai-khoan#don-hang">Đơn hàng và hỗ trợ</a><a href="/chinh-sach#lien-he">Liên hệ cửa hàng</a></main></html>`)
      }
      const title = esc(s.title),
        desc = esc(s.description),
        photo = esc(origin + '/chia-se.jpg?v=' + s.updated)
      const head = `<title>${title}</title>
   <meta name="description" content="${desc}"><meta property="og:type" content="website">
   <meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
   <meta property="og:image" content="${photo}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
   <meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${photo}">
   ${origin ? '<link rel="canonical" href="' + esc(origin) + '/"><meta property="og:url" content="' + esc(origin) + '/">' : ''}`
      res.send(
        index
          .replace(/<title>.*?<\/title>/, () => head)
          .replace(
            'id="store"',
            `id="store" data-sections="${s.sections.join(',')}" data-off="${s.hidden.join(',')}" style="--columns:${s.columns}"`,
          ),
      )
    })
    app.get('/chia-se.jpg', async (req, res) => {
      const existing = await db.one('operations', { id: 'share' })
      const jpg = existing?.payload
        ? Buffer.from(existing.payload, 'base64')
        : await sharp(__dirname + '/public/logo.svg', { density: 900 })
            .resize(1200, 630, { fit: 'contain', background: '#f3f7ff' })
            .flatten({ background: '#f3f7ff' })
            .jpeg()
            .toBuffer()
      res.type('jpeg').send(jpg)
    })
    app.get('/excel-reader.js', (_, res) =>
      res.sendFile(__dirname + '/node_modules/read-excel-file/bundle/read-excel-file.min.js'),
    )
  }
  function guard(app) {
    app.post('/api/discount', async (req, res, next) => {
      await check(db)
      next()
    })
  }
  function installAdmin(app) {
    app.post('/api/admin/site', limit(15), async (req, res) => {
      const {
        title,
        description,
        message,
        maintenance,
        columns,
        hidden,
        sections: order,
        shareImage,
        updated,
      } = req.body
      if (
        [
          [title, 100],
          [description, 300],
          [message, 400],
        ].some(([v, max]) => typeof v !== 'string' || !v.trim() || v.length > max) ||
        typeof maintenance !== 'boolean' ||
        ![2, 3, 4].includes(columns) ||
        ![order, hidden].every(
          (a) =>
            Array.isArray(a) &&
            a.length <= 4 &&
            a.every((v) => sections.includes(v)) &&
            new Set(a).size === a.length,
        ) ||
        order.length !== 4 ||
        hidden.includes('catalog')
      )
        throw new ShopError(400, 'Kiểm tra tiêu đề, mô tả và bố cục cửa hàng.')
      let photo
      if (shareImage !== undefined) {
        const source = await image(shareImage, 1600)
        photo = source
          ? (
              await sharp(Buffer.from(source.split(',')[1], 'base64'))
                .resize(1200, 630)
                .flatten({ background: '#ffffff' })
                .jpeg({ quality: 88 })
                .toBuffer()
            ).toString('base64')
          : ''
      }
      await db.transaction(async (tx) => {
        const old = await read(tx)
        if (updated !== old.updated) throw new ShopError(409, 'Cấu hình đã thay đổi. Tải lại trước khi lưu.')
        const timestamp = Math.max(Date.now(), updated + 1)
        if (photo !== undefined)
          await put(tx, 'operations', { id: 'share', payload: photo, updated: timestamp })
        const payload = JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          message: message.trim(),
          maintenance,
          columns,
          sections: order,
          hidden,
          share: photo === undefined ? old.share : !!photo,
        })
        await put(tx, 'operations', { id: 'site', payload, updated: timestamp })
      })
      res.json({ ok: true })
    })
  }
  return { installPublic, installAdmin, guard, read: () => read(db) }
}
module.exports = site
module.exports.check = check

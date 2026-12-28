const crypto = require('node:crypto')
const { promisify } = require('node:util')
const { payosConfig } = require('./payments')
const { ShopError } = require('./database')
const { limit } = require('./auth')
const confirmWebhook = require('./payos-confirm')
const derive = promisify(crypto.scrypt)
const keyNames = ['PAYOS_CLIENT_ID', 'PAYOS_API_KEY', 'PAYOS_CHECKSUM_KEY']

// Configuration is write-only over HTTP. Store the encryption key outside SQLite.
function settings(db, initial, env) {
  const demo = env.PROMART_DEMO === 'true'
  const key =
    env.PROMART_CONFIG_KEY?.length >= 32
      ? crypto.createHash('sha256').update(env.PROMART_CONFIG_KEY).digest()
      : null
  db.exec(`CREATE TABLE IF NOT EXISTS payos_settings(
    id INTEGER PRIMARY KEY CHECK(id=1), payload BLOB NOT NULL, updated INTEGER NOT NULL
  ) STRICT`)
  let config = { APP_URL: env.APP_URL || env.RENDER_EXTERNAL_URL || '', enabled: !!initial }
  for (const k of keyNames) config[k] = env[k] || ''
  let gateway = initial
  const saved = db.prepare('SELECT * FROM payos_settings WHERE id=1').get()
  let updated = saved?.updated
  if (saved) {
    if (!key) throw new Error('PROMART_CONFIG_KEY is required to open saved payment settings')
    const bytes = Buffer.from(saved.payload)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(12, 28))
    config = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString())
    gateway = payosConfig(config)
  }
  const current = () => (demo ? null : gateway)
  const enabled = () => !!(current() && config.enabled)
  function info() {
    return {
      demo,
      writable: !!key,
      origin: config.APP_URL,
      enabled: enabled(),
      hasKeys: keyNames.every((k) => !!config[k]),
      updated,
      webhook: config.APP_URL ? config.APP_URL.replace(/\/$/, '') + '/api/payos/webhook' : null,
    }
  }
  async function reauthenticate(req, res, next) {
    const { password } = req.body
    const admin = db.prepare('SELECT salt,hash FROM admins WHERE email=?').get(req.admin)
    if (
      !admin ||
      typeof password !== 'string' ||
      password.length > 128 ||
      !crypto.timingSafeEqual(await derive(password, admin.salt, 64), Buffer.from(admin.hash, 'hex'))
    ) {
      throw new ShopError(403, 'Mật khẩu quản trị chưa đúng.')
    }
    next()
  }
  function install(app) {
    const attempts = limit(8, 300000)
    app.post('/api/admin/payos', attempts, reauthenticate, (req, res) => {
      if (!key) throw new ShopError(503, 'Máy chủ chưa đặt PROMART_CONFIG_KEY.')
      const { origin, enabled: turnOn } = req.body
      if (typeof turnOn !== 'boolean' || (demo && turnOn))
        throw new ShopError(400, 'Bản thử không cho phép nhận thanh toán.')
      if (
        typeof origin !== 'string' ||
        origin.length > 300 ||
        !URL.canParse(origin) ||
        new URL(origin).protocol !== 'https:' ||
        origin.replace(/\/$/, '') !== new URL(origin).origin
      )
        throw new ShopError(400, 'Nhập địa chỉ HTTPS của cửa hàng, không gồm đường dẫn.')
      if (turnOn && /(^|\.)chatgpt\.site$/.test(new URL(origin).hostname))
        throw new ShopError(400, 'Địa chỉ xem thử riêng không nhận được webhook. Cần tên miền công khai.')
      const candidate = { APP_URL: new URL(origin).origin, enabled: turnOn }
      for (const k of keyNames) {
        const value = req.body[k] || config[k]
        if (typeof value !== 'string' || !/^[!-~]{8,512}$/.test(value))
          throw new ShopError(400, 'Cần nhập đủ ba khóa payOS hợp lệ, không có khoảng trắng.')
        candidate[k] = value
      }
      if (
        !demo &&
        keyNames.some((k) => candidate[k] !== config[k]) &&
        db
          .prepare(
            "SELECT 1 FROM payments WHERE method='payos' AND status IN ('creating','pending','review') LIMIT 1",
          )
          .get()
      )
        throw new ShopError(409, 'Hãy xử lý các giao dịch payOS đang chờ trước khi đổi khóa.')
      const nextGateway = payosConfig(candidate)
      if (!nextGateway) throw new ShopError(400, 'Cấu hình chưa hợp lệ.')
      const iv = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(candidate)), cipher.final()])
      const now = Date.now()
      db.prepare('INSERT OR REPLACE INTO payos_settings VALUES(1,?,?)').run(
        Buffer.concat([iv, cipher.getAuthTag(), encrypted]),
        now,
      )
      config = candidate
      gateway = nextGateway
      updated = now
      res.json(info())
    })
    app.post('/api/admin/payos/confirm', attempts, reauthenticate, async (req, res) => {
      if (!current()) throw new ShopError(409, 'Không thể đăng ký webhook cho cấu hình này.')
      try {
        await confirmWebhook(current())
      } catch {
        throw new ShopError(502, 'payOS chưa xác nhận webhook. Kiểm tra lại khóa và tên miền công khai.')
      }
      res.json({ success: true })
    })
  }
  return { current, enabled, info, install, demo }
}
module.exports = settings

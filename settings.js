const crypto = require('node:crypto')
const { promisify } = require('node:util')
const { payosConfig, paymentKeys, keyNames, validKey } = require('./payments')
const { ShopError } = require('./database')
const { limit } = require('./auth')
const confirmWebhook = require('./payos-confirm')
const derive = promisify(crypto.scrypt)

// Configuration is write-only over HTTP. Store the encryption key outside the database.
async function settings(db, initial, env) {
  const demo = env.PROMART_DEMO === 'true'
  const key =
    env.PROMART_CONFIG_KEY?.length >= 32
      ? crypto.createHash('sha256').update(env.PROMART_CONFIG_KEY).digest()
      : null
  let config = { APP_URL: env.APP_URL || env.RENDER_EXTERNAL_URL || '', enabled: !!initial }
  // A channel's three credentials must come from the same source. Never persist
  // environment secrets when an admin toggles payments or changes the public URL.
  const keys = paymentKeys(env)
  const fromEnv = Object.keys(keys).length > 0
  const missing = fromEnv ? keyNames.filter((name) => !validKey(keys[name])) : []
  const buildGateway = (saved) => payosConfig(fromEnv ? { APP_URL: saved.APP_URL, ...keys } : saved)
  let gateway = fromEnv ? buildGateway(config) : initial
  if (fromEnv && gateway) config.enabled = true
  let updated
  async function refresh() {
    const saved = await db.one('payos_settings', { id: 1 })
    if (!saved || saved.updated === updated) return
    if (!key) throw new Error('PROMART_CONFIG_KEY is required to open saved payment settings')
    const bytes = Buffer.from(saved.payload)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(12, 28))
    config = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString())
    gateway = buildGateway(config)
    updated = saved.updated
  }
  await refresh()
  const current = () => (demo ? null : gateway)
  const enabled = () => !!(current() && config.enabled)
  function info() {
    return {
      demo,
      storage: db.name,
      writable: !!key,
      origin: config.APP_URL,
      enabled: enabled(),
      fromEnv,
      missing,
      hasKeys: fromEnv ? missing.length === 0 : keyNames.every((k) => validKey(config[k])),
      updated,
      webhook: config.APP_URL ? config.APP_URL.replace(/\/$/, '') + '/api/payos/webhook' : null,
    }
  }
  async function reauthenticate(req, res, next) {
    const { password } = req.body
    const admin = await db.one('admins', { email: req.admin })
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
    app.post('/api/admin/payos', attempts, reauthenticate, async (req, res) => {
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
      if (fromEnv) {
        if (missing.length) throw new ShopError(409, 'Cần nhập đủ ba biến payOS trên máy chủ.')
        if (keyNames.some((k) => req.body[k]))
          throw new ShopError(409, 'Khóa payOS đang được quản lý bằng biến môi trường.')
        // Preserve any pre-existing admin configuration for an explicit switch back.
        for (const k of keyNames) if (config[k]) candidate[k] = config[k]
      } else {
        for (const k of keyNames) {
          const value = req.body[k] || config[k]
          if (!validKey(value))
            throw new ShopError(400, 'Cần nhập đủ ba khóa payOS hợp lệ, không có khoảng trắng.')
          candidate[k] = value
        }
      }
      const changed = keyNames.some((k) => candidate[k] !== config[k]) || candidate.APP_URL !== config.APP_URL
      const before = updated
      const nextGateway = buildGateway(candidate)
      if (!nextGateway) throw new ShopError(400, 'Cấu hình chưa hợp lệ.')
      const iv = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(candidate)), cipher.final()])
      const now = Math.max(Date.now(), (updated || 0) + 1)
      const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted])
      await db.transaction(async (tx) => {
        const prior = await tx.one('payos_settings', { id: 1 })
        if (prior?.updated !== before) throw new ShopError(409, 'Cấu hình đã thay đổi. Hãy tải lại.')
        if (!demo && changed) {
          for (const status of ['creating', 'pending', 'review']) {
            if (await tx.one('payments', { method: 'payos', status }))
              throw new ShopError(
                409,
                'Hãy xử lý các giao dịch payOS đang chờ trước khi đổi khóa hoặc địa chỉ.',
              )
          }
        }
        if (prior) await tx.update('payos_settings', { id: 1 }, { payload, updated: now })
        else await tx.insert('payos_settings', { id: 1, payload, updated: now })
      })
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
  return { current, enabled, info, install, demo, refresh }
}
module.exports = settings

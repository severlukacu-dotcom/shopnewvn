const { randomBytes, createHash, scrypt, timingSafeEqual } = require('node:crypto')
const derive = require('node:util').promisify(scrypt)
const { rateLimit } = require('express-rate-limit')
const { ShopError } = require('./database')

const { agreement } = require('./policy')
const digest = (value) => createHash('sha256').update(value).digest('hex')

const validEmail = (email) => email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
const legacyAdminEmail = 'admin@promart.test'

async function syncAdmin(db, env) {
  const password = env.PROMART_ADMIN_PASSWORD
  if (!password) return
  if (password.length < 16 || password.length > 128)
    throw new ShopError(400, 'PROMART_ADMIN_PASSWORD phải có từ 16 đến 128 ký tự.')
  const configured = env.PROMART_ADMIN_EMAIL?.trim().toLowerCase()
  if (configured !== undefined && !validEmail(configured))
    throw new ShopError(400, 'PROMART_ADMIN_EMAIL phải là địa chỉ email hợp lệ.')

  await db.transaction(async (tx) => {
    // The first upgrade adopts only the account created by previous releases.
    const owner =
      (await tx.one('admins', { managed: 1 })) || (await tx.one('admins', { email: legacyAdminEmail }))
    const email = configured ?? owner?.email ?? legacyAdminEmail
    if (email !== owner?.email && (await tx.one('admins', { email })))
      throw new ShopError(409, 'PROMART_ADMIN_EMAIL trùng với một tài khoản quản trị khác.')
    const salt = owner?.salt || randomBytes(16).toString('hex')
    const hash = (await derive(password, salt, 64)).toString('hex')
    if (!owner) {
      await tx.insert('admins', { email, salt, hash, managed: 1 })
      return
    }
    const changed = owner.email !== email || owner.hash !== hash
    if (!changed && owner.managed) return
    if (changed) await tx.remove('admin_sessions', { email: owner.email })
    await tx.update('admins', { email: owner.email }, { email, hash, managed: 1 })
  })
}

function limit(count, windowMs = 60000) {
  return rateLimit({
    windowMs,
    limit: count,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Thao tác quá nhanh. Vui lòng thử lại sau.' },
  })
}

function installAuth(app, db, secure) {
  const attempts = limit(12, 5 * 60000)
  for (const admin of [false, true]) {
    const base = admin ? '/api/admin' : '/api'
    const users = admin ? 'admins' : 'users'
    const sessions = admin ? 'admin_sessions' : 'sessions'
    const cookie = admin ? 'admin_sid' : 'sid'
    const maxAge = admin ? 4 * 3600000 : 7 * 86400000
    const cookieOptions = {
      httpOnly: true,
      secure,
      sameSite: admin ? 'strict' : 'lax',
      path: admin ? '/api/admin' : '/',
    }
    const pattern = new RegExp('(?:^|; *)' + cookie + '=([a-f0-9]{64})(?:;|$)')
    const token = (req) => digest(req.headers.cookie?.match(pattern)?.[1] || '')

    app.use(base, async (req, res, next) => {
      if (!pattern.test(req.headers.cookie || '')) return next()
      const session = await db.one(sessions, { token: token(req) })
      if (session && session.expires > Date.now()) {
        if (admin) req.admin = session.email
        else req.email = session.email
      }
      next()
    })
    app.post(base + '/auth', attempts, async (req, res) => {
      const { password, register, invite } = req.body
      const email = String(req.body.email || '')
        .trim()
        .toLowerCase()
      if (
        !validEmail(email) ||
        typeof password !== 'string' ||
        password.length < (admin ? 12 : 8) ||
        password.length > 128
      ) {
        throw new ShopError(400, 'Kiểm tra địa chỉ email và độ dài mật khẩu.')
      }
      const user = await db.one(users, { email })
      const salt = register || !user ? randomBytes(16).toString('hex') : user.salt
      const key = await derive(password, salt, 64)
      const sid = randomBytes(32).toString('hex')
      try {
        await db.transaction(async (tx) => {
          if (register) {
            if (admin) {
              const digestValue = typeof invite === 'string' ? digest(invite.trim()) : ''
              const invitation = await tx.one('admin_invite', { slot: 1, digest: digestValue })
              if (!invitation || invitation.expires <= Date.now())
                throw new ShopError(403, 'Mã tạo tài khoản quản trị không hợp lệ hoặc đã hết hạn.')
              await tx.remove('admin_invite', { slot: 1, digest: digestValue })
            }
            if (user || (await tx.one(users, { email }))) throw new ShopError(409, 'Email đã được đăng ký.')
            await tx.insert(users, {
              email,
              salt,
              hash: key.toString('hex'),
              ...(admin ? {} : agreement(req.body)),
            })
          } else if (
            !user ||
            !timingSafeEqual(key, Buffer.from(user.hash, 'hex')) ||
            !(await tx.one(users, { email, hash: user.hash }))
          ) {
            throw new ShopError(401, 'Email hoặc mật khẩu không chính xác.')
          }
          await tx.remove(sessions, { token: token(req) })
          await tx.cleanSessions(sessions)
          await tx.insert(sessions, { token: digest(sid), email, expires: Date.now() + maxAge })
        })
      } catch (err) {
        if (err.code === 11000) throw new ShopError(409, 'Email đã được đăng ký.')
        throw err
      }
      res.cookie(cookie, sid, { ...cookieOptions, maxAge }).json({ email })
    })
    app.post(base + '/logout', async (req, res) => {
      await db.remove(sessions, { token: token(req) })
      res.clearCookie(cookie, cookieOptions).json({})
    })
  }
}

function customer(req, res, next) {
  if (!req.email) throw new ShopError(401, 'Vui lòng đăng nhập lại.')
  next()
}

module.exports = { installAuth, customer, limit, syncAdmin, validEmail }

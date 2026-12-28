const { randomBytes, createHash, scrypt, timingSafeEqual } = require('node:crypto')
const derive = require('node:util').promisify(scrypt)
const { rateLimit } = require('express-rate-limit')
const { atomic, ShopError } = require('./database')

const digest = (value) => createHash('sha256').update(value).digest('hex')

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

    app.use(base, (req, res, next) => {
      const session = db
        .prepare('SELECT email FROM ' + sessions + ' WHERE token=? AND expires>?')
        .get(token(req), Date.now())
      if (admin) req.admin = session?.email
      else req.email = session?.email
      next()
    })
    app.post(base + '/auth', attempts, async (req, res) => {
      const { password, register, invite } = req.body
      const email = String(req.body.email || '')
        .trim()
        .toLowerCase()
      if (
        !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
        email.length > 254 ||
        typeof password !== 'string' ||
        password.length < (admin ? 12 : 8) ||
        password.length > 128
      ) {
        throw new ShopError(400, 'Kiểm tra địa chỉ email và độ dài mật khẩu.')
      }
      const user = db.prepare('SELECT * FROM ' + users + ' WHERE email=?').get(email)
      const salt = register || !user ? randomBytes(16).toString('hex') : user.salt
      const key = await derive(password, salt, 64)
      const sid = randomBytes(32).toString('hex')
      atomic(db, () => {
        if (register) {
          if (admin) {
            const valid =
              typeof invite === 'string' &&
              db
                .prepare('DELETE FROM admin_invite WHERE digest=? AND expires>?')
                .run(digest(invite.trim()), Date.now()).changes
            if (!valid) throw new ShopError(403, 'Mã tạo tài khoản quản trị không hợp lệ hoặc đã hết hạn.')
          }
          if (
            !db
              .prepare('INSERT OR IGNORE INTO ' + users + ' VALUES(?,?,?)')
              .run(email, salt, key.toString('hex')).changes
          ) {
            throw new ShopError(409, 'Email đã được đăng ký.')
          }
        } else if (!user || !timingSafeEqual(key, Buffer.from(user.hash, 'hex'))) {
          throw new ShopError(401, 'Email hoặc mật khẩu không chính xác.')
        }
        db.prepare('DELETE FROM ' + sessions + ' WHERE token=? OR expires<=?').run(token(req), Date.now())
        db.prepare('INSERT INTO ' + sessions + ' VALUES(?,?,?)').run(digest(sid), email, Date.now() + maxAge)
      })
      res.cookie(cookie, sid, { ...cookieOptions, maxAge }).json({ email })
    })
    app.post(base + '/logout', (req, res) => {
      db.prepare('DELETE FROM ' + sessions + ' WHERE token=?').run(token(req))
      res.clearCookie(cookie, cookieOptions).json({})
    })
  }
}

function customer(req, res, next) {
  if (!req.email) throw new ShopError(401, 'Vui lòng đăng nhập lại.')
  next()
}

module.exports = { installAuth, customer, limit }

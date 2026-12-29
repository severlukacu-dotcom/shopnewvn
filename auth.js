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

function installAuth(app, db, secure, identity) {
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
        if (admin) {
          const staff = await db.one('admins', { email: session.email })
          if (staff && !staff.disabled) {
            req.admin = session.email
            req.adminSession = session.token
            req.role = staff.role || 'owner'
            req.mfa = !!staff.factor
          }
        } else {
          req.email = session.email
          req.sessionToken = session.token
        }
      }
      next()
    })
    if (!admin)
      installCustomerProfile(
        app,
        db,
        { token, name: cookie, options: { ...cookieOptions, maxAge } },
        identity,
      )
    const perAccount = rateLimit({
      windowMs: 10 * 60000,
      limit: 8,
      skipSuccessfulRequests: true,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) =>
        digest(
          String(req.body.email || '')
            .trim()
            .toLowerCase(),
        ),
      message: { error: 'Đăng nhập sai nhiều lần. Vui lòng thử lại sau 10 phút.' },
    })
    app.post(base + '/auth', attempts, perAccount, async (req, res) => {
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
            if (!admin) await require('./offers').welcome(tx, email)
          } else if (
            !user ||
            !timingSafeEqual(key, Buffer.from(user.hash, 'hex')) ||
            !(await tx.one(users, { email, hash: user.hash }))
          ) {
            throw new ShopError(401, 'Email hoặc mật khẩu không chính xác.')
          }
          const info = await identity.login(tx, req, admin, email)
          await tx.remove(sessions, { token: token(req) })
          await tx.cleanSessions(sessions)
          await tx.insert(sessions, { token: digest(sid), email, ...info, expires: Date.now() + maxAge })
        })
      } catch (err) {
        if (err.code === 11000) throw new ShopError(409, 'Email đã được đăng ký.')
        throw err
      }
      res.cookie(cookie, sid, { ...cookieOptions, maxAge }).json({ email })
    })
    app.post(base + '/logout', async (req, res) => {
      if (!admin) await db.remove('push_devices', { session: token(req) })
      await db.remove(sessions, { token: token(req) })
      res.clearCookie(cookie, cookieOptions).json({})
    })
  }
}

function profileFields(user) {
  return {
    email: user.email,
    name: user.display_name || '',
    color: user.avatar || 'blue',
    joined: user.accepted || null,
    passwordChanged: user.password_changed || null,
  }
}

function installCustomerProfile(app, db, cookie, identity) {
  app.get('/api/profile', customer, async (req, res) => {
    const user = await db.one('users', { email: req.email })
    if (!user) throw new ShopError(401, 'Vui lòng đăng nhập lại.')
    res.json(profileFields(user))
  })
  app.post('/api/profile', customer, limit(15), async (req, res) => {
    const { name, color } = req.body
    if (
      typeof name !== 'string' ||
      name.length > 60 ||
      /[\x00-\x1f\x7f<>]/.test(name) ||
      !['blue', 'violet', 'green', 'orange', 'pink'].includes(color)
    )
      throw new ShopError(400, 'Kiểm tra tên hiển thị và màu đại diện.')
    if (name.trim() !== ((await db.one('users', { email: req.email })).display_name || ''))
      await identity.authorizeChange(req, 'profile')
    await db.update('users', { email: req.email }, { display_name: name.trim(), avatar: color })
    res.json(profileFields(await db.one('users', { email: req.email })))
  })
  app.post('/api/profile/password', customer, limit(6, 5 * 60000), async (req, res) => {
    const { current, password } = req.body
    if (
      typeof current !== 'string' ||
      !current ||
      current.length > 128 ||
      typeof password !== 'string' ||
      password.length < 8 ||
      password.length > 128 ||
      password === current
    )
      throw new ShopError(400, 'Mật khẩu mới cần từ 8 đến 128 ký tự và khác mật khẩu hiện tại.')
    const email = req.email
    const user = await db.one('users', { email })
    if (!user || !timingSafeEqual(await derive(current, user.salt, 64), Buffer.from(user.hash, 'hex')))
      throw new ShopError(403, 'Mật khẩu hiện tại chưa đúng.')
    await identity.authorizeChange(req, 'password')
    const salt = randomBytes(16).toString('hex')
    const hash = (await derive(password, salt, 64)).toString('hex')
    const sid = randomBytes(32).toString('hex')
    const now = Date.now()
    await db.transaction(async (tx) => {
      const session = await tx.one('sessions', { email, token: cookie.token(req) })
      if (
        !session ||
        session.expires <= Date.now() ||
        !(await tx.update('users', { email, hash: user.hash }, { hash, salt, password_changed: now }))
      )
        throw new ShopError(401, 'Phiên đã hết hạn. Vui lòng đăng nhập lại.')
      await tx.remove('sessions', { email })
      await tx.remove('push_devices', { email })
      await tx.insert('sessions', {
        token: digest(sid),
        email,
        created: now,
        device: session.device || 'Trình duyệt hiện tại',
        expires: now + cookie.options.maxAge,
      })
    })
    res.cookie(cookie.name, sid, cookie.options).json({ passwordChanged: now })
  })
}

function customer(req, res, next) {
  if (!req.email) throw new ShopError(401, 'Vui lòng đăng nhập lại.')
  next()
}

module.exports = { installAuth, customer, limit, syncAdmin, validEmail }

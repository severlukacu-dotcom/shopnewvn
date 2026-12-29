const crypto = require('node:crypto')
const derive = require('node:util').promisify(crypto.scrypt)
const createProviders = require('./providers')
const { TOTP, Secret } = require('otpauth')
const QRCode = require('qrcode')
const { ShopError } = require('./database')
const { customer, limit, validEmail } = require('./auth')
const { agreement } = require('./policy')
const { put } = require('./commerce')
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex')
const random = () => crypto.randomBytes(32).toString('hex')
const device = (req) => {
  const ua = req.get('user-agent') || ''
  const system =
    ['iPhone', 'iPad', 'Android', 'Windows', 'Macintosh', 'Linux'].find((s) => ua.includes(s)) ||
    'Thiết bị khác'
  const browser = ['Edg', 'Firefox', 'Chrome', 'Safari'].find((s) => ua.includes(s)) || 'Trình duyệt khác'
  return browser + ' · ' + system
}
const checkPassword = async (password, u) =>
  typeof password === 'string' &&
  password.length <= 128 &&
  u &&
  crypto.timingSafeEqual(await derive(password, u.salt, 64), Buffer.from(u.hash, 'hex'))
async function credentials(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  return { salt, hash: (await derive(password, salt, 64)).toString('hex') }
}
const audit = async (db, actor, action) =>
  db.insert('audit', { id: crypto.randomUUID(), actor, action, created: Date.now() })
const fail = (message, status = 400) => {
  throw new ShopError(status, message)
}
function identity(db, env, secure) {
  const key =
    env.PROMART_CONFIG_KEY?.length >= 32
      ? crypto.createHmac('sha256', env.PROMART_CONFIG_KEY).update('promart:admin:totp:v1').digest()
      : crypto.randomBytes(32)
  const tag = (value) => crypto.createHmac('sha256', key).update(value).digest('hex')
  const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 7 * 86400000 }
  const seal = (secret, email) => {
    const iv = crypto.randomBytes(12),
      c = crypto.createCipheriv('aes-256-gcm', key, iv)
    c.setAAD(Buffer.from(email))
    return Buffer.concat([iv, c.update(secret), c.final(), c.getAuthTag()]).toString('base64')
  }
  const open = (text, email) => {
    const raw = Buffer.from(text, 'base64'),
      c = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    c.setAAD(Buffer.from(email))
    c.setAuthTag(raw.subarray(-16))
    return Buffer.concat([c.update(raw.subarray(12, -16)), c.final()]).toString()
  }
  const totp = (email, secret) =>
    new TOTP({ issuer: 'ProMart', label: email, secret: Secret.fromBase32(secret) })
  function step(admin, token) {
    if (typeof token !== 'string' || !/^\d{6}$/.test(token))
      fail('Nhập mã 6 số trong ứng dụng xác thực.', 403)
    const now = Date.now()
    const delta = totp(admin.email, open(admin.factor, admin.factor_binding || admin.email)).validate({
      token,
      timestamp: now,
      window: 1,
    })
    const counter = Math.floor(now / 30000) + delta
    if (delta === null || counter <= (admin.last_step || 0))
      fail('Mã xác thực sai hoặc đã dùng. Chờ mã mới.', 403)
    return counter
  }
  async function authenticate(req) {
    const u = await db.one('admins', { email: req.admin })
    if (!(await checkPassword(req.body.password, u))) fail('Mật khẩu quản trị chưa đúng.', 403)
    if (u.factor) {
      const last_step = step(u, req.body.factor)
      if (
        !(await db.update(
          'admins',
          { email: req.admin, last_step: u.last_step, factor: u.factor },
          { last_step },
        ))
      )
        fail('Hãy sử dụng mã 2FA mới.', 403)
    }
  }
  const providers = createProviders(db, env, { secure, seal, open, tag, authenticate })
  const { ready, send } = providers
  const enqueue = (tx, email, subject, body, id = crypto.randomUUID()) =>
    tx.insert('outbox', { id, email, subject, body, attempts: 0, due: Date.now() })
  async function receipt(tx, p) {
    await require('./notifications').queue(
      tx,
      p.email,
      p.order_id ? 'Đơn hàng đã được xác nhận' : 'Nạp ví thành công',
      p.order_id ? 'don-hang' : 'giao-dich',
    )
    if (ready.mail && (await tx.one('users', { email: p.email }))?.verified)
      await enqueue(
        tx,
        p.email,
        'ProMart · Xác nhận thanh toán #' + p.code,
        'Đã xác nhận ' +
          (p.order_id ? 'đơn hàng' : 'nạp ví') +
          ' #' +
          p.code +
          ' với số tiền ' +
          p.amount.toLocaleString('vi-VN') +
          'đ.' +
          (p.bonus ? ' Thưởng nạp ví ' + p.bonus.toLocaleString('vi-VN') + 'đ.' : '') +
          ' Vào trang tài khoản ProMart để kiểm tra chi tiết. Không cung cấp mật khẩu hay OTP cho bất kỳ ai.',
        'paid-' + p.code,
      )
  }
  let running = false
  async function flush() {
    if (running) return
    await db.cleanSessions('challenges')
    if (!ready.mail) return
    running = true
    try {
      for (const row of (await db.rows('outbox'))
        .filter((r) => r.due <= Date.now() && r.attempts < 8)
        .slice(0, 12)) {
        try {
          await send(row.email, row.subject, row.body, row.id)
          await db.remove('outbox', { id: row.id })
        } catch {
          await db.update(
            'outbox',
            { id: row.id },
            { attempts: row.attempts + 1, due: Date.now() + 60000 * 2 ** row.attempts },
          )
        }
      }
    } finally {
      running = false
    }
  }
  async function login(tx, req, admin, email) {
    const table = admin ? 'admins' : 'users'
    const u = await tx.one(table, { email })
    if (u.disabled || u.blocked) fail('Tài khoản bị khóa. Vui lòng liên hệ cửa hàng.', 403)
    const info = { device: device(req), created: Date.now() }
    const patch = { device: info.device }
    if (admin && u.factor) patch.last_step = step(u, req.body.factor)
    if (admin) await audit(tx, email, 'Đăng nhập · ' + info.device)
    if (u.device && u.device !== info.device) {
      const message =
        'Đăng nhập từ thiết bị khác · ' +
        info.device +
        '. Nếu không phải bạn, hãy đổi mật khẩu và thu hồi phiên lạ.'
      if (admin) await audit(tx, email, message)
      else await tx.insert('alerts', { id: crypto.randomUUID(), email, message, created: info.created })
      if (!admin) await require('./notifications').queue(tx, email, 'Đăng nhập từ thiết bị khác', 'bao-mat')
      if (ready.mail && (admin || u.verified))
        await enqueue(tx, email, 'ProMart · Cảnh báo đăng nhập', message)
    }
    await tx.update(table, { email }, patch)
    return info
  }
  const changes = {
    password: 'đổi mật khẩu',
    profile: 'đổi tên hiển thị',
    enroll: 'thêm Passkey',
    removeKey: 'xóa Passkey',
    linkGoogle: 'liên kết Google',
  }
  const changeID = (req, purpose) => 'account:' + purpose + ':' + tag(req.sessionToken)
  async function authorizeChange(req, purpose) {
    if (!req.email || !req.sessionToken || !Object.hasOwn(changes, purpose)) fail('Cần đăng nhập lại.', 401)
    if (!ready.mail) {
      if (env.NODE_ENV !== 'production' && !['enroll', 'removeKey'].includes(purpose)) return
      fail('Cửa hàng chưa bật xác thực qua email.', 503)
    }
    const id = changeID(req, purpose)
    const otp = req.body.otp
    if (typeof otp !== 'string' || !/^\d{6}$/.test(otp))
      fail('Cần nhập OTP 6 số gửi tới email tài khoản.', 403)
    const ok = await db.transaction(async (tx) => {
      const row = await tx.one('challenges', { id })
      if (!row || row.expires <= Date.now() || row.attempts >= 5) return false
      if (!crypto.timingSafeEqual(Buffer.from(row.secret), Buffer.from(tag(id + otp)))) {
        await tx.update('challenges', { id }, { attempts: row.attempts + 1 })
        return false
      }
      if (!(await tx.remove('challenges', { id, secret: row.secret }))) return false
      await tx.update('users', { email: req.email }, { verified: 1 })
      return true
    })
    if (!ok) fail('OTP sai, đã dùng hoặc hết hạn. Hãy kiểm tra email.', 403)
  }
  function installPublic(app) {
    app.get('/api/member', customer, async (req, res) => {
      const email = req.email,
        u = await db.one('users', { email })
      const sessions = (await db.rows('sessions', { email }))
        .filter((s) => s.expires > Date.now())
        .map((s) => ({
          id: digest(s.token),
          device: s.device,
          created: s.created,
          expires: s.expires,
          current: s.token === req.sessionToken,
        }))
      res.json({
        verified: !!u.verified,
        google: !!u.google_id,
        photo: u.photo,
        seen: u.seen || 0,
        sessions,
        keys: (await db.rows('passkeys', { email })).map(({ id, device, created, last_used }) => ({
          id,
          device,
          created,
          last_used,
        })),
        watches: (await db.rows('watches', { email })).map((w) => w.product),
        alerts: (await db.rows('alerts', { email })).sort((a, b) => b.created - a.created).slice(0, 25),
        cases: await db.rows('warranties', { email }),
        reviews: (await db.rows('reviews', { email })).map(({ product, stars, note }) => ({
          product,
          stars,
          note,
        })),
      })
    })
    app.post('/api/member/seen', customer, async (req, res) => {
      const seen = Date.now()
      await db.update('users', { email: req.email }, { seen })
      res.json({ seen })
    })
    app.post('/api/member/revoke', customer, limit(20), async (req, res) => {
      const email = req.email
      for (const s of await db.rows('sessions', { email }))
        if (s.token !== req.sessionToken && (req.body.id === 'others' || digest(s.token) === req.body.id)) {
          await db.remove('sessions', { email, token: s.token })
          await db.remove('push_devices', { email, session: s.token })
        }
      res.json({ ok: true })
    })
    const destination = (req, request = false) => {
      if (!ready.mail) fail('Cửa hàng chưa bật xác thực qua email.', 503)
      const purpose = req.body.purpose
      if (request && typeof purpose === 'string' && Object.hasOwn(changes, purpose)) {
        if (!req.email || !req.sessionToken) fail('Cần đăng nhập lại.', 401)
        if (!validEmail(req.email) || /[,;<>]/.test(req.email)) fail('Kiểm tra email.')
        return { id: changeID(req, purpose), purpose, email: req.email }
      }
      if (!['reset', 'verify'].includes(purpose)) fail('Yêu cầu không hợp lệ.')
      const email =
        purpose === 'verify'
          ? req.email
          : String(req.body.email || '')
              .trim()
              .toLowerCase()
      if (!email || !validEmail(email) || /[,;<>]/.test(email)) fail('Kiểm tra email.')
      return { id: purpose + ':' + email, purpose, email }
    }
    app.post('/api/otp/request', limit(5, 15 * 60000), async (req, res) => {
      const { id, email, purpose } = destination(req, true)
      const otp = String(crypto.randomInt(100000, 1000000))
      const allowed = await db.transaction(async (tx) => {
        const u = await tx.one('users', { email }),
          old = await tx.one('challenges', { id })
        if (!u || u.blocked || old?.expires > Date.now() + 9 * 60000) return false
        await put(tx, 'challenges', { id, secret: tag(id + otp), expires: Date.now() + 600000, attempts: 0 })
        return true
      })
      res.json({ ok: true })
      if (allowed)
        await send(
          email,
          'ProMart · Mã xác thực',
          'Mã ' +
            (changes[purpose] || (purpose === 'reset' ? 'đặt lại mật khẩu' : 'xác minh email')) +
            ' là ' +
            otp +
            '. Có hiệu lực 10 phút. Không chia sẻ mã này.',
          crypto.randomUUID(),
        ).catch(() => console.warn('OTP delivery failed'))
    })
    app.post('/api/otp/confirm', limit(10, 15 * 60000), async (req, res) => {
      const { id, email, purpose } = destination(req)
      const { otp, password } = req.body
      if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) fail('Nhập OTP 6 số.')
      if (
        purpose === 'reset' &&
        (typeof password !== 'string' || password.length < 8 || password.length > 128)
      )
        fail('Dùng mật khẩu từ 8 đến 128 ký tự.')
      const next = purpose === 'reset' ? await credentials(password) : null
      const result = await db.transaction(async (tx) => {
        const row = await tx.one('challenges', { id })
        if (!row || row.expires <= Date.now() || row.attempts >= 5) return false
        if (!crypto.timingSafeEqual(Buffer.from(tag(id + otp)), Buffer.from(row.secret))) {
          await tx.update('challenges', { id }, { attempts: row.attempts + 1 })
          return false
        }
        await tx.remove('challenges', { id })
        await tx.update(
          'users',
          { email },
          { verified: 1, ...(next ? { ...next, password_changed: Date.now() } : {}) },
        )
        if (next) {
          await tx.remove('sessions', { email })
          await tx.remove('push_devices', { email })
        }
        return true
      })
      if (!result) fail('Mã sai, đã dùng hoặc hết hạn.')
      res.json({ ok: true })
    })
    const google = providers.customerClient
    app.post('/api/google/start', limit(10), async (req, res) => {
      if (req.email) await authorizeChange(req, 'linkGoogle')
      const client = google(),
        state = random(),
        { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync()
      const consent = agreement(req.body)
      const secret = JSON.stringify({
        codeVerifier,
        link: req.email || null,
        session: req.sessionToken,
        consent,
      })
      await db.insert('challenges', { id: 'google:' + digest(state), secret, expires: Date.now() + 600000 })
      res.cookie('google_flow', tag(state), { ...cookie, maxAge: 600000 }).json({
        url: client.generateAuthUrl({
          scope: ['openid', 'email'],
          state,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          prompt: 'select_account',
        }),
      })
    })
    app.get('/api/google/callback', limit(20), async (req, res) => {
      if (typeof req.query.state === 'string' && req.query.state.startsWith('setup-'))
        return providers.finish(req, res)
      try {
        const { state, code } = req.query
        if (
          typeof state !== 'string' ||
          typeof code !== 'string' ||
          !req.headers.cookie?.split(/; */).includes('google_flow=' + tag(state))
        )
          throw Error()
        const id = 'google:' + digest(state),
          row = await db.one('challenges', { id })
        if (!row || row.expires < Date.now() || !(await db.remove('challenges', { id }))) throw Error()
        const { codeVerifier, link, session, consent } = JSON.parse(row.secret)
        if (session !== req.sessionToken) throw Error()
        const client = google(),
          audience = providers.clientId()
        const { tokens } = await client.getToken({ code, codeVerifier })
        const claims = (await client.verifyIdToken({ idToken: tokens.id_token, audience })).getPayload()
        const email = claims.email?.toLowerCase(),
          sub = claims.sub
        if (
          !claims.email_verified ||
          !email ||
          !validEmail(email) ||
          (!email.endsWith('@gmail.com') && !claims.hd) ||
          !sub ||
          link !== (req.email || null) ||
          (link && link !== email)
        )
          throw Error()
        const sid = random(),
          creds = await credentials(random())
        await db.transaction(async (tx) => {
          const existing = await tx.one('users', { google_id: sub }),
            user = await tx.one('users', { email })
          if (existing && existing.email !== email) throw Error()
          if (user) {
            if (user.google_id !== sub && (!link || user.google_id)) throw Error()
            await tx.update('users', { email }, { google_id: sub, verified: 1 })
          } else {
            await tx.insert('users', { email, ...creds, ...consent, google_id: sub, verified: 1 })
            await require('./offers').welcome(tx, email)
          }
          const info = await login(tx, req, false, email)
          if (req.sessionToken) await tx.remove('sessions', { token: req.sessionToken })
          await tx.insert('sessions', {
            email,
            token: digest(sid),
            expires: Date.now() + cookie.maxAge,
            ...info,
          })
        })
        res.clearCookie('google_flow').cookie('sid', sid, cookie).redirect('/tai-khoan')
      } catch {
        res.redirect('/tai-khoan?google=error')
      }
    })
  }
  function installAdmin(app) {
    providers.installAdmin(app)
    app.post('/api/admin/factor', limit(8, 5 * 60000), async (req, res) => {
      if (!ready.mfa) fail('Cần đặt PROMART_CONFIG_KEY trên Render.')
      const email = req.admin,
        id = 'totp:' + email
      const u = await db.one('admins', { email })
      const { action, password, token } = req.body
      if (!(await checkPassword(password, u))) fail('Mật khẩu chưa đúng.', 403)
      if (action === 'prepare' && !u.factor) {
        const raw = new Secret({ size: 20 }).base32
        await db.transaction((tx) =>
          put(tx, 'challenges', { id, secret: seal(raw, email), expires: Date.now() + 300000 }),
        )
        return res.json({
          qr: await QRCode.toDataURL(totp(email, raw).toString(), { width: 256 }),
          secret: raw,
        })
      }
      await db.transaction(async (tx) => {
        const a = await tx.one('admins', { email, hash: u.hash })
        if (!a) fail('Đăng nhập lại.', 401)
        if (action === 'enable' && !a.factor) {
          const row = await tx.one('challenges', { id })
          if (!row || row.expires < Date.now()) fail('Mã QR đã hết hạn.')
          const last_step = step({ ...a, factor: row.secret }, token)
          await tx.update('admins', { email }, { factor: row.secret, factor_binding: email, last_step })
        } else if (action === 'disable' && a.factor) {
          step(a, token)
          await tx.update('admins', { email }, { factor: null, factor_binding: null, last_step: 0 })
        } else fail('Trạng thái đã đổi.')
        await tx.remove('challenges', { id })
        await tx.remove('admin_sessions', { email })
      })
      res.json({ ok: true })
    })
    app.post('/api/admin/block', async (req, res) => {
      const { email, blocked } = req.body
      if (typeof email !== 'string' || typeof blocked !== 'boolean') fail('Kiểm tra tài khoản.')
      await db.transaction(async (tx) => {
        if (!(await tx.update('users', { email }, { blocked: +blocked }))) fail('Tài khoản không tồn tại.')
        if (blocked) await tx.remove('sessions', { email })
      })
      res.json({ ok: true })
    })
    app.post('/api/admin/staff', limit(10), async (req, res) => {
      const { role, password, current } = req.body,
        email = String(req.body.email || '')
          .trim()
          .toLowerCase()
      if (!validEmail(email) || email === req.admin || !['support', 'catalog', 'disabled'].includes(role))
        fail('Kiểm tra email và vai trò nhân viên.')
      if (!(await checkPassword(current, await db.one('admins', { email: req.admin }))))
        fail('Mật khẩu quản trị chưa đúng.', 403)
      await db.transaction(async (tx) => {
        const u = await tx.one('admins', { email })
        if (u && (!u.role || u.managed)) fail('Không thể thay đổi chủ cửa hàng.')
        if (
          !u &&
          (role === 'disabled' ||
            typeof password !== 'string' ||
            password.length < 16 ||
            password.length > 128)
        )
          fail('Mật khẩu mới cần 16–128 ký tự.')
        const values = { role, disabled: +(role === 'disabled') }
        if (!u) await tx.insert('admins', { email, ...values, ...(await credentials(password)) })
        else await tx.update('admins', { email }, values)
        await tx.remove('admin_sessions', { email })
      })
      res.json({ ok: true })
    })
  }
  return {
    providers,
    ready,
    installPublic,
    installAdmin,
    login,
    receipt,
    flush,
    authorizeChange,
    seal,
    open,
    enqueue,
    passkeyHandle: (email) => Buffer.from(tag('passkey:' + email), 'hex'),
  }
}
module.exports = { identity, audit, device }

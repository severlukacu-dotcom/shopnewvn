const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server')
const { randomBytes, createHash } = require('node:crypto')
const { ShopError } = require('./database')
const { customer, limit } = require('./auth')
const { device } = require('./identity')
const digest = (x) => createHash('sha256').update(x).digest('hex')
const random = () => randomBytes(32).toString('hex')
const invalid = () => {
  throw new ShopError(400, 'Passkey không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.')
}
function install(app, db, env, access, secure) {
  const base = env.APP_URL || env.RENDER_EXTERNAL_URL
  const cookie = { httpOnly: true, sameSite: 'strict', secure, path: '/api/passkeys' }
  function expected(req) {
    const origin = req.get('origin')
    const local = env.NODE_ENV !== 'production' && /^http:\/\/localhost(:\d+)?$/.test(origin)
    if (
      !local &&
      (!URL.canParse(base) || new URL(base).protocol !== 'https:' || origin !== new URL(base).origin)
    )
      throw new ShopError(403, 'Hãy mở đúng địa chỉ HTTPS của cửa hàng để sử dụng Passkey.')
    return { expectedOrigin: origin, expectedRPID: new URL(origin).hostname, requireUserVerification: true }
  }
  const binding = (req, mode) => (mode === 'register' ? req.sessionToken : 'login')
  async function begin(req, res, mode, options) {
    const flow = random()
    await db.insert('challenges', {
      id: 'passkey:' + digest(flow),
      secret: JSON.stringify({ mode, session: binding(req, mode), challenge: options.challenge }),
      expires: Date.now() + 180000,
    })
    res.cookie('passkey_flow', flow, { ...cookie, maxAge: 180000 }).json(options)
  }
  async function challenge(req, res, mode) {
    const flow = req.get('cookie')?.match(/(?:^|; *)passkey_flow=([a-f0-9]{64})(?:;|$)/)?.[1]
    if (!flow) invalid()
    const id = 'passkey:' + digest(flow)
    const row = await db.one('challenges', { id })
    if (!row || row.expires <= Date.now() || !(await db.remove('challenges', { id }))) invalid()
    res.clearCookie('passkey_flow', cookie)
    const saved = JSON.parse(row.secret)
    if (saved.mode !== mode || saved.session !== binding(req, mode)) invalid()
    return saved.challenge
  }
  app.post('/api/passkeys/register', customer, limit(8), async (req, res) => {
    const { expectedRPID: rpID } = expected(req)
    const keys = await db.rows('passkeys', { email: req.email })
    if (keys.length >= 10) throw new ShopError(400, 'Đã đủ 10 Passkey. Hãy xóa khóa cũ trước.')
    await access.authorizeChange(req, 'enroll')
    const options = await generateRegistrationOptions({
      rpName: 'ProMart',
      rpID,
      userName: req.email,
      userID: access.passkeyHandle(req.email),
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: keys.map((k) => ({ id: k.id })),
    })
    await begin(req, res, 'register', options)
  })
  app.post('/api/passkeys/save', customer, limit(8), async (req, res) => {
    const params = expected(req)
    const expectedChallenge = await challenge(req, res, 'register')
    const result = await verifyRegistrationResponse({
      ...params,
      expectedChallenge,
      response: req.body.response,
    }).catch(invalid)
    if (!result.verified || !result.registrationInfo) invalid()
    const { id, publicKey, counter } = result.registrationInfo.credential
    await db.transaction(async (tx) => {
      if (
        !(await tx.one('sessions', { token: req.sessionToken, email: req.email })) ||
        (await tx.one('passkeys', { id }))
      )
        invalid()
      await tx.insert('passkeys', {
        id,
        email: req.email,
        public_key: Buffer.from(publicKey).toString('base64url'),
        counter,
        device: device(req),
        created: Date.now(),
      })
    })
    res.json({ ok: true })
  })
  app.post('/api/passkeys/remove', customer, limit(8), async (req, res) => {
    const { id } = req.body
    if (typeof id !== 'string') invalid()
    await access.authorizeChange(req, 'removeKey')
    if (!(await db.remove('passkeys', { id, email: req.email }))) invalid()
    res.json({ ok: true })
  })
  app.post('/api/passkeys/login', limit(15), async (req, res) => {
    const options = await generateAuthenticationOptions({
      rpID: expected(req).expectedRPID,
      userVerification: 'required',
    })
    await begin(req, res, 'login', options)
  })
  app.post('/api/passkeys/verify', limit(15), async (req, res) => {
    const params = expected(req)
    const expectedChallenge = await challenge(req, res, 'login')
    const response = req.body.response
    if (typeof response?.id !== 'string') invalid()
    const key = await db.one('passkeys', { id: response.id })
    if (!key) invalid()
    const { id, counter, email } = key
    const result = await verifyAuthenticationResponse({
      ...params,
      expectedChallenge,
      response,
      credential: { id, counter, publicKey: new Uint8Array(Buffer.from(key.public_key, 'base64url')) },
    }).catch(invalid)
    if (!result.verified) invalid()
    const sid = random(),
      maxAge = 7 * 86400000
    await db.transaction(async (tx) => {
      if (
        !(await tx.update(
          'passkeys',
          { id, email, counter },
          { counter: result.authenticationInfo.newCounter, last_used: Date.now() },
        ))
      )
        invalid()
      const info = await access.login(tx, req, false, email)
      if (req.sessionToken) await tx.remove('sessions', { token: req.sessionToken })
      await tx.insert('sessions', { token: digest(sid), email, ...info, expires: Date.now() + maxAge })
    })
    res.cookie('sid', sid, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge }).json({ email })
  })
}
module.exports = install

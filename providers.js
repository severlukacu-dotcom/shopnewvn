// Only the owner can initiate a connection. Secrets from Render stay in Render.
// Staged OAuth setup is separate from customer login, including its cookie and state.
const crypto = require('node:crypto')
const { OAuth2Client } = require('google-auth-library')
const { ShopError } = require('./database')
const { limit } = require('./auth')
const gmailScope = 'https://www.googleapis.com/auth/gmail.send'
const validAddress = (value) =>
  typeof value === 'string' &&
  value.length <= 254 &&
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value)
const reject = (message, status = 400) => {
  throw new ShopError(status, message)
}
const envValue = (value) => (value && value !== 'UNSET' ? value.trim() : '')
const random = () => crypto.randomBytes(32).toString('hex')
async function resend(config, to, subject, text, id) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + config.key,
      'Content-Type': 'application/json',
      'Idempotency-Key': id,
    },
    body: JSON.stringify({ from: config.from, to: [to], subject, text }),
  })
  if (!response.ok) throw Error('Email delivery failed')
}
function providers(db, env, { seal, open, tag, secure, authenticate }) {
  const appUrl = env.APP_URL || env.RENDER_EXTERNAL_URL || ''
  const callback =
    URL.canParse(appUrl) && new URL(appUrl).protocol === 'https:'
      ? new URL('/api/google/callback', appUrl).href
      : ''
  const writable = env.PROMART_CONFIG_KEY?.length >= 32
  const googleEnv = { id: envValue(env.GOOGLE_CLIENT_ID), secret: envValue(env.GOOGLE_CLIENT_SECRET) }
  const mailEnv = { kind: 'resend', key: envValue(env.RESEND_API_KEY), from: envValue(env.MAIL_FROM) }
  const managedGoogle = !!(googleEnv.id || googleEnv.secret)
  const managedMail = !!(mailEnv.key || mailEnv.from)
  let saved = {},
    version = 0,
    google,
    mail
  const ready = { google: false, mail: false, mfa: writable }
  function configure() {
    google = managedGoogle ? googleEnv : saved.google
    mail = managedMail ? mailEnv : saved.mail
    ready.google = !!(google?.id && google.secret && callback)
    ready.mail = !!(mail?.kind === 'gmail'
      ? ready.google && mail.client === google.id && mail.refresh
      : mail?.key && mail.from)
  }
  configure()
  async function refresh() {
    if (!writable) return
    const row = await db.one('provider_settings', { id: 1 })
    if (!row || row.updated <= version) return
    saved = JSON.parse(open(row.payload, 'providers-v1'))
    version = row.updated
    configure()
  }
  function status() {
    return {
      writable,
      callback,
      managedGoogle,
      managedMail,
      updated: version,
      mailType: ready.mail ? mail.kind : null,
      sender: ready.mail ? mail.from : null,
    }
  }
  const createClient = (credentials = google) =>
    new OAuth2Client(credentials.id, credentials.secret, callback)
  function customerClient() {
    if (!ready.google) reject('Cửa hàng chưa kết nối Google.', 503)
    return createClient()
  }
  async function send(to, subject, text, id) {
    if (!ready.mail || !validAddress(to)) reject('Không thể gửi thư tới địa chỉ này.', 503)
    if (mail.kind !== 'gmail') return resend(mail, to, subject, text, id)
    const client = customerClient()
    return gmailSend(client, mail, to, subject, text)
  }
  async function gmailSend(client, mail, to, subject, text) {
    client.setCredentials({ refresh_token: mail.refresh })
    const encoded = Buffer.from(text)
      .toString('base64')
      .match(/.{1,76}/g)
      .join('\r\n')
    const raw = Buffer.from(
      [
        'From: ' + mail.from,
        'To: ' + to,
        'Subject: =?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        encoded,
      ].join('\r\n'),
    ).toString('base64url')
    await client.request({
      method: 'POST',
      url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      data: { raw },
      timeout: 10000,
      retry: false,
    })
  }
  async function save(flow, patch) {
    await db.transaction(async (tx) => {
      const user = await tx.one('admins', { email: flow.actor })
      const session = await tx.one('admin_sessions', { token: flow.session, email: flow.actor })
      if (
        !session ||
        session.expires <= Date.now() ||
        !user ||
        user.disabled ||
        (user.role || 'owner') !== 'owner'
      )
        reject('Phiên chủ cửa hàng đã hết hạn.', 403)
      const row = await tx.one('provider_settings', { id: 1 })
      if ((row?.updated || 0) !== flow.version) reject('Cấu hình đã thay đổi. Mở lại mục Kết nối.', 409)
      const before = row ? JSON.parse(open(row.payload, 'providers-v1')) : {}
      const update = { ...before, ...patch }
      if (
        Object.hasOwn(patch, 'google') &&
        update.mail?.kind === 'gmail' &&
        update.mail.client !== patch.google?.id
      )
        delete update.mail
      const payload = seal(JSON.stringify(update), 'providers-v1')
      const updated = Math.max(Date.now(), flow.version + 1)
      if (row) await tx.update('provider_settings', { id: 1 }, { payload, updated })
      else await tx.insert('provider_settings', { id: 1, payload, updated })
      await tx.insert('audit', {
        id: crypto.randomUUID(),
        actor: flow.actor,
        created: updated,
        action: 'Kết nối · ' + flow.action,
      })
    })
    await refresh()
  }
  const attributes = { httpOnly: true, secure, sameSite: 'lax', path: '/api/google/callback' }
  function installAdmin(app) {
    app.post('/api/admin/connections', limit(10, 300000), async (req, res) => {
      if (req.role !== 'owner') reject('Chỉ chủ cửa hàng được thay đổi kết nối.', 403)
      if (!writable) reject('Cần cấu hình PROMART_CONFIG_KEY trên Render.', 503)
      const { action } = req.body
      if (!['google', 'gmail', 'resend', 'removeGoogle', 'removeMail'].includes(action))
        reject('Thao tác không hợp lệ.')
      if (['google', 'removeGoogle'].includes(action) ? managedGoogle : managedMail)
        reject('Dịch vụ này được quản lý trên Render. Hãy thay đổi biến môi trường tại đó.', 409)
      const flow = { actor: req.admin, session: req.adminSession, version, action }
      await authenticate(req)
      if (action === 'removeGoogle' || action === 'removeMail') {
        await save(flow, action === 'removeGoogle' ? { google: null } : { mail: null })
        return res.json({ ok: true })
      }
      if (action === 'resend') {
        const { from, key, recipient } = req.body
        if (
          !validAddress(from) ||
          !validAddress(recipient) ||
          /@resend\.dev$/i.test(from) ||
          typeof key !== 'string' ||
          !/^re_[\w-]{12,200}$/.test(key)
        )
          reject('Kiểm tra khóa Resend, địa chỉ gửi thuộc tên miền đã xác minh và địa chỉ nhận thử.')
        const config = { kind: 'resend', key, from }
        try {
          await resend(
            config,
            recipient,
            'ProMart · Kiểm tra email',
            'Chủ cửa hàng vừa thiết lập gửi thư ProMart. Đây là thư kiểm tra, không phải mã OTP.',
            crypto.randomUUID(),
          )
        } catch {
          reject('Resend chưa chấp nhận thư thử. Kiểm tra quyền gửi, hạn mức và tên miền đã xác minh.', 502)
        }
        await save(flow, { mail: config })
        return res.json({ ok: true })
      }
      if (!callback) reject('Máy chủ cần địa chỉ HTTPS công khai.')
      const gmail = action === 'gmail'
      if (gmail && !ready.google) reject('Hãy kết nối Google trước.')
      if (!gmail) {
        const { clientId: id, secret } = req.body
        if (
          typeof id !== 'string' ||
          id.length > 250 ||
          !/^\d+[a-z0-9-]*\.apps\.googleusercontent\.com$/i.test(id) ||
          typeof secret !== 'string' ||
          !/^[-\w.]{12,256}$/.test(secret)
        )
          reject('Kiểm tra Client ID và Client Secret của ứng dụng web Google.')
        flow.google = { id, secret }
      }
      const client = createClient(flow.google)
      const state = 'setup-' + random()
      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync()
      const id = 'provider:' + tag(state)
      await db.insert('challenges', {
        id,
        secret: seal(JSON.stringify({ ...flow, codeVerifier }), id),
        expires: Date.now() + 600000,
      })
      const url = client.generateAuthUrl({
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope: gmail ? ['openid', 'email', gmailScope] : ['openid', 'email'],
        prompt: gmail ? 'consent select_account' : 'select_account',
        access_type: gmail ? 'offline' : 'online',
      })
      res.cookie('provider_flow', tag('browser:' + state), { ...attributes, maxAge: 600000 }).json({ url })
    })
  }
  async function finish(req, res) {
    const { state, code } = req.query
    const redirect = (result) =>
      res.clearCookie('provider_flow', attributes).redirect('/admin#ket-noi-' + result)
    try {
      if (
        !/^setup-[0-9a-f]{64}$/.test(state) ||
        !req.headers.cookie?.split(/; */).includes('provider_flow=' + tag('browser:' + state))
      )
        return redirect('error')
      const id = 'provider:' + tag(state),
        row = await db.one('challenges', { id })
      if (!row || row.expires <= Date.now() || !(await db.remove('challenges', { id })))
        return redirect('expired')
      if (!code || typeof code !== 'string') return redirect('cancel')
      const flow = JSON.parse(open(row.secret, id))
      if (flow.version !== version) return redirect('expired')
      const owner = await db.one('admin_sessions', { email: flow.actor, token: flow.session })
      if (!owner || owner.expires <= Date.now()) return redirect('expired')
      const gmail = flow.action === 'gmail'
      if ((gmail && (managedMail || !ready.google)) || (!gmail && managedGoogle)) return redirect('expired')
      const config = gmail ? google : flow.google
      const client = createClient(config)
      const { tokens } = await client.getToken({ code, codeVerifier: flow.codeVerifier })
      const claims = (
        await client.verifyIdToken({ idToken: tokens.id_token, audience: config.id })
      ).getPayload()
      if (
        !claims?.email_verified ||
        !validAddress(claims.email) ||
        (!claims.email.endsWith('@gmail.com') && !claims.hd)
      )
        return redirect('account')
      if (gmail) {
        if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(gmailScope)) return redirect('scope')
        const sender = { kind: 'gmail', client: config.id, from: claims.email, refresh: tokens.refresh_token }
        try {
          await gmailSend(
            client,
            sender,
            claims.email,
            'ProMart · Kiểm tra email',
            'Chủ cửa hàng vừa kết nối Gmail để gửi thư ProMart. Đây là thư kiểm tra.',
          )
        } catch {
          return redirect('delivery')
        }
        await save(flow, { mail: sender })
      } else await save(flow, { google: config })
      return redirect(gmail ? 'gmail' : 'google')
    } catch {
      return redirect('error')
    }
  }
  async function checkGmail() {
    const client = customerClient()
    client.setCredentials({ refresh_token: mail.refresh })
    const { token } = await client.getAccessToken()
    if (!token) throw Error()
    const info = await client.getTokenInfo(token)
    if (!info.scopes.includes(gmailScope)) throw Error()
  }
  return {
    checkGmail,
    ready,
    refresh,
    status,
    customerClient,
    clientId: () => google?.id,
    send,
    installAdmin,
    finish,
  }
}
module.exports = providers

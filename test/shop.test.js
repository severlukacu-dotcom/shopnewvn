const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const bank = require('../fixtures/bank')
const { openDatabase, sqliteStore, connect } = require('../database')
const invite = require('../admin-setup')
const createApp = require('../server')
const { payosConfig } = require('../payments')

const { version: terms } = require('../policy')
const customer = { terms, email: 'customer@example.org', password: 'long-test-password' }
const topup = (amount = 200000) => ({ terms, kind: 'topup', method: 'payos', amount, key: randomUUID() })
const order = (method = 'wallet') => ({
  terms,
  kind: 'order',
  method,
  cart: { 0: 1 },
  amount: 149000,
  key: randomUUID(),
})

async function shop(t, gateway = bank(), env = {}) {
  const sql = process.env.TEST_MONGO_URI ? null : openDatabase(':memory:')
  const name = 'promart_test_' + randomUUID().replaceAll('-', '')
  const db = sql
    ? sqliteStore(sql)
    : await connect({ MONGODB_URI: process.env.TEST_MONGO_URI, MONGODB_DB: name })
  const app = await createApp(db, gateway, env)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await app.locals.flushAudit()
    await db.close()
    if (!sql) {
      const { MongoClient } = require('mongodb')
      const client = await MongoClient.connect(process.env.TEST_MONGO_URI)
      try {
        await client.db(name).dropDatabase()
      } finally {
        await client.close()
      }
    }
  })
  const url = 'http://127.0.0.1:' + server.address().port + '/api/'
  function browser() {
    let cookie = ''
    return async (path, body, expected = 200) => {
      const res = await fetch(url + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = res.headers.get('content-type')?.startsWith('image/webp')
        ? { bytes: Buffer.from(await res.arrayBuffer()), headers: res.headers }
        : await res.json()
      if (Array.isArray(expected)) assert.ok(expected.includes(res.status))
      else assert.equal(res.status, expected, path + ' ' + JSON.stringify(data).slice(0, 200))
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      return data
    }
  }
  const user = browser()
  await user('auth', { ...customer, register: true })
  return {
    db,
    sql,
    name,
    gateway,
    user,
    browser,
    sweep: app.locals.sweep,
    flushAudit: app.locals.flushAudit,
    url,
  }
}

test('payOS is disabled without full HTTPS configuration, and the wallet cannot be funded by the client', async (t) => {
  assert.equal(
    payosConfig({
      APP_URL: 'http://test.example',
      PAYOS_API_KEY: 'a',
      PAYOS_CLIENT_ID: 'b',
      PAYOS_CHECKSUM_KEY: 'c',
    }),
    null,
  )
  const { user, browser } = await shop(t, null)
  assert.equal((await user('shop')).payos, false)
  await user('payments', topup(), 503)
  await user('payments', order('payos'), 503)
  await user('payments', order(), 409)
  await browser()('wallet', null, 401)
  assert.equal((await user('wallet')).balance, 0)
  await user('logout', {})
  await user('wallet', null, 401)
  await user('auth', customer)
  assert.equal((await user('shop')).email, customer.email)
})

test('validate VND limits, server price, quantities, method and ownership', async (t) => {
  const { user, browser } = await shop(t)
  for (const data of [
    topup(9999),
    topup(10000001),
    topup(10000.5),
    { ...topup(), method: 'wallet' },
    { ...order(), cart: { 9: 1 } },
    { ...order(), cart: { 0: -1 } },
    { ...order(), method: 'free' },
  ]) {
    await user('payments', data, 400)
  }
  await user('payments', { ...order(), amount: 1 }, 409)
  const other = browser()
  await other('auth', { ...customer, email: 'other@example.org', register: true })
  const p = await user('payments', topup())
  await other('payments/' + p.code, null, 404)
  await other('payments/' + p.code + '/cancel', {}, 404)
  assert.equal((await other('wallet')).history.length, 0)
})

test('signed notification is required, repeated delivery credits the wallet only once', async (t) => {
  const { user, gateway, browser } = await shop(t)
  const data = topup(),
    p = await user('payments', data)
  assert.equal(p.status, 'pending')
  assert.match(p.link.qr, /^data:image\/png/)
  assert.equal((await user('payments', data)).code, p.code)
  await user('payments', { ...data, amount: 300000 }, 409)
  const webhook = (body) => browser()('payos/webhook', body)
  const event = await gateway.event(p.code)
  await user('payos/webhook', { ...event, signature: 'invalid' }, 400)
  await user('payos/webhook', await gateway.event(p.code, { currency: 'USD' }), 400)
  await user('payos/webhook', await gateway.event(p.code, { paymentLinkId: 'wrong' }), 400)
  await webhook(await gateway.event(p.code, { code: '01' }))
  await user('payments/' + p.code + '/check?status=PAID', { success: true, amount: 200000 })
  assert.equal((await user('wallet')).balance, 0)
  await Promise.all([webhook(event), webhook(event)])
  const w = await user('wallet')
  assert.equal(w.balance, 200000)
  assert.equal(w.history.length, 1)
  assert.equal(w.history[0].status, 'paid')
  assert.equal((await user('payments/' + p.code)).link, undefined)
})

test('wallet checks balance atomically across competing requests, retry is idempotent', async (t) => {
  const { user, gateway } = await shop(t)
  const p = await user('payments', topup())
  await user('payos/webhook', await gateway.event(p.code))
  const a = order(),
    b = order()
  const results = await Promise.all([user('payments', a, [200, 409]), user('payments', b, [200, 409])])
  assert.equal(results.filter((r) => r.status === 'paid').length, 1)
  assert.match(results.find((r) => r.error).error, /Số dư không đủ/)
  const won = results[0].status === 'paid' ? a : b
  assert.equal((await user('payments', won)).status, 'paid')
  await user('payments', order(), 409)
  assert.equal((await user('wallet')).balance, 51000)
  assert.equal((await user('orders')).length, 1)
})

test('bank purchase reconciles via signed get, never credits wallet, only admin can complete', async (t) => {
  const { user, db, gateway, browser } = await shop(t)
  const admin = browser()
  await user('admin/dashboard', null, 401)
  await admin('admin/auth', { ...customer, register: true }, 403)
  const signup = { ...customer, register: true, invite: await invite(db) }
  await admin('admin/auth', signup)
  await admin('admin/auth', { ...signup, email: 'second@example.org' }, 403)
  await admin('admin/logout', {})
  await admin('admin/dashboard', null, 401)
  await admin('admin/auth', customer)
  const p = await user('payments', order('payos'))
  const finish = 'admin/orders/' + p.orderId + '/complete'
  await admin(finish, {}, 409)
  const link = gateway.links.get(p.code)
  Object.assign(link, { amountPaid: link.amount, amountRemaining: 0, status: 'PAID' })
  const checked = await user('payments/' + p.code + '/check', {})
  assert.equal(checked.status, 'paid')
  assert.equal(checked.balance, 0)
  await user(finish, {}, 401)
  await admin(finish, {})
  await user('payos/webhook', await gateway.event(p.code))
  await admin(finish, {}, 409)
  assert.equal((await user('orders'))[0].state, 'Hoàn tất')
  assert.equal((await admin('admin/dashboard')).transactions.length, 1)
  assert.equal((await user('wallet')).history.length, 0)
})

test('mismatches, partial payments, cancelled, expired and late notifications cannot grant funds', async (t) => {
  const { user, gateway } = await shop(t)
  const p = await user('payments', topup())
  await user('payos/webhook', await gateway.event(p.code, { amount: 1 }))
  assert.equal((await user('payments/' + p.code)).status, 'review')
  const second = await user('payments', topup())
  const link = gateway.links.get(second.code)
  Object.assign(link, { amountPaid: 1, status: 'PAID' })
  assert.equal((await user('payments/' + second.code + '/check', {})).status, 'review')
  const third = await user('payments', topup())
  assert.equal((await user('payments/' + third.code + '/cancel', {})).status, 'cancelled')
  await user('payos/webhook', await gateway.event(third.code))
  assert.equal((await user('payments/' + third.code)).status, 'review')
  const fourth = await user('payments', order('payos'))
  gateway.links.get(fourth.code).status = 'EXPIRED'
  await user('payments/' + fourth.code + '/check', {})
  assert.equal((await user('orders'))[0].state, 'Đã hết hạn')
  assert.equal((await user('wallet')).balance, 0)
})

test('failed link creation leaves no debit, QR, or paid order and a new request can retry', async (t) => {
  const { gateway, user } = await shop(t)
  const requests = gateway.client.paymentRequests
  const original = requests.create
  requests.create = async () => {
    throw new Error('offline')
  }
  const data = order('payos')
  await user('payments', data, 502)
  const failed = await user('payments', data)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.link, undefined)
  requests.create = original
  const retry = await user('payments', order('payos'))
  assert.equal(retry.status, 'pending')
  assert.equal((await user('wallet')).balance, 0)
  assert.equal(
    (await user('orders')).some((o) => o.status === 'paid'),
    false,
  )
})

test('outage during reconciliation preserves pending state and allows a later signed webhook', async (t) => {
  const { gateway, user } = await shop(t)
  const p = await user('payments', topup())
  gateway.client.paymentRequests.get = async () => {
    throw new Error('offline')
  }
  await user('payments/' + p.code + '/check', {}, 502)
  assert.equal((await user('payments/' + p.code)).status, 'pending')
  await user('payos/webhook', await gateway.event(p.code))
  assert.equal((await user('wallet')).balance, 200000)
})

test('an aborted ledger insert rolls back both the order and the charge', async (t) => {
  const { user, gateway, db } = await shop(t)
  const p = await user('payments', topup())
  await user('payos/webhook', await gateway.event(p.code))
  const original = db.transaction
  const failure = t.mock.method(db, 'transaction', (work) =>
    original((tx) =>
      work({
        ...tx,
        insert(table, values) {
          if (table === 'wallet_entries') throw new Error('test ledger failure')
          return tx.insert(table, values)
        },
      }),
    ),
  )
  t.mock.method(console, 'error', () => {})
  const data = order()
  await user('payments', data, 500)
  assert.equal((await user('wallet')).balance, 200000)
  assert.equal((await user('orders')).length, 0)
  failure.mock.restore()
  const result = await user('payments', data)
  assert.equal(result.balance, 51000)
})

test('webhook registration uses the configured origin and verifies the signed sample without posting credit', async (t) => {
  const confirm = require('../payos-confirm')
  await assert.rejects(confirm(null))
  const { user, gateway } = await shop(t)
  const p = await user('payments', topup())
  const event = await gateway.event(p.code, { orderCode: 123 })
  gateway.client.webhooks.confirm = async (url) => {
    assert.equal(url, 'https://test.example/api/payos/webhook')
    await user('payos/webhook', event)
  }
  assert.equal(await confirm(gateway), 'https://test.example/api/payos/webhook')
  assert.equal((await user('wallet')).balance, 0)
})

test('admin manages the live catalog and orders retain their original quote', async (t) => {
  const { db, user, browser } = await shop(t)
  const admin = browser()
  await admin('admin/auth', { ...customer, register: true, invite: await invite(db) })
  const p = {
    name: 'Design Team',
    desc: 'Dùng cho dự án cá nhân',
    category: 'Thiết kế',
    logo: 'figma',
    active: true,
    stock: 4,
    locked: false,
    months: 12,
    price: 80000,
    old: 120000,
  }
  await user('admin/products', p, 401)
  await admin('admin/products', { ...p, price: -1 }, 400)
  await admin('admin/products', { ...p, logo: 'invalid' }, 400)
  const { id } = await admin('admin/products', p, 201)
  const request = { ...order('payos'), cart: { [id]: 1 }, amount: p.price }
  const payment = await user('payments', request)
  await admin('admin/products/' + id, { ...p, version: 2, stock: 3, price: 99000 })
  await admin('admin/products/' + id, { ...p, version: 1, price: 88000 }, 409)
  assert.equal((await user('shop')).products.find((item) => item.id === id).price, 99000)
  await user('payments', { ...request, key: randomUUID() }, 409)
  assert.equal((await user('payments', request)).code, payment.code)
  assert.equal((await user('orders'))[0].items[0].price, 80000)
  await admin('admin/products/' + id, { ...p, version: 3, stock: 3, active: false })
  assert.equal(
    (await user('shop')).products.some((item) => item.id === id),
    false,
  )
  await user('payments', { ...request, key: randomUUID() }, 400)
  assert.equal((await user('payments', request)).code, payment.code)
})

const settingsBody = () => ({
  PAYOS_CLIENT_ID: randomUUID(),
  PAYOS_API_KEY: randomUUID(),
  PAYOS_CHECKSUM_KEY: randomUUID(),
  origin: 'https://shop.example.org',
  password: customer.password,
  enabled: true,
})
test('admin payOS changes require reauthentication and only encrypted values persist', async (t) => {
  const env = { PROMART_CONFIG_KEY: randomUUID() }
  const { db, user, browser } = await shop(t, null, env)
  const admin = browser()
  await admin('admin/auth', { ...customer, register: true, invite: await invite(db) })
  const settings = settingsBody()
  await user('admin/payos', settings, 401)
  await admin('admin/payos', { ...settings, password: 'wrong' }, 403)
  await admin('admin/payos', { ...settings, origin: 'http://shop.example.org' }, 400)
  await admin('admin/payos', { ...settings, PAYOS_CHECKSUM_KEY: '' }, 400)
  const saved = await admin('admin/payos', settings)
  assert.equal(saved.enabled, true)
  assert.equal(saved.webhook, settings.origin + '/api/payos/webhook')
  const customerView = await user('shop')
  const adminView = await admin('admin/dashboard')
  assert.equal(customerView.payos, true)
  const encrypted = Buffer.from((await db.one('payos_settings', { id: 1 })).payload)
  for (const key of [settings.PAYOS_CLIENT_ID, settings.PAYOS_API_KEY, settings.PAYOS_CHECKSUM_KEY]) {
    assert.equal(encrypted.includes(key), false)
    assert.equal(JSON.stringify([saved, customerView, adminView]).includes(key), false)
  }
  const reloaded = await require('../settings')(db, null, env)
  assert.equal(reloaded.current().client.apiKey === settings.PAYOS_API_KEY, true)
  await assert.rejects(() => require('../settings')(db, null, { PROMART_CONFIG_KEY: randomUUID() }))
  await admin('admin/payos', { origin: settings.origin, enabled: false, password: customer.password })
  assert.equal((await user('shop')).payos, false)
  await user('payments', topup(), 503)
})

test('public demo never enables payOS or sends credentials to a payment service', async (t) => {
  const env = { PROMART_ADMIN_PASSWORD: randomUUID(), PROMART_CONFIG_KEY: randomUUID(), PROMART_DEMO: 'true' }
  const { user, browser, gateway } = await shop(t, bank(), env)
  const admin = browser()
  await admin('admin/auth', { email: 'admin@promart.test', password: env.PROMART_ADMIN_PASSWORD })
  const config = { ...settingsBody(), password: env.PROMART_ADMIN_PASSWORD }
  await admin('admin/payos', config, 400)
  const saved = await admin('admin/payos', { ...config, enabled: false })
  assert.ok(saved.demo && saved.hasKeys && !saved.enabled)
  await admin('admin/payos/confirm', { password: config.password }, 409)
  await user('payos/webhook', {}, 503)
  await user('payments', topup(), 503)
  await user('payments', order('payos'), 503)
  assert.equal(gateway.links.size, 0)
  assert.equal((await user('shop')).demo, true)
  assert.equal((await user('shop')).payos, false)
})

async function manage(browser, db) {
  const admin = browser()
  await admin('admin/auth', { ...customer, register: true, invite: await invite(db) })
  const item = async (id = 0) => (await admin('admin/dashboard')).products.find((p) => p.id === id)
  const save = async (p, patch, status = 200) => admin('admin/products/' + p.id, { ...p, ...patch }, status)
  return { admin, item, save }
}

test('locking keeps the product visible, zero and invalid stock block purchases, hidden products stay private', async (t) => {
  const { user, browser, db, gateway } = await shop(t)
  const { item, save } = await manage(browser, db)
  const p = await item()
  for (const stock of [-1, 1.5, '4', 1000001, null]) await save(p, { stock }, 400)
  await save(p, { stock: 2, locked: true })
  const visible = (await user('shop')).products[0]
  assert.ok(visible.locked && visible.stock === 2 && visible.reserved === undefined)
  await user('payments', order('payos'), 409)
  await save(await item(), { locked: false, stock: 0 })
  await user('payments', order('payos'), 409)
  await save(await item(), { stock: 1 })
  await user('payments', { ...order('payos'), cart: { 0: 2 }, amount: 298000 }, 409)
  await save(await item(), { active: false })
  await user('payments', order('payos'), 400)
  assert.equal(gateway.links.size, 0)
})

test('two competing QR requests cannot oversell, retries and signed callbacks are idempotent', async (t) => {
  const { user, browser, db, gateway } = await shop(t)
  const { item, save } = await manage(browser, db)
  await save(await item(), { stock: 1 })
  const before = await item()
  const requests = [order('payos'), order('payos')]
  const results = await Promise.all(requests.map((r) => user('payments', r, [200, 409])))
  const won = results.findIndex((r) => r.status === 'pending')
  assert.equal(results.filter((p) => p.error).length, 1)
  const p = results[won]
  assert.equal((await user('payments', requests[won])).code, p.code)
  await save(before, { stock: 2 }, 409)
  assert.equal((await item()).stock, 0)
  assert.equal((await item()).reserved, 1)
  const event = await gateway.event(p.code)
  await Promise.all([user('payos/webhook', event), user('payos/webhook', event)])
  assert.equal((await item()).stock, 0)
  assert.equal((await item()).reserved, 0)
  assert.equal((await user('orders'))[0].state, 'Đã thanh toán')
})

test('cancelled, expired and failed orders release once, late transfers require review', async (t) => {
  const { user, db, browser, sweep, gateway } = await shop(t)
  const { item, save } = await manage(browser, db)
  await save(await item(), { stock: 1 })
  const p = await user('payments', order('payos'))
  await user('payments/' + p.code + '/cancel', {})
  await user('payments/' + p.code + '/cancel', {})
  assert.equal((await item()).stock, 1)
  await user('payos/webhook', await gateway.event(p.code))
  Object.assign(gateway.links.get(p.code), { status: 'PAID', amountPaid: p.amount, amountRemaining: 0 })
  assert.equal((await user('payments/' + p.code + '/check', {})).status, 'review')
  const next = await user('payments', order('payos'))
  await db.update('payments', { code: next.code }, { created: Date.now() - 1000000 })
  gateway.links.get(next.code).status = 'EXPIRED'
  await sweep()
  await sweep()
  assert.equal((await item()).stock, 1)
  assert.equal((await item()).reserved, 0)
  gateway.client.paymentRequests.create = async () => {
    throw new Error('unavailable')
  }
  await user('payments', order('payos'), 502)
  assert.equal((await item()).stock, 1)
  assert.equal((await item()).reserved, 0)
})

test('wallet order and stock movements roll back together on partial cart failure', async (t) => {
  const { user, db, browser, gateway } = await shop(t)
  const { item, save } = await manage(browser, db)
  await save(await item(1), { stock: 0 })
  const p = await user('payments', topup())
  await user('payos/webhook', await gateway.event(p.code))
  const before = await item()
  await user('payments', { ...order(), amount: 188000, cart: { 0: 1, 1: 1 } }, 409)
  assert.deepEqual(await item(), before)
  assert.equal((await user('wallet')).balance, 200000)
  const data = order()
  await user('payments', data)
  await user('payments', data)
  assert.equal((await item()).stock, before.stock - 1)
  assert.equal((await item()).reserved, 0)
  assert.equal((await user('wallet')).balance, 51000)
})

test('Render production requires persistent storage and starts without invented stock', async (t) => {
  await assert.rejects(connect({ RENDER: 'true', PROMART_DEMO: 'false' }), /MONGODB_URI/)
  const env = {
    NODE_ENV: 'production',
    PROMART_ADMIN_PASSWORD: randomUUID(),
    PROMART_CONFIG_KEY: randomUUID(),
    RENDER_EXTERNAL_URL: 'https://shop.example.org',
  }
  const { browser, user } = await shop(t, null, env)
  const admin = browser()
  await admin('admin/auth', { email: 'admin@promart.test', password: env.PROMART_ADMIN_PASSWORD })
  const shopData = await user('shop')
  assert.ok(!shopData.demo && !shopData.payos && shopData.products.every((p) => p.stock === 0))
  const saved = await admin('admin/payos', { ...settingsBody(), password: env.PROMART_ADMIN_PASSWORD })
  assert.ok(saved.enabled && saved.hasKeys)
  assert.equal((await user('shop')).payos, true)
})

test('Render can rename the original admin and rotate credentials without creating a second account', async (t) => {
  const { db, browser, user } = await shop(t, null)
  const admin = browser()
  const original = { email: 'admin@promart.test', password: randomUUID() }
  await admin('admin/auth', { ...original, register: true, invite: await invite(db) })
  const env = { PROMART_ADMIN_EMAIL: original.email, PROMART_ADMIN_PASSWORD: original.password }
  await createApp(db, null, env)
  assert.equal((await admin('admin/dashboard')).email, original.email)

  const renamed = { email: 'owner@example.org', password: original.password }
  env.PROMART_ADMIN_EMAIL = '  Owner@Example.ORG '
  await createApp(db, null, env)
  await admin('admin/dashboard', null, 401)
  await admin('admin/auth', original, 401)
  await admin('admin/auth', renamed)
  assert.equal((await admin('admin/dashboard')).email, renamed.email)
  assert.equal((await db.rows('admins')).length, 1)
  await createApp(db, null, env)
  assert.equal((await admin('admin/dashboard')).email, renamed.email)

  env.PROMART_ADMIN_PASSWORD = randomUUID()
  await createApp(db, null, env)
  await admin('admin/dashboard', null, 401)
  await admin('admin/auth', renamed, 401)
  await admin('admin/auth', { ...renamed, password: env.PROMART_ADMIN_PASSWORD })
  assert.equal((await admin('admin/dashboard')).email, renamed.email)
  assert.equal((await user('shop')).email, customer.email)
})

test('Render email and password validation protect separately invited admins', async (t) => {
  const env = { PROMART_ADMIN_EMAIL: 'owner@example.net', PROMART_ADMIN_PASSWORD: randomUUID() }
  const { db, browser } = await shop(t, null, env)
  const owner = browser(),
    other = browser()
  await owner('admin/auth', { email: env.PROMART_ADMIN_EMAIL, password: env.PROMART_ADMIN_PASSWORD })
  await other('admin/auth', { ...customer, register: true, invite: await invite(db) })
  for (const email of [' ', 'invalid', customer.email]) {
    await assert.rejects(createApp(db, null, { ...env, PROMART_ADMIN_EMAIL: email }), /PROMART_ADMIN_EMAIL/)
  }
  await assert.rejects(
    createApp(db, null, { ...env, PROMART_ADMIN_PASSWORD: 'short' }),
    /PROMART_ADMIN_PASSWORD/,
  )
  assert.equal((await owner('admin/dashboard')).email, env.PROMART_ADMIN_EMAIL)
  await createApp(db, null, { ...env, PROMART_ADMIN_EMAIL: 'owner.updated@example.net' })
  await owner('admin/dashboard', null, 401)
  assert.equal((await other('admin/dashboard')).email, customer.email)
  assert.equal((await db.rows('admins')).length, 2)
})

test('Render placeholders leave payOS disabled and allow encrypted admin credentials', async (t) => {
  const origin = 'https://store.onrender.com'
  const env = {
    PROMART_CONFIG_KEY: randomUUID(),
    RENDER_EXTERNAL_URL: origin,
    PAYOS_CLIENT_ID: 'UNSET',
    PAYOS_API_KEY: 'UNSET',
    PAYOS_CHECKSUM_KEY: 'UNSET',
  }
  assert.equal(payosConfig(env), null)
  const { user, browser, db } = await shop(t, null, env)
  const { admin } = await manage(browser, db)
  const { settings } = await admin('admin/dashboard')
  assert.equal(settings.fromEnv, false)
  assert.equal(settings.webhook, origin + '/api/payos/webhook')
  assert.equal((await user('shop')).payos, false)
  await user('payos/webhook', {}, 503)
  const stored = { ...settingsBody(), origin }
  await admin('admin/payos', stored)
  const load = require('../settings')
  const changed = { ...env, ...settingsBody() }
  const switched = await load(db, null, changed)
  assert.ok(switched.current().client.apiKey === changed.PAYOS_API_KEY)
  assert.equal(switched.info().fromEnv, true)
  const partial = await load(db, null, { ...changed, PAYOS_CHECKSUM_KEY: 'UNSET' })
  assert.equal(partial.current(), null)
  assert.equal(partial.enabled(), false)
  assert.deepEqual(partial.info().missing, ['PAYOS_CHECKSUM_KEY'])
  const restored = await load(db, null, env)
  assert.ok(restored.current().client.apiKey === stored.PAYOS_API_KEY)
})

test('Render keys support webhook verification and the admin switch, without copying credentials to the database', async (t) => {
  const env = {
    PROMART_CONFIG_KEY: randomUUID(),
    RENDER_EXTERNAL_URL: 'https://store.onrender.com',
    APP_URL: '',
    PAYOS_CLIENT_ID: randomUUID(),
    PAYOS_API_KEY: randomUUID(),
    PAYOS_CHECKSUM_KEY: randomUUID(),
  }
  const gateway = payosConfig(env)
  assert.equal(gateway.origin, env.RENDER_EXTERNAL_URL)
  const { db, browser, user } = await shop(t, gateway, env)
  const { admin } = await manage(browser, db)
  assert.equal((await user('shop')).payos, true)
  const dash = await admin('admin/dashboard')
  assert.ok(dash.settings.fromEnv && dash.settings.hasKeys)
  const data = {
    orderCode: 123,
    code: '00',
    currency: 'VND',
    amount: 10000,
    paymentLinkId: randomUUID(),
    reference: 'test',
    accountNumber: '123',
    description: 'TEST',
    transactionDateTime: '2025-01-01 10:00:00',
    desc: 'OK',
  }
  const signature = await gateway.client.crypto.createSignatureFromObj(data, env.PAYOS_CHECKSUM_KEY)
  await user('payos/webhook', { code: '00', success: true, data, signature: 'wrong' }, 400)
  await user('payos/webhook', { code: '00', success: true, data, signature })
  const toggle = { password: customer.password, origin: env.RENDER_EXTERNAL_URL, enabled: false }
  await admin('admin/payos', { ...toggle, PAYOS_API_KEY: randomUUID() }, 409)
  const saved = await admin('admin/payos', toggle)
  assert.equal((await user('shop')).payos, false)
  for (const k of ['PAYOS_API_KEY', 'PAYOS_CLIENT_ID', 'PAYOS_CHECKSUM_KEY'])
    assert.equal(JSON.stringify([dash, saved]).includes(env[k]), false)
  const load = require('../settings')
  const rotated = { ...env, PAYOS_API_KEY: randomUUID() }
  const result = await load(db, null, rotated)
  assert.equal(result.enabled(), false)
  assert.ok(result.current().client.apiKey === rotated.PAYOS_API_KEY)
  const cleared = await load(db, null, { PROMART_CONFIG_KEY: env.PROMART_CONFIG_KEY })
  assert.equal(cleared.current(), null)
  await admin('admin/payos', { ...toggle, enabled: true })
  assert.equal((await user('shop')).payos, true)
})

async function deliveryShop(t, lines) {
  const env = { PROMART_CONFIG_KEY: randomUUID() }
  const app = await shop(t, bank(), env)
  const ops = await manage(app.browser, app.db)
  await ops.save(await ops.item(), { delivery: 'auto', stock: 9999, units: lines.join('\n') })
  assert.equal((await ops.item()).stock, lines.length)
  return { ...app, ...ops, env }
}

test('only a paid order owner can read encrypted inventory, and repeat delivery returns the same items', async (t) => {
  const lines = [randomUUID(), randomUUID()]
  const { db, user, browser, admin, gateway, item, save, env } = await deliveryShop(t, lines)
  const data = { ...order('payos'), cart: { 0: 2 }, amount: 298000 }
  const p = await user('payments', data)
  const url = 'orders/' + p.orderId + '/delivery'
  await user(url, null, 409)
  await browser()(url, null, 401)
  await save(await item(), { delivery: 'manual' }, 409)
  assert.equal((await item()).reserved, 2)
  for (const unit of await db.rows('delivery_units')) {
    assert.equal(unit.state, 'held')
    assert.ok(lines.every((v) => !Buffer.from(unit.payload).includes(v)))
  }
  const event = await gateway.event(p.code)
  await Promise.all([user('payos/webhook', event), user('payos/webhook', event)])
  const result = await user(url)
  assert.deepEqual(result.items[0].values.sort(), lines.sort())
  assert.ok((await user('payments', data)).instant)
  const other = browser()
  await other('auth', { ...customer, email: 'another@example.org', register: true })
  await other(url, null, 404)
  assert.equal((await user('orders'))[0].state, 'Hoàn tất')
  const ordinary = JSON.stringify([
    await user('shop'),
    await user('orders'),
    await admin('admin/dashboard'),
    await user('payments/' + p.code),
  ])
  assert.ok(lines.every((line) => !ordinary.includes(line)))
  await createApp(db, gateway, env)
  await assert.rejects(createApp(db, gateway, { PROMART_CONFIG_KEY: randomUUID() }), /PROMART_CONFIG_KEY/)
  assert.deepEqual((await user(url)).items[0].values.sort(), lines)
  assert.equal((await item()).stock, 0)
  await save(await item(), { units: randomUUID() + '\n' + lines[0] }, 409)
  assert.equal((await db.rows('delivery_units')).length, 2)
  await save(await item(), { units: randomUUID() })
  assert.equal((await item()).stock, 1)
})

test('restocking a sold unit requires owner approval for that session and exact batch, and keeps the paid receipt', async (t) => {
  const line = randomUUID(),
    fresh = randomUUID()
  const { user, browser, admin, db, gateway, item, save, env } = await deliveryShop(t, [line])
  const p = await user('payments', order('payos'))
  const held = await save(await item(), { units: line }, 409)
  assert.match(held.error, /đang được giữ/)
  assert.equal(held.reimport, undefined)
  await user('payos/webhook', await gateway.event(p.code))
  const product = await item()
  const patch = { units: fresh + '\n\n  ' + line + ' ' }
  const review = await save(product, patch, 409)
  assert.deepEqual(review.reimport.entries, [{ product: 0, line: 3, code: p.code }])
  assert.ok(!JSON.stringify(review).includes(line))
  const approval = { ...patch, reimportToken: review.reimport.token }
  const url = 'orders/' + p.orderId + '/delivery'
  assert.deepEqual((await user(url)).items[0].values, [line])
  const staff = browser()
  const creds = { email: 'staff@example.org', password: randomUUID() }
  await admin('admin/staff', { ...creds, role: 'catalog', current: customer.password })
  await staff('admin/auth', creds)
  const denied = await staff('admin/products/0', { ...product, ...approval }, 403)
  assert.equal(denied.reimport, undefined)
  const other = browser()
  await other('admin/auth', customer)
  await other('admin/products/0', { ...product, ...approval }, 409)
  await save(product, { ...approval, units: line }, 409)
  await save(product, { ...approval, reimportToken: '0'.repeat(13) + '.' + 'a'.repeat(64) }, 409)
  const mismatch = await save(await item(1), { delivery: 'auto', units: line }, 409)
  assert.equal(mismatch.reimport, undefined)
  assert.match(mismatch.error, /đúng sản phẩm/)
  assert.equal((await item()).stock, 0)
  assert.equal(await db.count('delivery_units', {}), 1)
  const results = await Promise.all([
    save(product, approval, [200, 409]),
    save(product, approval, [200, 409]),
  ])
  assert.equal(results.filter((r) => r.error).length, 1)
  assert.equal((await item()).stock, 2)
  assert.equal(await db.count('delivery_units', { state: 'available' }), 2)
  assert.equal(await db.count('delivery_units', { state: 'delivered' }), 1)
  const dup = await save(await item(), { units: line }, 409)
  assert.match(dup.error, /đang có sẵn/)
  assert.equal(dup.reimport, undefined)
  await createApp(db, gateway, env)
  assert.deepEqual((await user(url)).items[0].values, [line])
  const logs = await db.rows('audit')
  assert.equal(logs.filter((e) => e.action.includes('Xác nhận nhập lại')).length, 1)
  assert.ok(!JSON.stringify(logs).includes(line))
  for (const unit of await db.rows('delivery_units')) assert.ok(!Buffer.from(unit.payload).includes(line))
})

test('Excel reimport is atomic, rejects repeated lines and keeps each previous delivery after resale', async (t) => {
  const line = randomUUID()
  const { user, admin, db, gateway, item, save } = await deliveryShop(t, [line])
  const twice = await save(await item(), { units: line + '\n ' + line }, 409)
  assert.match(twice.error, /lặp trong lô/)
  assert.equal(twice.reimport, undefined)
  const ids = []
  for (let i = 0; i < 2; i++) {
    const payment = await user('payments', order('payos'))
    await user('payos/webhook', await gateway.event(payment.code))
    ids.push(payment.orderId)
    const row = { id: 0, quantity: 1, version: (await item()).version, units: line, sheetRow: 4 }
    const second = await item(1)
    const batch = { batch: randomUUID(), rows: [{ id: 1, quantity: 2, version: second.version }, row] }
    const dup = await admin('admin/import', { ...batch, rows: [{ ...row, sheetRow: 2 }, row] }, 409)
    assert.match(dup.error, /lặp trong lô/)
    assert.equal(dup.reimport, undefined)
    const review = await admin('admin/import', batch, 409)
    assert.deepEqual(review.reimport.entries, [{ product: 0, line: 1, sheetRow: 4, code: payment.code }])
    const confirm = { ...batch, reimportToken: review.reimport.token }
    await admin('admin/import', { ...confirm, batch: randomUUID() }, 409)
    assert.equal(await db.count('imports', { id: batch.batch }), 0)
    assert.equal((await item(1)).stock, second.stock)
    assert.equal((await item()).stock, 0)
    await admin('admin/import', confirm)
    await admin('admin/import', confirm, 409)
    assert.equal((await item(1)).stock, second.stock + 2)
    assert.equal((await item()).stock, 1)
    for (const id of ids) assert.deepEqual((await user('orders/' + id + '/delivery')).items[0].values, [line])
  }
  assert.equal(await db.count('delivery_units', { state: 'delivered' }), 2)
  assert.equal(await db.count('delivery_units', { state: 'available' }), 1)
})

test('large imports are complete, and edits from older clients cannot replace automatic stock', async (t) => {
  const lines = Array.from({ length: 50 }, (_, i) => String(i).padEnd(1500, 'ệ'))
  const { item, save, db } = await deliveryShop(t, lines)
  const product = await item()
  await save(product, { units: lines.join('\n') + '\nLAST' }, 400)
  await save(product, { units: 'a'.repeat(1501) }, 400)
  await save(product, { delivery: undefined, locked: true, stock: 999 })
  const updated = await item()
  assert.equal(updated.delivery, 'auto')
  assert.equal(updated.stock, 50)
  assert.equal(updated.locked, true)
  assert.equal(await db.count('delivery_units', { state: 'available' }), 50)
})

test('cancelling a hold returns its unit, and a late payment cannot retrieve the reassigned unit', async (t) => {
  const line = randomUUID()
  const { user, item, gateway, db } = await deliveryShop(t, [line])
  const p = await user('payments', order('payos'))
  await user('payments', order('payos'), 409)
  await user('payments/' + p.code + '/cancel', {})
  assert.equal((await item()).stock, 1)
  const next = await user('payments', order('payos'))
  await user('payos/webhook', await gateway.event(p.code))
  await user('orders/' + p.orderId + '/delivery', null, 409)
  await user('payos/webhook', await gateway.event(next.code))
  assert.equal((await user('orders/' + next.orderId + '/delivery')).items[0].values[0], line)
  assert.equal((await db.one('delivery_units')).order_id, next.orderId)
})

test('mixed wallet order releases codes immediately and sends only the chosen upgrade emails to the admin', async (t) => {
  const { user, admin, gateway, item, db } = await deliveryShop(t, ['EXAMPLE-UNIT-A'])
  const p = await user('payments', topup(300000))
  await user('payos/webhook', await gateway.event(p.code))
  const data = {
    ...order(),
    cart: { 0: 1, 1: 2 },
    amount: 227000,
    modes: { 0: 'auto', 1: 'manual' },
    recipients: { 1: ['one@example.org', 'two@example.org'] },
  }
  await user('payments', { ...data, recipients: { 1: ['bad', 'test@example.org'] } }, 400)
  await user('payments', { ...data, recipients: {} }, 400)
  await user('payments', { ...data, modes: { 0: 'manual', 1: 'manual' } }, 409)
  assert.equal((await item()).stock, 1)
  const paid = await user('payments', data)
  assert.equal(paid.balance, 73000)
  assert.equal(paid.instant, true)
  const url = 'orders/' + paid.orderId + '/delivery'
  const result = await user(url)
  assert.equal(result.items[0].values[0], 'EXAMPLE-UNIT-A')
  assert.deepEqual(result.items[1].emails, data.recipients[1])
  assert.equal(result.items[1].complete, false)
  const orders = (await admin('admin/dashboard')).orders
  assert.deepEqual(orders[0].items[1].recipients, data.recipients[1])
  await user('payments', { ...data, recipients: { 1: ['other@example.org', 'two@example.org'] } }, 409)
  await admin('admin/orders/' + paid.orderId + '/complete', {})
  assert.equal((await user(url)).items[1].complete, true)
  assert.equal((await user('payments', data)).code, paid.code)
  assert.equal((await db.rows('delivery_units')).length, 1)
})

test('concurrent checkouts receive distinct units and cannot overdraw the automatic pool', async (t) => {
  const codes = [randomUUID(), randomUUID()]
  const { user, gateway, item } = await deliveryShop(t, codes)
  const results = await Promise.all([1, 2, 3].map(() => user('payments', order('payos'), [200, 409])))
  assert.equal(results.filter((p) => p.error).length, 1)
  const assigned = []
  for (const p of results.filter((p) => p.code)) {
    await user('payos/webhook', await gateway.event(p.code))
    assigned.push((await user('orders/' + p.orderId + '/delivery')).items[0].values[0])
  }
  assert.deepEqual(assigned.sort(), codes.sort())
  assert.equal((await item()).stock, 0)
})

test('registration, deposits and orders require the displayed terms and save the accepted version', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const visitor = browser()
  const info = await visitor('shop')
  assert.equal(info.terms, terms)
  const registration = { ...customer, register: true, email: 'consent@example.org' }
  for (const invalid of [undefined, true, 'old']) {
    await visitor('auth', { ...registration, terms: invalid }, 400)
    await user('payments', { ...topup(), terms: invalid }, 400)
    await user('payments', { ...order('payos'), terms: invalid }, 400)
  }
  assert.equal(gateway.links.size, 0)
  assert.equal((await db.rows('orders')).length, 0)
  assert.equal((await db.rows('payments')).length, 0)
  await visitor('auth', registration)
  const registered = await db.one('users', { email: registration.email })
  assert.equal(registered.terms, info.terms)
  assert.ok(registered.accepted)
  const payment = await visitor('payments', order('payos'))
  const accepted = await db.one('payments', { code: payment.code })
  assert.ok(accepted.accepted >= registered.accepted)
  assert.equal((await visitor('orders'))[0].terms, info.terms)
})
test('public business information is opt-in, validated and independently protected from the admin account', async (t) => {
  const { db, user, browser } = await shop(t)
  const { admin } = await manage(browser, db)
  const visitor = browser()
  const info = {
    name: 'ProMart Test',
    email: 'support@example.org',
    phone: '0901234567',
    address: 'Hà Nội',
    hours: '9–17h',
    registration: 'TEST-123',
  }
  assert.equal((await visitor('storefront')).email, '')
  await user('admin/storefront', info, 401)
  await admin('admin/storefront', { ...info, email: 'invalid' }, 400)
  await admin('admin/storefront', { ...info, phone: 'bad phone' }, 400)
  await admin('admin/storefront', { ...info, name: 'a'.repeat(161) }, 400)
  await admin('admin/storefront', { ...info, password: 'not public', extra: 'private' })
  assert.deepEqual(await visitor('storefront'), info)
  assert.deepEqual((await admin('admin/dashboard')).storefront, info)
  await user('payments', order('payos'))
  await admin('admin/storefront', { ...info, phone: '' })
  assert.deepEqual((await user('orders'))[0].seller, info)
  assert.equal((await visitor('storefront')).phone, '')
})
test('batch preview normalizes pasted addresses, excludes non-delivery emails and flags ambiguous matches', () => {
  const batch = require('../public/order-batch')
  const { emails, duplicates, invalid } = batch.parse(
    ' AN@EXAMPLE.ORG;an@example.org\nbinh@example.org, test\tother@example.org',
  )
  assert.deepEqual([...emails], ['an@example.org', 'binh@example.org', 'other@example.org'])
  assert.equal(duplicates, 1)
  assert.equal(invalid, 1)
  const a = { id: 1, q: 1, recipients: ['an@example.org'] },
    b = { ...a, recipients: ['binh@example.org'] }
  const paid = { status: 'paid', state: 'Đã thanh toán', email: 'other@example.org' }
  const orders = [
    { ...paid, items: [a, { delivery: 'auto' }] },
    { ...paid, items: [b] },
    { ...paid, items: [b] },
    { ...paid, items: [{ ...a, id: 2, recipients: ['outside@example.org'] }, b] },
    { ...paid, items: [a], status: 'pending' },
    { ...paid, items: [a], state: 'Hoàn tất' },
    { ...paid, items: [{ delivery: 'auto' }] },
  ]
  const { rows, unmatched } = batch.preview(orders, emails)
  assert.deepEqual(
    rows.map((r) => [r.eligible, r.review]),
    [
      [true, false],
      [true, true],
      [true, true],
      [true, true],
    ],
  )
  assert.deepEqual(unmatched, ['other@example.org'])
  assert.deepEqual(rows.at(-1).missing, [])
  assert.equal(batch.preview(orders, emails, new Set([1])).rows.at(-1).item.id, 1)
  assert.equal(batch.preview(orders, emails, new Set([2])).rows.length, 0)
  assert.equal(batch.preview(orders, null, new Set([2])).rows.length, 1)
  const mixed = [
    {
      ...paid,
      items: [
        a,
        { ...a, id: 2 },
        { ...a, id: 3, deliveredAt: 100 },
        { ...b, id: 4, q: 2, recipients: ['binh@example.org', 'absent@example.org'] },
      ],
    },
  ]
  const preview = batch.preview(mixed, emails, new Set([1, 2, 3, 4]))
  assert.deepEqual(
    preview.rows.map((row) => [row.item.id, row.review, row.eligible]),
    [
      [1, true, true],
      [2, true, true],
      [4, true, false],
    ],
  )
  assert.deepEqual(preview.rows[2].missing, ['absent@example.org'])
  assert.equal(batch.preview(mixed, emails, new Set([1])).rows[0].review, false)
  assert.equal(batch.preview(mixed, null, new Set()).rows.length, 0)
  assert.equal(
    batch.covered(batch.manual({ email: customer.email, items: [{ q: 1 }] }), new Set([customer.email])),
    true,
  )
})

test('order filters use the Vietnam calendar day across midnight and year boundaries', () => {
  const { dayKey } = require('../public/order-batch')
  const midnight = Date.parse('2026-12-31T17:00:00.000Z')
  assert.equal(dayKey(midnight - 1), '2026-12-31')
  assert.equal(dayKey(midnight), '2027-01-01')
  assert.equal(dayKey(midnight - 86400000), '2026-12-31')
})

test('bulk approvals reject ambiguous or missing product selections', async (t) => {
  const { db, browser } = await shop(t)
  const { admin } = await manage(browser, db)
  const id = randomUUID()
  const batch = { ids: [id], emails: [customer.email] }
  const path = 'admin/orders/complete-batch'
  const single = 'admin/orders/' + id + '/complete'
  for (const products of [
    null,
    [],
    {},
    { [id]: [] },
    { [id]: [1, 1] },
    { [id]: ['1'] },
    { [id]: [-1] },
    { [id]: [1], more: [2] },
  ]) {
    await admin(path, { ...batch, products }, 400)
  }
  await admin(single, { products: [] }, 400)
})

test('product-specific approvals keep other paid lines pending and preserve their individual delivery times', async (t) => {
  const { user, gateway, db, browser } = await shop(t)
  const { admin } = await manage(browser, db)
  const a = 'youtube@example.org',
    b = 'canva@example.org'
  async function purchase(second) {
    const sale = await user('payments', {
      ...order('payos'),
      cart: { 1: 1, 2: 1 },
      amount: 138000,
      recipients: { 1: [a], 2: [second] },
    })
    await user('payos/webhook', await gateway.event(sale.code))
    return sale.orderId
  }
  const id = await purchase(b)
  const path = 'admin/orders/complete-batch'
  const batch = { ids: [id], emails: [a], products: { [id]: [1] } }
  const single = 'admin/orders/' + id + '/complete'
  await admin(single, { products: [3] }, 409)
  for (const products of [[2], [1, 2], [1, 3]]) {
    assert.deepEqual((await admin(path, { ...batch, products: { [id]: products } })).skipped, [id])
  }
  assert.deepEqual((await admin(path, { ids: [id], emails: [a] })).skipped, [id])
  const result = await Promise.all([admin(path, batch), admin(path, batch)])
  assert.deepEqual(
    result.flatMap((r) => r.partial),
    [id],
  )
  assert.deepEqual(
    result.flatMap((r) => r.skipped),
    [id],
  )
  const get = async () => (await user('orders')).find((o) => o.id === id)
  const receipt = async () => (await user('orders/' + id + '/delivery')).items.map((item) => item.complete)
  const pending = await get()
  assert.equal(pending.partial, true)
  assert.equal(pending.state, 'Đã thanh toán')
  assert.ok(!pending.completed)
  assert.ok(pending.items[0].deliveredAt)
  assert.ok(!pending.items[1].deliveredAt)
  assert.deepEqual(await receipt(), [true, false])
  assert.deepEqual(
    require('../public/order-batch')
      .manual(pending)
      .map(({ item }) => item.id),
    [2],
  )
  await admin(single, { products: [1, 2] }, 409)
  assert.deepEqual(await admin(single, { products: [2] }), { partial: false })
  const done = await get()
  assert.equal(done.state, 'Hoàn tất')
  assert.equal(done.partial, false)
  assert.equal(done.items[0].deliveredAt, pending.items[0].deliveredAt)
  assert.equal(done.items[1].deliveredAt, done.completed)
  assert.deepEqual(await receipt(), [true, true])
  const shared = await purchase(a)
  const both = await purchase(b)
  const together = await admin(path, {
    ids: [shared, both],
    emails: [a, b],
    products: { [shared]: [2], [both]: [1, 2] },
  })
  assert.deepEqual(together, { partial: [shared], completed: [both], skipped: [] })
  assert.deepEqual(
    (await user('orders/' + shared + '/delivery')).items.map((item) => item.complete),
    [false, true],
  )
  assert.deepEqual(
    (await admin(path, { ids: [shared], emails: [a], products: { [shared]: [1] } })).completed,
    [shared],
  )
})

test('bulk fulfillment checks each payment and all manual recipients, never completes extra orders or double notifies', async (t) => {
  const { user, gateway, db, browser, flushAudit } = await shop(t)
  const { admin } = await manage(browser, db)
  const create = async (emails, paid = true) => {
    const p = await user('payments', {
      ...order('payos'),
      cart: { 0: emails.length },
      amount: 149000 * emails.length,
      recipients: { 0: emails },
    })
    if (paid) await user('payos/webhook', await gateway.event(p.code))
    return p.orderId
  }
  const a = 'alice@example.org',
    b = 'bob@example.org'
  const first = await create([a]),
    second = await create([b]),
    extra = await create([b]),
    mixed = await create([a, b]),
    unpaid = await create([a], false)
  const path = 'admin/orders/complete-batch'
  const body = { ids: [first, mixed, unpaid], emails: [a.toUpperCase()] }
  await user(path, body, 401)
  for (const invalid of [
    { ids: [] },
    { ids: [first, first] },
    { ids: [{ order: first }] },
    { ids: Array.from({ length: 101 }, () => randomUUID()) },
    { emails: [] },
    { emails: [a, 4] },
    { emails: ['invalid'] },
    { emails: Array(101).fill(a) },
  ])
    await admin(path, { ...body, ...invalid }, 400)
  await db.insert('push_devices', {
    id: randomUUID(),
    session: randomUUID(),
    email: customer.email,
    payload: 'fixture',
  })
  const skipped = await admin(path, { ids: [first], emails: [customer.email] })
  assert.deepEqual(skipped, { completed: [], skipped: [first] })
  assert.deepEqual(await admin(path, body), { completed: [first], skipped: [mixed, unpaid] })
  const completedAt = (await db.one('orders', { id: first })).completed
  const retry = { ids: [first, second, mixed], emails: [a, b] }
  const results = await Promise.all([admin(path, retry), admin(path, retry)])
  assert.deepEqual(results.flatMap((r) => r.completed).sort(), [second, mixed].sort())
  assert.equal((await db.one('orders', { id: first })).completed, completedAt)
  assert.equal((await db.one('orders', { id: extra })).state, 'Đã thanh toán')
  assert.equal((await db.one('payments', { order_id: unpaid })).status, 'pending')
  assert.equal((await db.rows('push_queue')).length, 3)
  await flushAudit()
  const log = (await db.rows('audit')).filter((row) => row.action.startsWith('Duyệt theo email'))
  assert.equal(log.length, 3)
  assert.ok(log.every((row) => row.actor === customer.email && !row.action.includes('@')))
})

test('support agents can fulfill paid orders and resolve a conversation. A new buyer message reopens it', async (t) => {
  const { user, browser, db, gateway } = await shop(t)
  const { admin } = await manage(browser, db)
  const invitee = { email: 'assistant@example.org', password: randomUUID() }
  const config = { ...invitee, current: customer.password, role: 'support' }
  await admin('admin/staff', config)
  const staff = browser()
  await staff('admin/auth', invitee)
  const sale = await user('payments', order('payos'))
  await user('payos/webhook', await gateway.event(sale.code))
  const path = 'orders/' + sale.orderId + '/support'
  const batch = { ids: [sale.orderId], emails: [customer.email] }
  await browser()(path, null, 401)
  const other = browser()
  await other('auth', { ...customer, register: true, email: 'second@example.org' })
  await other(path, null, 404)
  await user(path, { text: 'Question', resolve: true }, 201)
  assert.equal((await staff('admin/' + path))[0].resolved, undefined)
  await db.insert('push_devices', {
    id: randomUUID(),
    session: randomUUID(),
    email: customer.email,
    payload: 'fixture',
  })
  await staff('admin/' + path, { text: 'Answer', resolve: true }, 201)
  const messages = await user(path)
  assert.equal(messages.length, 2)
  assert.deepEqual(messages, (await user('orders'))[0].messages)
  assert.equal(messages[1].resolved, true)
  assert.ok(!JSON.stringify(messages).includes('@'))
  const notices = await db.rows('push_queue')
  assert.equal(notices.length, 1)
  assert.equal(notices[0].tab, 'ho-tro')
  assert.ok(!notices[0].title.includes('Answer'))
  await user(path, { text: 'More info' }, 201)
  const reopened = (await staff('admin/' + path)).at(-1)
  assert.equal(reopened.author, 'buyer')
  assert.equal(reopened.resolved, undefined)
  assert.deepEqual((await staff('admin/orders/complete-batch', batch)).completed, [sale.orderId])
  await admin('admin/staff', { ...config, role: 'catalog' })
  await staff('admin/auth', invitee)
  await staff('admin/' + path, null, 403)
  await staff('admin/orders/complete-batch', batch, 403)
})

test('customer support conversations are scoped to the owner and staff, with server-assigned roles', async (t) => {
  const { user, browser, db } = await shop(t)
  const { admin } = await manage(browser, db)
  const other = browser()
  await other('auth', { ...customer, email: 'guest@example.org', register: true })
  const { orderId } = await user('payments', order('payos'))
  const path = 'orders/' + orderId + '/support'
  const body = { text: ' Please check my order ', author: 'shop', email: 'guest@example.org' }
  await browser()(path, body, 401)
  await user('admin/' + path, body, 401)
  await other(path, body, 404)
  for (const text of [' ', null, 'a'.repeat(1201)]) await user(path, { text }, 400)
  await user(path, body, 201)
  const [received] = (await admin('admin/dashboard')).orders
  assert.equal(received.messages[0].author, 'buyer')
  assert.equal(received.messages[0].text, body.text.trim())
  await admin('admin/' + path, { text: 'Checking', author: 'buyer' }, 201)
  const [o] = await user('orders')
  assert.deepEqual(
    o.messages.map((m) => m.author),
    ['buyer', 'shop'],
  )
  assert.equal(o.messages[1].text, 'Checking')
  assert.equal(o.status, 'pending')
  assert.deepEqual(await other('orders'), [])
  assert.ok(!JSON.stringify(await other('shop')).includes('Checking'))
})
test('support images are re-encoded, private to the order and shared with authorized support only', async (t) => {
  const { user, db, browser } = await shop(t)
  const { admin } = await manage(browser, db)
  const { orderId } = await user('payments', order('payos'))
  const second = await user('payments', order('payos'))
  const path = 'orders/' + orderId + '/support'
  const other = browser()
  await other('auth', { ...customer, email: 'other@example.org', register: true })
  const staff = browser()
  const invitee = { email: 'staff@example.org', password: randomUUID() }
  const config = { ...invitee, current: customer.password, role: 'support' }
  await admin('admin/staff', config)
  await staff('admin/auth', invitee)
  const sharp = require('sharp')
  const source = await sharp(require('node:crypto').randomBytes(601 * 120 * 3), {
    raw: { width: 601, height: 120, channels: 3 },
  })
    .withMetadata()
    .png()
    .toBuffer()
  const png = 'data:image/png;base64,' + source.toString('base64')
  assert.ok(png.length > 16384)
  await other(path, { images: [png] }, 404)
  for (const images of [
    null,
    [null],
    [''],
    [png, 'data:image/png;base64,AAAA'],
    ['data:image/svg+xml;base64,AAAA'],
    [png, png, png, png],
    'image',
    ['data:image/png;base64,' + 'a'.repeat(1500001)],
  ]) {
    await user(path, { text: 'invalid', images }, 400)
  }
  assert.equal((await db.rows('support_images')).length, 0)
  assert.equal((await user(path)).length, 0)
  await user(path, { images: [png, png], author: 'shop', resolve: true }, 201)
  const [msg] = await staff('admin/' + path)
  assert.equal(msg.images.length, 2)
  assert.notEqual(msg.images[0], msg.images[1])
  assert.equal(msg.text, '')
  assert.equal(msg.author, 'buyer')
  assert.equal(msg.resolved, undefined)
  const url = path + '/images/' + msg.images[0]
  await other(url, null, 404)
  await browser()(url, null, 401)
  await user('admin/' + url, null, 401)
  await user(url.replace(orderId, second.orderId), null, 404)
  await admin('admin/' + url.replace(orderId, second.orderId), null, 404)
  const { bytes, headers } = await user(url)
  assert.match(headers.get('cache-control'), /no-store/)
  assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin')
  const meta = await sharp(bytes).metadata()
  assert.equal(meta.format, 'webp')
  assert.equal(meta.exif, undefined)
  assert.equal(meta.width, 601)
  assert.deepEqual((await staff('admin/' + url)).bytes, bytes)
  await staff('admin/' + path, { text: 'Xem ảnh', images: [png], resolve: true }, 201)
  const reply = (await user(path)).at(-1)
  assert.equal(reply.resolved, true)
  assert.equal(reply.author, 'shop')
  assert.equal(reply.text, 'Xem ảnh')
  await user(path + '/images/' + reply.images[0])
  for (const orders of [await user('orders'), (await admin('admin/dashboard')).orders]) {
    assert.deepEqual(orders.find((o) => o.id === orderId).messages, [msg, reply])
    assert.ok(JSON.stringify(orders).length < png.length)
  }
  await admin('admin/staff', { ...config, role: 'catalog' })
  await staff('admin/auth', invitee)
  await staff('admin/' + url, null, 403)
  assert.ok(!JSON.stringify(await db.rows('audit')).includes('base64'))
})

test('buyers review license and lead time changes, and completed quotes keep their original terms', async (t) => {
  const { db, user, browser } = await shop(t)
  const { item, save } = await manage(browser, db)
  const conditions = { license: 'Một thiết bị', lead: 'Trong ngày', months: 1 }
  await save(await item(), { license: 'x'.repeat(801) }, 400)
  await save(await item(), conditions)
  const product = (await user('shop')).products[0]
  assert.equal(product.license, conditions.license)
  assert.equal(product.lead, conditions.lead)
  const intent = { ...order('payos'), conditions: { 0: conditions } }
  await user('payments', { ...intent, conditions: { 0: { ...conditions, lead: 'Khác' } } }, 409)
  await user('payments', intent)
  await save(await item(), { license: 'Hai thiết bị' })
  const purchase = (await user('orders'))[0].items[0]
  assert.equal(purchase.license, conditions.license)
  assert.equal(purchase.lead, conditions.lead)
})

test('customer profiles expose only own preferences and dates and keep login and balance immutable', async (t) => {
  const { user, browser, db } = await shop(t)
  const other = browser()
  await other('profile', null, 401)
  await other('profile', { name: 'Anon', color: 'green' }, 401)
  await other('auth', { ...customer, email: 'other@example.org', register: true })
  const initial = await user('profile')
  assert.ok(initial.joined > 0)
  assert.deepEqual(initial, {
    email: customer.email,
    name: '',
    color: 'blue',
    joined: initial.joined,
    passwordChanged: null,
  })
  for (const [name, color] of [
    ['A', 'unknown'],
    ['x'.repeat(61), 'blue'],
    ['<tag>', 'green'],
    [null, 'blue'],
  ])
    await user('profile', { name, color }, 400)
  const updated = await user('profile', {
    name: '  Minh Anh  ',
    color: 'pink',
    email: 'other@example.org',
    balance: 90000,
  })
  assert.deepEqual(updated, { ...initial, name: 'Minh Anh', color: 'pink' })
  assert.deepEqual(await user('profile'), updated)
  assert.equal((await user('wallet')).balance, 0)
  assert.equal((await other('profile')).name, '')
  await db.update('users', { email: customer.email }, { accepted: null })
  assert.equal((await user('profile')).joined, null)
  assert.equal((await user('profile', { name: '', color: 'blue' })).name, '')
})

test('changing a customer password requires current credentials and invalidates other sessions', async (t) => {
  const { user, browser } = await shop(t)
  const second = browser()
  const current = customer.password
  const password = 'new-test-password'
  await second('profile/password', { current, password }, 401)
  await second('auth', customer)
  await user('profile/password', { current: 'wrong', password }, 403)
  await user('profile/password', { current, password: current }, 400)
  await user('profile/password', { current, password: 'short' }, 400)
  assert.equal((await second('profile')).passwordChanged, null)
  const { passwordChanged } = await user('profile/password', { current, password })
  assert.ok(passwordChanged > 0)
  assert.equal((await user('profile')).passwordChanged, passwordChanged)
  await second('profile', null, 401)
  await second('auth', customer, 401)
  await second('auth', { ...customer, password })
  assert.equal((await second('profile')).email, customer.email)
})

test('voucher rates accept Vietnamese decimal input and calculate whole đồng without floating-point loss', () => {
  const { parse, calculate } = require('../public/voucher-rules')
  for (const input of [20, '20', '20%', ' 20,00 % ']) assert.equal(parse('percent', input), 20)
  for (const input of ['12,5%', '12.5', 12.5]) assert.equal(parse('percent', input), 12.5)
  assert.equal(parse('fixed', '10.000đ'), 10000)
  assert.deepEqual(calculate('percent', '28.57%', 10000), { discount: 2857, amount: 7143 })
  assert.deepEqual(calculate('percent', '0,01%', 10000), { discount: 1, amount: 9999 })
  assert.throws(() => calculate('percent', '0.01%', 3000), /chưa đủ 1đ/)
  for (const input of [null, undefined, {}, [10], -1, 0, '5%%', '1.123', '2e1', '101%', '100,01', '']) {
    assert.throws(() => parse('percent', input), /100%/)
  }
  for (const input of ['10%', '12,5', '2.3', '1e3', 0, -10]) assert.throws(() => parse('fixed', input))
})

test('small voucher totals are priced server-side for payOS and wallet down to one đồng', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  await save(await item(), { price: 3000, old: 3000 })
  const promo = {
    id: 'SALE50%',
    kind: 'percent',
    amount: '50%',
    starts: Date.now() - 10000,
    ends: Date.now() + 600000,
    minimum: 0,
    capacity: 1,
    enabled: true,
  }
  await admin('admin/vouchers', { ...promo, amount: '101%' }, 400)
  await admin('admin/vouchers', promo)
  const checkout = { ...order('payos'), voucher: promo.id, amount: 1500 }
  assert.deepEqual(await user('discount', checkout), {
    amount: 1500,
    discount: 1500,
    subtotal: 3000,
    voucher: promo.id,
  })
  await user('payments', { ...checkout, amount: 1 }, 409)
  assert.equal((await db.one('vouchers', { id: promo.id })).used, 0)
  const payment = await user('payments', checkout)
  assert.equal(gateway.links.get(payment.code).amount, 1500)
  await user('payos/webhook', await gateway.event(payment.code))
  assert.equal((await user('orders'))[0].total, 1500)
  assert.equal((await db.one('vouchers', { id: promo.id })).used, 1)
  await admin('admin/vouchers', { ...promo, id: 'DEC', amount: '12,5%' })
  assert.equal((await db.one('vouchers', { id: 'DEC' })).amount, 12.5)
  assert.equal((await user('discount', { ...checkout, voucher: 'dec' })).amount, 2625)
  await admin('admin/vouchers', { ...promo, id: 'ONE', amount: '99,99%' })
  const deposit = await user('payments', topup(10000))
  await user('payos/webhook', await gateway.event(deposit.code))
  const walletOrder = await user('payments', { ...order(), voucher: 'ONE', amount: 1 })
  assert.equal(walletOrder.status, 'paid')
  assert.equal((await user('wallet')).balance, 9999)
})

test('oversized fixed discounts do not consume stock or uses and a failed small QR can be retried', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  await save(await item(), { price: 3000, old: 3000, stock: 1 })
  const promo = {
    id: 'FIX',
    kind: 'fixed',
    amount: '3.001đ',
    starts: Date.now() - 10000,
    ends: Date.now() + 600000,
    minimum: 0,
    capacity: 1,
    enabled: true,
  }
  await admin('admin/vouchers', promo)
  const checkout = { ...order('payos'), voucher: promo.id, amount: 1000 }
  assert.match((await user('discount', checkout, 400)).error, /3\.001đ/)
  await user('payments', checkout, 400)
  assert.equal((await db.one('vouchers', { id: promo.id })).used, 0)
  await admin('admin/vouchers', { ...promo, amount: 2000 })
  const mock = t.mock.method(gateway.client.paymentRequests, 'create', async () => {
    throw Error('unavailable')
  })
  assert.match((await user('payments', checkout, 502)).error, /ví ProMart/)
  assert.equal((await db.one('vouchers', { id: promo.id })).used, 0)
  assert.equal((await item()).reserved, 0)
  assert.equal((await item()).stock, 1)
  mock.mock.restore()
  const retry = await user('payments', { ...checkout, key: randomUUID() })
  assert.equal(gateway.links.get(retry.code).amount, 1000)
})

test('flash prices and voucher limits are enforced at checkout and profit is private', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const now = Date.now()
  await save(await item(), {
    sale_start: now - 1000,
    sale_end: now + 900000,
    sale_price: 120000,
    cost: 50000,
    source: 'Internal vendor',
    rights: 'approved',
    license: 'Personal',
  })
  const detail = (await user('shop')).products[0]
  assert.equal(detail.price, 120000)
  assert.ok(!JSON.stringify(detail).includes('Internal vendor') && !('cost' in detail))
  const voucher = {
    id: 'FIRST',
    kind: 'percent',
    amount: 10,
    starts: now - 1000,
    ends: now + 900000,
    minimum: 10000,
    capacity: 1,
    enabled: true,
  }
  await admin('admin/vouchers', voucher)
  const checkout = { ...order('payos'), voucher: 'FIRST', amount: 108000 }
  assert.equal((await user('discount', checkout)).amount, 108000)
  await user('payments', { ...checkout, amount: 5000 }, 409)
  const first = await user('payments', checkout)
  assert.equal(first.code, (await user('payments', checkout)).code)
  await user('payments', { ...checkout, key: randomUUID() }, 400)
  await user('payments/' + first.code + '/cancel', {})
  const next = await user('payments', { ...checkout, key: randomUUID() })
  await user('payos/webhook', await gateway.event(next.code))
  await save(await item(), { cost: 70000 })
  const row = (await admin('admin/dashboard')).orders.find((o) => o.id === next.orderId)
  assert.equal(row.total - row.cost, 58000)
  assert.equal(row.discount, 12000)
  assert.equal((await user('shop')).products[0].sold, 1)
  assert.equal((await user('orders'))[0].cost, undefined)
  assert.equal((await db.one('vouchers', { id: 'FIRST' })).used, 1)
  await save(await item(), { valid_to: Date.now() - 1 })
  assert.equal((await user('shop')).products[0].locked, true)
  await user('payments', { ...order('payos'), amount: 120000 }, 409)
})
test('buyer-only reviews, per-order warranty and public branding do not expose buyer identity', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin } = await manage(browser, db)
  const other = browser()
  await other('auth', { ...customer, email: 'other@example.org', register: true })
  const p = await user('payments', order('payos'))
  const vote = { stars: 5, note: 'Great', product: 0 }
  const issue = { id: p.orderId, issue: 'Check my license' }
  await user('reviews', vote, 403)
  await user('warranty', issue, 404)
  await user('payos/webhook', await gateway.event(p.code))
  await other('reviews', vote, 403)
  await user('reviews', vote)
  await user('reviews', { ...vote, stars: 4 })
  const reviews = await other('reviews/0')
  assert.equal(reviews.length, 1)
  assert.equal(reviews[0].stars, 4)
  assert.ok(!JSON.stringify(reviews).includes(customer.email))
  await other('warranty', issue, 404)
  await user('warranty', issue)
  await admin('admin/warranty', { id: p.orderId, state: 'working', reply: 'Checking' })
  assert.equal((await other('member')).cases.length, 0)
  assert.equal((await user('member')).cases[0].reply, 'Checking')
  const theme = { title: 'New', color: '#223344', banners: [], zalo: '', messenger: '', warning: 4 }
  await admin('admin/design', { ...theme, logo: 'data:image/svg+xml;base64,AAAA' }, 400)
  await admin('admin/design', theme)
  assert.equal((await other('design')).title, 'New')
  await user('photo', { photo: 'data:image/webp;base64,AAAA' }, 400)
})
test('staff have scoped dashboards and access is revoked on disable or customer lock', async (t) => {
  const { db, user, browser } = await shop(t)
  const { admin } = await manage(browser, db)
  const invitee = { email: 'staff@example.org', password: randomUUID() }
  const config = { ...invitee, current: customer.password, role: 'support' }
  await admin('admin/staff', config)
  const staff = browser()
  await staff('admin/auth', invitee)
  const view = await staff('admin/dashboard')
  assert.equal(view.role, 'support')
  assert.equal(view.customers.length + view.products.length + view.transactions.length, 0)
  for (const path of [
    'admin/products',
    'admin/payos',
    'admin/connections',
    'admin/staff',
    'admin/vouchers',
    'admin/block',
    'admin/design',
  ])
    await staff(path, {}, 403)
  await admin('admin/staff', { ...config, role: 'catalog' })
  await staff('admin/dashboard', null, 401)
  await staff('admin/auth', invitee)
  assert.equal((await staff('admin/dashboard')).orders.length, 0)
  await staff('admin/warranty', {}, 403)
  await admin('admin/staff', { ...config, role: 'disabled' })
  await staff('admin/auth', invitee, 403)
  await admin('admin/block', { email: customer.email, blocked: true })
  await user('orders', null, 401)
  await user('auth', customer, 403)
  await admin('admin/block', { email: customer.email, blocked: false })
  await user('auth', customer)
})
test('device revocation, encrypted TOTP setup and replay prevention', async (t) => {
  const { db, user, browser } = await shop(t, bank(), { PROMART_CONFIG_KEY: randomUUID() })
  const { admin } = await manage(browser, db)
  const second = browser()
  await second('auth', customer)
  const sessions = (await user('member')).sessions
  assert.equal(sessions.length, 2)
  await user('member/revoke', { id: sessions.find((s) => !s.current).id })
  await second('profile', null, 401)
  const setup = await admin('admin/factor', { action: 'prepare', password: customer.password })
  const { TOTP } = require('otpauth')
  const factor = new TOTP({ secret: setup.secret })
  const token = factor.generate()
  await admin('admin/factor', { action: 'enable', password: customer.password, token })
  assert.ok(!(await db.one('admins', { email: customer.email })).factor.includes(setup.secret))
  await admin('admin/dashboard', null, 401)
  await admin('admin/auth', customer, 403)
  await admin('admin/auth', { ...customer, factor: token }, 403)
  await admin('admin/auth', { ...customer, factor: factor.generate({ timestamp: Date.now() + 30000 }) })
  assert.equal((await admin('admin/dashboard')).mfa, true)
  await admin('admin/connections', { action: 'removeMail', password: customer.password }, 403)
  await admin('admin/connections', { action: 'removeMail', password: customer.password, factor: token }, 403)
})
test('OTP is single use, resets sessions and receipts are queued once only for verified accounts', async (t) => {
  const { user, db, gateway } = await shop(t, bank(), {
    RESEND_API_KEY: 'test',
    MAIL_FROM: 'no-reply@example.org',
  })
  const old = global.fetch
  const messages = []
  t.after(() => {
    global.fetch = old
  })
  global.fetch = async (url, opts) => {
    if (String(url) !== 'https://api.resend.com/emails') return old(url, opts)
    messages.push(JSON.parse(opts.body))
    return Response.json({ ok: true })
  }
  await user('otp/request', { purpose: 'verify' })
  const otp = messages[0].text.match(/\d{6}/)[0]
  await user('otp/confirm', { purpose: 'verify', otp })
  await user('otp/confirm', { purpose: 'verify', otp }, 400)
  const p = await user('payments', order('payos'))
  const event = await gateway.event(p.code)
  await user('payos/webhook', event)
  await user('payos/webhook', event)
  assert.equal((await db.rows('outbox')).length, 1)
  const reset = { purpose: 'reset', email: customer.email }
  await user('otp/request', reset)
  const next = messages[1].text.match(/\d{6}/)[0]
  const password = randomUUID()
  await user('otp/confirm', { ...reset, otp: next, password })
  await user('member', null, 401)
  await user('auth', customer, 401)
  await user('auth', { email: customer.email, password })
})
test('Google requires consent, state and PKCE and cannot start with missing keys', async (t) => {
  const { browser } = await shop(t, bank(), {
    GOOGLE_CLIENT_ID: 'demo',
    GOOGLE_CLIENT_SECRET: 'test-key',
    APP_URL: 'https://shop.example',
  })
  const guest = browser()
  await guest('google/start', {}, 400)
  const url = new URL((await guest('google/start', { terms })).url)
  assert.equal(url.hostname, 'accounts.google.com')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://shop.example/api/google/callback')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(url.searchParams.get('state') && url.searchParams.get('code_challenge'))
  const other = await shop(t)
  await other.user('google/start', { terms }, 503)
})
if (process.env.TEST_MONGO_URI)
  test('encrypted Mongo backup restores to a fresh staging database without sessions', async (t) => {
    const { name, db } = await shop(t)
    const { MongoClient } = require('mongodb')
    const client = await MongoClient.connect(process.env.TEST_MONGO_URI)
    const target = 'promart_restore_' + randomUUID().replaceAll('-', '')
    t.after(async () => {
      await client.db(target).dropDatabase()
      await client.close()
    })
    const backup = require('../backup')({
      MONGODB_URI: process.env.TEST_MONGO_URI,
      MONGODB_DB: name,
      BACKUP_KEY: randomUUID(),
    })
    await db.insert('design', { id: 1, banners: '[]', title: 'demo' })
    await db.insert('support_images', {
      id: randomUUID(),
      order_id: randomUUID(),
      data: Buffer.from('fixture'),
    })
    await backup.run()
    assert.ok(backup.status().last)
    assert.equal(backup.status().error, false)
    await backup.restore(target)
    assert.equal((await client.db(target).collection('users').findOne()).email, customer.email)
    assert.equal(await client.db(target).collection('sessions').countDocuments(), 0)
    assert.equal(
      (await client.db(target).collection('support_images').findOne()).data.value().toString(),
      'fixture',
    )
    await assert.rejects(() => backup.restore(target))
  })

test('Google callback validates the browser, binds a verified identity once and rejects replay', async (t) => {
  const { url, db } = await shop(t, bank(), {
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    APP_URL: 'https://shop.example',
  })
  await db.insert('vouchers', {
    id: 'GOOGLE',
    enabled: 1,
    welcome: 1,
    kind: 'fixed',
    amount: 1000,
    starts: 0,
    ends: Date.now() + 600000,
    capacity: 1,
    used: 0,
    minimum: 0,
  })
  const oauth = require('google-auth-library').OAuth2Client.prototype
  t.mock.method(oauth, 'getToken', async ({ code, codeVerifier }) => {
    assert.equal(code, 'test')
    assert.ok(codeVerifier)
    return { tokens: { id_token: 'mock' } }
  })
  t.mock.method(oauth, 'verifyIdToken', async ({ audience }) => {
    assert.equal(audience, 'test')
    return { getPayload: () => ({ email_verified: true, email: 'demo@gmail.com', sub: 'example-sub' }) }
  })
  const flow = await fetch(url + 'google/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms }),
  })
  const cookie = flow.headers.get('set-cookie').split(';')[0]
  const state = new URL((await flow.json()).url).searchParams.get('state')
  const callback = url + 'google/callback?code=test&state=' + state
  const options = { redirect: 'manual', headers: { cookie } }
  assert.equal(
    (await fetch(callback, { redirect: 'manual' })).headers.get('location'),
    '/tai-khoan?google=error',
  )
  const success = await fetch(callback, options)
  assert.equal(success.headers.get('location'), '/tai-khoan')
  const sid = success.headers
    .getSetCookie()
    .find((s) => s.startsWith('sid='))
    .split(';')[0]
  const profile = await fetch(url + 'profile', { headers: { cookie: sid } })
  assert.equal((await profile.json()).email, 'demo@gmail.com')
  assert.equal((await db.one('users', { email: 'demo@gmail.com' })).gift, 'GOOGLE')
  assert.equal((await fetch(callback, options)).headers.get('location'), '/tai-khoan?google=error')
})
const gemRules = require('../public/gems')
const gemTiers = [
  { price: 20000, bonus: 3000 },
  { price: 30000, bonus: 6500 },
  { price: 40000, bonus: 6500 },
]

test('Duolingo interpolates on each interval and rounds only the final price and bonus', () => {
  for (const [base, price, bonus] of [
    [40000, 20000, 3000],
    [40001, 20001, 3000],
    [50000, 25000, 4750],
    [60000, 30000, 6500],
    [80000, 35000, 6500],
    [100000, 40000, 6500],
  ])
    assert.deepEqual(gemRules.quote(gemTiers, base), { base, bonus, price, total: base + bonus })
  for (const n of [null, 39999, 100001, 50000.5, '50000', NaN])
    assert.equal(gemRules.quote(gemTiers, n), null)
})

test('Duolingo checks the email and price, holds one top-up and preserves its details after price changes', async (t) => {
  const { user, browser, db, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const gem = (await admin('admin/dashboard')).products.find((p) => p.gemTiers)
  const { id } = gem
  assert.deepEqual(gem.gemTiers, gemTiers)
  const entry = { gems: 50000, bonus: 4750, price: 25000 }
  const intent = {
    ...order('payos'),
    cart: { [id]: entry },
    amount: 25000,
    recipients: { [id]: ['learner@example.org'] },
  }
  await user('payments', intent, 409)
  await save(gem, { delivery: 'auto' }, 400)
  await save(gem, { gemTiers: gemTiers.slice(1) }, 400)
  await save(gem, { gemTiers: [...gemTiers].reverse() }, 400)
  await save(gem, { source: 'Test fixture', rights: 'approved', stock: 4, locked: false, active: true })
  await user('payments', { ...intent, recipients: undefined }, 400)
  await user('payments', { ...intent, recipients: { [id]: ['invalid'] } }, 400)
  for (const value of [1, { ...entry, bonus: 7500 }, { ...entry, price: 20000 }, { ...entry, gems: 100001 }])
    await user('payments', { ...intent, cart: { [id]: value } }, 409)
  const payment = await user('payments', intent)
  assert.equal((await user('payments', intent)).code, payment.code)
  assert.equal((await item(id)).reserved, 1)
  const updated = [{ price: 22000, bonus: 4000 }, ...gemTiers.slice(1)]
  await save(await item(id), { gemTiers: updated })
  await user('payments', { ...intent, key: randomUUID() }, 409)
  await user('payos/webhook', await gateway.event(payment.code))
  const receipt = 'orders/' + payment.orderId + '/delivery'
  const delivered = (await user(receipt)).items[0]
  const purchased = (await user('orders'))[0].items[0]
  assert.equal(purchased.q, 1)
  assert.equal(purchased.price, 25000)
  assert.equal(purchased.gemTiers, undefined)
  assert.deepEqual(purchased.gemOrder, { base: 50000, bonus: 4750, price: 25000, total: 54750 })
  assert.deepEqual(delivered.gemOrder, purchased.gemOrder)
  assert.deepEqual(delivered.emails, ['learner@example.org'])
  assert.equal(delivered.complete, false)
  await admin('admin/orders/' + payment.orderId + '/complete', {})
  assert.equal((await user(receipt)).items[0].complete, true)
  await createApp(db, gateway, {})
  const gems = (await user('shop')).products.filter((p) => p.gemTiers)
  assert.equal(gems.length, 1)
  assert.equal(gems[0].stock, 3)
  assert.deepEqual(gems[0].gemTiers, updated)
})

test('Duolingo and subscriptions share the same voucher and wallet totals', async (t) => {
  const { user, browser, db, gateway } = await shop(t)
  const { admin, save } = await manage(browser, db)
  const gem = (await admin('admin/dashboard')).products.find((p) => p.gemTiers)
  await save(gem, { source: 'Test fixture', rights: 'approved', stock: 1, locked: false, active: true })
  await admin('admin/vouchers', {
    id: 'GEM10',
    kind: 'percent',
    amount: 10,
    starts: Date.now() - 1000,
    ends: Date.now() + 3600000,
    minimum: 0,
    capacity: 2,
    enabled: true,
  })
  const cart = { 1: 1, [gem.id]: { gems: 80000, bonus: 6500, price: 35000 } }
  const request = {
    ...order(),
    cart,
    voucher: 'GEM10',
    amount: 66600,
    recipients: { 1: [customer.email], [gem.id]: ['learner@example.org'] },
  }
  assert.deepEqual(await user('discount', request), {
    voucher: 'GEM10',
    subtotal: 74000,
    discount: 7400,
    amount: 66600,
  })
  const deposit = await user('payments', topup(100000))
  await user('payos/webhook', await gateway.event(deposit.code))
  await user('payments', request)
  assert.equal((await user('wallet')).balance, 33400)
  assert.equal((await user('orders'))[0].total, 66600)
  assert.equal((await user('shop')).products.find((p) => p.id === gem.id).stock, 0)
})

test('plan terms add calendar months in Vietnam before days and preserve old month-only orders', () => {
  const term = require('../public/duration')
  const mixed = { months: 1, days: 11 }
  const short = { months: 0, days: 5 }
  const vn = (date) => Date.parse(date + 'T01:15:00+07:00')
  assert.equal(term.endAt(vn('2027-01-31'), mixed), vn('2027-03-11'))
  assert.equal(term.endAt(vn('2028-01-31'), mixed), vn('2028-03-11'))
  assert.equal(term.endAt(vn('2028-02-26'), short), vn('2028-03-02'))
  assert.equal(term.endAt(vn('2028-02-29'), { months: 12 }), vn('2029-02-28'))
  assert.equal(term.endAt(vn('2026-12-31'), short), vn('2027-01-05'))
  assert.equal(term.label(mixed), '1 tháng 11 ngày')
  assert.equal(term.label(short), '5 ngày')
  assert.equal(term.label({ months: 3 }), '3 tháng')
  assert.ok(term.same({ months: 3 }, { months: 3, days: 0 }))
  assert.ok(!term.same(mixed, { months: 1 }))
  assert.notEqual(term.key(mixed), term.key({ months: 0, days: 41 }))
})

test('day-only and mixed terms are distinct variants and survive checkout, delivery and later edits', async (t) => {
  const { user, admin, item, save, gateway } = await deliveryShop(t, [randomUUID()])
  const root = await item()
  for (const [months, days] of [
    [0, 0],
    [-1, 2],
    [1, -1],
    [1, 1.5],
    [0.5, 1],
    [1, '5'],
    [1, 367],
    [121, 0],
  ])
    await save(root, { months, days }, 400)
  const variant = {
    ...root,
    family: 0,
    months: 1,
    days: 11,
    delivery: 'manual',
    stock: 3,
    rights: 'approved',
    source: 'Test',
    license: 'Personal',
  }
  const mixed = await admin('admin/products', variant, 201)
  const short = await admin('admin/products', { ...variant, months: 0, days: 3 }, 201)
  await admin('admin/products', variant, 400)
  await save(root, { days: 11 }, 400)
  await save(await item(short.id), { months: 1, days: 11 }, 400)
  const listed = (await user('shop')).products
  assert.equal(listed.find((p) => p.id === short.id).months, 0)
  assert.equal(listed.find((p) => p.id === mixed.id).days, 11)
  const cart = { 0: 1, [mixed.id]: 1, [short.id]: 1 }
  const conditions = Object.fromEntries(
    listed
      .filter((p) => p.id in cart)
      .map(({ id, license, lead, months, days }) => [id, { license, lead, months, days }]),
  )
  const request = { ...order('payos'), cart, amount: 447000, conditions }
  await save(root, { days: 2 })
  await user('payments', request, 409)
  conditions[0].days = 2
  const payment = await user('payments', request)
  await save(await item(), { days: 8 })
  await save(await item(mixed.id), { days: 10 })
  await user('payos/webhook', await gateway.event(payment.code))
  const receipt = await user('orders/' + payment.orderId + '/delivery')
  const orderItems = (await user('orders'))[0].items
  for (const items of [receipt.items, orderItems])
    assert.deepEqual(
      items.map((i) => [i.months, i.days]),
      [
        [1, 2],
        [1, 11],
        [0, 3],
      ],
    )
})

test('Excel import compares both term fields and still supports month-only templates', async (t) => {
  const { browser, db } = await shop(t)
  const { admin } = await manage(browser, db)
  const basic = { name: 'Flexible plan', price: 5000, desc: 'Test', category: 'AI', quantity: 1 }
  const rows = [
    { ...basic, months: 1 },
    { ...basic, months: 1, days: 11 },
    { ...basic, days: 5 },
  ]
  const batch = randomUUID()
  await admin('admin/import', { batch, rows: [...rows, { ...rows[0], days: 0 }] }, 400)
  await admin('admin/import', { batch, rows: [...rows, { ...basic, days: 0 }] }, 400)
  await admin('admin/import', { batch, rows })
  const items = (await admin('admin/dashboard')).products.filter((p) => p.name === basic.name)
  assert.deepEqual(
    items.map((p) => [p.months, p.days]),
    [
      [1, 0],
      [1, 11],
      [0, 5],
    ],
  )
})

test('duration variants use separate inventory, reject duplicate durations and keep original product unchanged', async (t) => {
  const { browser, db, user } = await shop(t)
  const { admin, item } = await manage(browser, db)
  const original = await item()
  const variant = {
    ...original,
    family: 0,
    months: 3,
    price: 210000,
    stock: 2,
    rights: 'approved',
    source: 'Sample',
    license: 'Demo',
  }
  const { id } = await admin('admin/products', variant, 201)
  await admin('admin/products', variant, 400)
  const p = await user('payments', { ...order('payos'), amount: 210000, cart: { [id]: 1 } })
  assert.equal((await item(id)).stock, 1)
  assert.equal((await item()).stock, original.stock)
  assert.equal((await user('orders'))[0].items[0].months, 3)
  await user('payments/' + p.code + '/cancel', {})
  assert.equal((await item(id)).stock, 2)
})

test('owner verifies Google separately, grants Gmail send only on request and uses it for OTP', async (t) => {
  const env = { APP_URL: 'https://store.example', PROMART_CONFIG_KEY: randomUUID() }
  const { db, url, user, browser } = await shop(t, bank(), env)
  const post = (path, body, cookie = '') =>
    fetch(url + path, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const auth = await post('admin/auth', { ...customer, register: true, invite: await invite(db) })
  const adminCookie = auth.headers.get('set-cookie').split(';')[0]
  const connect = (body) => post('admin/connections', { password: customer.password, ...body }, adminCookie)
  const clientId = '100000-demo.apps.googleusercontent.com'
  const secret = randomUUID(),
    refresh = randomUUID()
  const scope = 'https://www.googleapis.com/auth/gmail.send'
  const google = { action: 'google', clientId, secret }
  const setup = async (data) => {
    const r = await connect(data)
    assert.equal(r.status, 200)
    const address = new URL((await r.json()).url)
    const state = address.searchParams.get('state')
    const cookie = r.headers.get('set-cookie').split(';')[0]
    assert.match(cookie, /^provider_flow=/)
    assert.match(state, /^setup-/)
    assert.equal(address.searchParams.get('code_challenge_method'), 'S256')
    assert.equal(address.searchParams.get('redirect_uri'), env.APP_URL + '/api/google/callback')
    assert.ok(!address.href.includes(secret))
    const complete = async (value = cookie) =>
      (
        await fetch(url + 'google/callback?code=mock&state=' + state, {
          headers: { cookie: value },
          redirect: 'manual',
        })
      ).headers.get('location')
    return { address, complete }
  }
  const proto = require('google-auth-library').OAuth2Client.prototype
  t.mock.method(proto, 'getToken', async ({ codeVerifier }) => {
    assert.ok(codeVerifier)
    return { tokens: { id_token: 'stub', refresh_token: refresh, scope } }
  })
  t.mock.method(proto, 'verifyIdToken', async ({ audience }) => {
    assert.equal(audience, clientId)
    return { getPayload: () => ({ email_verified: true, email: 'shop@gmail.com', sub: 'sample' }) }
  })
  const sent = []
  let failDelivery = false
  t.mock.method(proto, 'request', async function ({ url, data }) {
    assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    assert.equal(this.credentials.refresh_token, refresh)
    if (failDelivery) throw Error()
    sent.push(Buffer.from(data.raw, 'base64url').toString())
    return { data: { id: 'sample' } }
  })
  await user('admin/connections', {}, 401)
  assert.equal((await connect({ ...google, password: 'wrong' })).status, 403)
  const first = await setup(google)
  assert.equal(first.address.searchParams.get('scope'), 'openid email')
  assert.ok(!JSON.stringify(await db.rows('challenges')).includes(secret))
  assert.equal(await first.complete(''), '/admin#ket-noi-error')
  assert.equal(await first.complete(), '/admin#ket-noi-google')
  assert.equal(await first.complete(), '/admin#ket-noi-expired')
  assert.deepEqual((await user('shop')).connections, { google: true, mail: false, mfa: true })
  assert.equal((await db.rows('users')).length, 1)
  const guest = await browser()('google/start', { terms })
  assert.equal(new URL(guest.url).searchParams.get('client_id'), clientId)
  assert.ok(!guest.url.includes('gmail.send'))
  assert.equal(sent.length, 0)
  const gmail = await setup({ action: 'gmail' })
  assert.equal(gmail.address.searchParams.get('access_type'), 'offline')
  assert.equal(gmail.address.searchParams.get('scope'), 'openid email ' + scope)
  assert.equal(await gmail.complete(), '/admin#ket-noi-gmail')
  assert.equal(sent.length, 1)
  assert.match(sent[0], /To: shop@gmail.com/)
  const current = await db.one('provider_settings', { id: 1 })
  failDelivery = true
  assert.equal(await (await setup({ action: 'gmail' })).complete(), '/admin#ket-noi-delivery')
  assert.deepEqual(await db.one('provider_settings', { id: 1 }), current)
  failDelivery = false
  await user('otp/request', { purpose: 'verify' })
  assert.match(sent[1], /To: customer@example.org/)
  const otp = Buffer.from(sent[1].split('\r\n\r\n')[1], 'base64').toString().match(/\d{6}/)[0]
  await user('otp/confirm', { purpose: 'verify', otp })
  const site = await user('shop')
  assert.equal(site.connections.mail, true)
  assert.ok(!JSON.stringify(site).includes('shop@gmail.com'))
  const dashboard = await (await fetch(url + 'admin/dashboard', { headers: { cookie: adminCookie } })).json()
  assert.equal(dashboard.providers.mailType, 'gmail')
  t.mock.method(proto, 'getAccessToken', async () => ({ token: 'fake-token' }))
  t.mock.method(proto, 'getTokenInfo', async () => ({ scopes: [scope] }))
  const health = await (await fetch(url + 'admin/health', { headers: { cookie: adminCookie } })).json()
  assert.equal(health.items[2].state, 'ok')
  assert.equal(sent.length, 2)
  for (const text of [JSON.stringify(dashboard), JSON.stringify(current), JSON.stringify(site)]) {
    assert.ok(!text.includes(secret) && !text.includes(refresh))
  }
  const stale = await setup(google)
  assert.equal((await connect({ action: 'removeGoogle' })).status, 200)
  assert.equal(await stale.complete(), '/admin#ket-noi-expired')
  assert.deepEqual((await user('shop')).connections, { google: false, mail: false, mfa: true })
})

test('Resend setup tests delivery, encrypts configuration across restarts and respects environment overrides', async (t) => {
  const env = { PROMART_CONFIG_KEY: randomUUID() }
  const { db, user, browser } = await shop(t, bank(), env)
  const { admin } = await manage(browser, db)
  const key = 're_' + randomUUID()
  const settings = {
    action: 'resend',
    key,
    from: 'shop@store.example',
    recipient: 'owner@store.example',
    password: customer.password,
  }
  const old = global.fetch
  let accepted = false
  const mail = []
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url !== 'https://api.resend.com/emails') return old(url, opts)
    assert.equal(opts.headers.Authorization, 'Bearer ' + key)
    mail.push(JSON.parse(opts.body))
    return Response.json({}, { status: accepted ? 200 : 403 })
  })
  await admin('admin/connections', { ...settings, from: 'test@resend.dev' }, 400)
  await admin('admin/connections', settings, 502)
  assert.equal((await user('shop')).connections.mail, false)
  accepted = true
  await admin('admin/connections', settings)
  assert.equal(mail.length, 2)
  assert.deepEqual(mail[1].to, [settings.recipient])
  const view = await admin('admin/dashboard')
  assert.equal(view.providers.mailType, 'resend')
  assert.ok(!JSON.stringify(view).includes(key))
  assert.ok(!JSON.stringify(await db.rows('provider_settings')).includes(key))
  const access = require('../identity').identity(db, env, false)
  await access.providers.refresh()
  assert.equal(access.ready.mail, true)
  assert.equal(access.providers.status().sender, settings.from)
  await admin('admin/connections', { action: 'removeMail', password: customer.password })
  await access.providers.refresh()
  assert.equal(access.ready.mail, false)
  const managed = await shop(t, bank(), {
    ...env,
    RESEND_API_KEY: 'configured-on-server',
    GOOGLE_CLIENT_ID: 'render',
  })
  const owner = (await manage(managed.browser, managed.db)).admin
  await owner('admin/connections', settings, 409)
  await owner('admin/connections', { action: 'removeGoogle', password: customer.password }, 409)
})

test('top-up bonuses are quoted on the server, capped, frozen at QR creation and credited once', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin } = await manage(browser, db)
  const campaign = {
    name: 'Tết',
    enabled: true,
    percent: 20,
    minimum: 100000,
    cap: 17000,
    starts: Date.now() - 5000,
    ends: Date.now() + 800000,
  }
  await admin('admin/campaigns', { ...campaign, percent: 101 }, 400)
  await admin('admin/campaigns', { ...campaign, starts: campaign.ends }, 400)
  await admin('admin/campaigns', campaign)
  await admin('admin/campaigns', { ...campaign, percent: 10, cap: 99999, name: 'B' })
  const low = await user('payments', { ...topup(50000), bonus: 10000 })
  assert.equal(low.bonus, 0)
  await user('payments', { ...topup(), expectedBonus: 999999 }, 409)
  const deposit = topup()
  const pay = await user('payments', { ...deposit, expectedBonus: 20000 })
  assert.equal(pay.bonus, 20000)
  assert.equal(pay.amount, 200000)
  assert.equal((await user('wallet')).balance, 0)
  for (const c of (await admin('admin/dashboard')).campaigns)
    await admin('admin/campaigns', { ...c, enabled: false })
  assert.equal((await user('payments', deposit)).code, pay.code)
  const event = await gateway.event(pay.code)
  await Promise.all([user('payos/webhook', event), user('payos/webhook', event)])
  const ledger = await user('wallet')
  assert.equal(ledger.balance, 220000)
  assert.equal(ledger.history.find((p) => p.code === pay.code).bonus, 20000)
  assert.equal((await db.rows('wallet_entries')).length, 1)
  assert.equal((await user('payments', topup())).bonus, 0)
  assert.equal((await user('payments', order())).bonus, 0)
  assert.equal((await user('wallet')).balance, 71000)
})
test('signup gift is assigned only to new users, restored on cancellation and consumed once', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin } = await manage(browser, db)
  const voucher = {
    id: 'NEW10',
    kind: 'percent',
    welcome: true,
    enabled: true,
    capacity: 25,
    amount: 10,
    minimum: 0,
    starts: Date.now() - 5000,
    ends: Date.now() + 900000,
  }
  await admin('admin/vouchers', voucher)
  await admin('admin/vouchers', { ...voucher, id: 'ALSO' }, 400)
  await admin('admin/vouchers', { ...voucher, welcome: false }, 400)
  const buy = { ...order('payos'), voucher: voucher.id, amount: 134100 }
  assert.equal((await user('shop')).gift, null)
  await user('discount', buy, 403)
  await user('payments', buy, 403)
  const newcomer = browser()
  await newcomer('auth', { ...customer, email: 'alice@example.org', register: true })
  assert.equal((await newcomer('shop')).gift.id, voucher.id)
  await newcomer('payments', { ...buy, amount: 1 }, 409)
  assert.equal((await newcomer('discount', buy)).discount, 14900)
  const p = await newcomer('payments', buy)
  await newcomer('payments', { ...buy, key: randomUUID() }, 403)
  assert.equal((await newcomer('shop')).gift, null)
  await newcomer('payments/' + p.code + '/cancel', {})
  assert.ok((await newcomer('shop')).gift)
  const paid = await newcomer('payments', { ...buy, key: randomUUID() })
  await user('payos/webhook', await gateway.event(paid.code))
  assert.equal((await db.one('vouchers', { id: voucher.id })).used, 1)
  await newcomer('discount', buy, 403)
  await newcomer('payments', { ...buy, key: randomUUID() }, 403)
})
test('live stats deduplicate browser days, include only settled purchases, separate bonuses and handle unknown costs', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const visit = randomUUID()
  await user('admin/live', null, 401)
  await user('visit', { visit: 'invalid' })
  await user('visit', { visit })
  await user('visit', { visit })
  await user('visit', { visit: randomUUID() })
  await save(await item(), { cost: 50000 })
  const a = await user('payments', { ...order('payos'), visit })
  const b = await user('payments', { ...order('payos'), visit })
  const deposit = await user('payments', topup())
  for (const p of [a, b, deposit]) await user('payos/webhook', await gateway.event(p.code))
  await save(await item(), { cost: null })
  await user('payments', { ...order(), visit })
  await user('payments', { ...order('payos'), visit })
  assert.equal((await db.rows('traffic_links')).length, 1)
  assert.ok((await db.rows('payments')).every((p) => !p.visit))
  const live = await admin('admin/live?days=7')
  assert.equal(live.online, 2)
  assert.equal(live.buckets.length, 7)
  assert.deepEqual(live.totals, {
    orders: 3,
    converted: 1,
    visits: 2,
    revenue: 447000,
    profit: 198000,
    missing: 1,
    bonus: 0,
  })
  assert.ok(!JSON.stringify(live).includes(visit))
  assert.ok(!JSON.stringify(await db.rows('traffic')).includes(customer.email))
  const old = (await db.rows('traffic'))[0]
  await db.update('traffic', { id: old.id }, { seen: Date.now() - 61000 })
  assert.equal((await admin('admin/live?days=1')).online, 1)
})
test('supplier cost and bulk import are private, atomic, version-checked and support encrypted stock', async (t) => {
  const { db, user, browser } = await shop(t, bank(), { PROMART_CONFIG_KEY: randomUUID() })
  const { admin, item, save } = await manage(browser, db)
  const fields = { name: 'Private Source', contact: 'Internal', note: 'Only shop', active: true }
  const { id: supplier } = await admin('admin/suppliers', fields)
  await save(await item(), {
    supplier,
    cost: 12000,
    source: 'Verified',
    rights: 'approved',
    license: 'Personal',
  })
  const p = await item()
  const increase = { id: 0, version: p.version, quantity: 3, supplier, cost: 23000 }
  const add = {
    name: 'Excel product',
    quantity: 2,
    price: 50000,
    months: 2,
    desc: 'Manual',
    category: 'AI',
    supplier,
    cost: 30000,
  }
  const batch = randomUUID()
  await admin('admin/import', { batch, rows: [increase, { ...add, quantity: -1 }] }, 400)
  assert.equal((await item()).stock, p.stock)
  await admin('admin/import', { batch, rows: [increase, add] })
  await admin('admin/import', { batch, rows: [increase, add] }, 409)
  await admin('admin/import', { batch: randomUUID(), rows: [increase] }, 409)
  assert.equal((await item()).stock, p.stock + 3)
  assert.equal((await item()).cost, 23000)
  const entries = await admin('admin/purchases')
  assert.ok(entries.some((v) => v.quantity === 3 && v.cost === 23000 && v.product === 0))
  const visible = JSON.stringify(await user('shop'))
  assert.ok(!visible.includes(supplier) && !visible.includes(add.name) && !visible.includes('Private Source'))
  const added = (await admin('admin/dashboard')).products.find((p) => p.name === add.name)
  assert.equal(added.active, false)
  assert.equal(added.rights, 'pending')
  const auto = { ...add, name: 'Automatic', units: 'sample-1\nsample-2' }
  await admin('admin/import', { batch: randomUUID(), rows: [auto] })
  const autoStock = (await admin('admin/dashboard')).products.find((p) => p.name === auto.name)
  assert.equal(autoStock.delivery, 'auto')
  assert.equal(autoStock.stock, 2)
  assert.ok(!JSON.stringify(await db.rows('delivery_units')).includes('sample-1'))
  await admin(
    'admin/import',
    {
      batch: randomUUID(),
      rows: [{ id: autoStock.id, version: autoStock.version, quantity: 1, units: 'sample-2' }],
    },
    409,
  )
  await admin('admin/suppliers', { ...fields, id: supplier, version: 1, active: false })
  await admin('admin/import', { batch: randomUUID(), rows: [{ ...add, name: 'New item' }] }, 400)
  const latest = await item()
  await save(latest, { stock: latest.stock + 2 }, 400)
  assert.equal((await item()).stock, latest.stock)
})
test('site metadata is escaped, maintenance blocks new purchases and preserves payment callbacks, accounts and admin', async (t) => {
  const { db, user, browser, gateway, url } = await shop(t, bank(), { APP_URL: 'https://store.example' })
  const { admin } = await manage(browser, db)
  const origin = url.slice(0, -5)
  const settings = (await admin('admin/dashboard')).site
  const code = (await user('payments', topup())).code
  await admin('admin/site', { ...settings, hidden: ['catalog'] }, 400)
  const image = await require('sharp')({
    create: { width: 10, height: 12, channels: 3, background: '#119977' },
  })
    .png()
    .toBuffer()
  const patch = {
    ...settings,
    title: '<script>bad()</script>',
    description: 'A "title"',
    shareImage: 'data:image/png;base64,' + image.toString('base64'),
    columns: 3,
    hidden: ['hero'],
  }
  await admin('admin/site', patch)
  await admin('admin/site', patch, 409)
  const html = await (await fetch(origin + '/')).text()
  assert.match(html, /&lt;script&gt;bad/)
  assert.ok(!html.includes(patch.title))
  assert.match(html, /og:image" content="https:\/\/store.example\/chia-se.jpg/)
  assert.ok(html.includes('data-off="hero"'))
  const meta = await require('sharp')(
    Buffer.from(await (await fetch(origin + '/chia-se.jpg')).arrayBuffer()),
  ).metadata()
  assert.equal(meta.width, 1200)
  assert.equal(meta.height, 630)
  await admin('admin/site', { ...(await admin('admin/dashboard')).site, maintenance: true })
  for (const path of ['/', '/index.html']) assert.equal((await fetch(origin + path)).status, 503)
  for (const path of ['/admin', '/tai-khoan', '/healthz', '/?payment=' + code])
    assert.equal((await fetch(origin + path)).status, 200)
  await user('payments', topup(), 503)
  await user('payments', order('payos'), 503)
  await user('payos/webhook', await gateway.event(code))
  assert.equal((await user('wallet')).balance, 200000)
  assert.equal((await user('shop')).products.length, 0)
  await admin('admin/site', { ...(await admin('admin/dashboard')).site, maintenance: false })
  await user('payments', order())
})
test('system checks require owner, only read a signed payment and never send email', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin } = await manage(browser, db)
  const staff = browser()
  const person = { email: 'sales@example.org', password: randomUUID() }
  await admin('admin/staff', { ...person, role: 'catalog', current: customer.password })
  await staff('admin/auth', person)
  for (const path of ['live', 'health', 'purchases']) await staff('admin/' + path, null, 403)
  for (const path of ['site', 'suppliers', 'import', 'campaigns']) await staff('admin/' + path, {}, 403)
  assert.equal((await admin('admin/health')).items[1].state, 'idle')
  const payment = await user('payments', topup())
  const checks = (await admin('admin/health')).items
  assert.deepEqual(
    checks.map((x) => x.state),
    ['ok', 'ok', 'idle'],
  )
  assert.equal(gateway.links.size, 1)
  assert.equal((await user('payments/' + payment.code)).status, 'pending')
  assert.equal((await db.rows('outbox')).length, 0)
})

test('admin audit flush waits for the final HTTP status to be persisted', async (t) => {
  const { db, browser, flushAudit } = await shop(t)
  const { admin } = await manage(browser, db)
  const realInsert = db.insert.bind(db)
  const gate = Promise.withResolvers()
  t.mock.method(db, 'insert', async (table, row) => {
    if (table === 'audit' && row.action.startsWith('/campaigns')) await gate.promise
    return realInsert(table, row)
  })
  try {
    await admin('admin/campaigns', {}, 400)
    let flushed = false
    const pending = flushAudit().then(() => {
      flushed = true
    })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(flushed, false)
    gate.resolve()
    await pending
    assert.ok((await db.rows('audit')).some((row) => row.action === '/campaigns · 400'))
  } finally {
    gate.resolve()
  }
})

test('zero orders require a legitimate voucher, deliver once and never debit a wallet or create a QR', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const voucher = {
    id: 'FREE100%',
    kind: 'percent',
    amount: '100%',
    starts: Date.now() - 10000,
    ends: Date.now() + 600000,
    minimum: 0,
    capacity: 1,
    enabled: true,
  }
  await admin('admin/vouchers', voucher)
  await save(await item(), { stock: 1 })
  const checkout = { ...order('free'), voucher: voucher.id, amount: 0 }
  assert.equal((await user('discount', checkout)).amount, 0)
  await user('payments', { ...checkout, voucher: '' }, 400)
  await user('payments', { ...checkout, method: 'wallet', voucher: '' }, 409)
  await user('payments', { ...checkout, amount: 149000 }, 400)
  await user('payments', { ...checkout, terms: null }, 400)
  const first = await user('payments', checkout)
  assert.equal(first.method, 'free')
  assert.equal(first.status, 'paid')
  assert.equal(first.amount, 0)
  assert.equal(first.balance, 0)
  assert.equal((await user('payments', checkout)).code, first.code)
  assert.equal((await item()).stock, 0)
  assert.equal((await item()).reserved, 0)
  assert.equal((await db.one('vouchers', { id: voucher.id })).used, 1)
  assert.equal(gateway.links.size, 0)
  assert.deepEqual((await user('wallet')).entries, [])
  assert.equal((await user('shop')).products[0].rank, null)
  assert.equal((await user('orders'))[0].state, 'Đã thanh toán')
  await admin('admin/orders/' + first.orderId + '/complete', {})
  assert.equal((await user('orders'))[0].state, 'Hoàn tất')
  await admin('admin/vouchers', { ...voucher, id: 'EXACT', kind: 'fixed', amount: 39000 })
  const second = await user('payments', { ...order('payos'), cart: { 1: 1 }, voucher: 'EXACT', amount: 0 })
  assert.equal(second.status, 'paid')
  assert.equal(second.method, 'free')
  assert.equal(gateway.links.size, 0)
  await user('payments', { ...checkout, key: randomUUID(), cart: { 2: 1 } }, 400)
})

test('wallet ledger uses settled movement timestamps, excludes direct payment and ranks net sales', async (t) => {
  const { user, browser, gateway } = await shop(t)
  const deposit = await user('payments', topup())
  await user('payos/webhook', await gateway.event(deposit.code))
  const direct = await user('payments', { ...order('payos'), cart: { 1: 2 }, amount: 78000 })
  await user('payos/webhook', await gateway.event(direct.code))
  const purchase = await user('payments', order())
  const wallet = await user('wallet')
  assert.equal(wallet.balance, 51000)
  assert.deepEqual(
    wallet.entries.map((p) => [p.code, p.before, p.delta, p.after]),
    [
      [purchase.code, 200000, -149000, 51000],
      [deposit.code, 0, 200000, 200000],
    ],
  )
  const items = (await user('shop')).products
  assert.deepEqual(
    items.slice(0, 3).map((p) => p.rank),
    [1, 2, null],
  )
  assert.equal(items[1].sold, 2)
  const other = browser()
  await other('auth', { ...customer, email: 'nobody@example.com', register: true })
  assert.deepEqual((await other('wallet')).entries, [])
})

test('each product in an order has an independent warranty history, even when reopened', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin } = await manage(browser, db)
  const p = await user('payments', { ...order('payos'), cart: { 0: 1, 1: 1 }, amount: 188000 })
  await user('payos/webhook', await gateway.event(p.code))
  const request = { id: p.orderId, issue: 'Nâng cấp chưa hoạt động', product: 0 }
  await user('warranty', { ...request, product: 2 }, 400)
  await user('warranty', request)
  await user('warranty', request, 409)
  await user('warranty', { ...request, product: 1 })
  const cases = (await user('member')).cases
  assert.equal(cases.length, 2)
  const id = cases.find((c) => c.product === 1).id
  await admin('admin/warranty', { id, state: 'working', reply: 'Đang kiểm tra' })
  await admin('admin/warranty', { id, state: 'closed', reply: 'Đã khắc phục' })
  await user('warranty', { ...request, product: 1 })
  assert.equal((await user('member')).cases.length, 3)
  const messages = (await user('orders'))[0].messages
  assert.deepEqual(
    messages.filter((m) => m.ticket === id).map((m) => m.stage),
    ['open', 'working', 'closed'],
  )
})

test('sensitive OTP is single use, session and action specific. Restock mail requires explicit verified opt-in', async (t) => {
  const sent = []
  const orig = global.fetch
  t.after(() => (global.fetch = orig))
  global.fetch = async (url, opts) => {
    if (String(url) !== 'https://api.resend.com/emails') return orig(url, opts)
    sent.push(JSON.parse(opts.body))
    return Response.json({ ok: true })
  }
  const { user, browser, db, sweep } = await shop(t, bank(), {
    APP_URL: 'https://store.example',
    RESEND_API_KEY: 'mock',
    MAIL_FROM: 'test@example.com',
  })
  const { admin, item, save } = await manage(browser, db)
  await save(await item(), { stock: 0 })
  const watch = { product: 0, enabled: true }
  await user('watch', watch, 403)
  const profile = { name: 'Quốc Chiến', color: 'blue' }
  await user('profile', profile, 403)
  await user('otp/request', { purpose: 'profile' })
  const otp = sent[0].text.match(/\d{6}/)[0]
  const other = browser()
  await other('auth', customer)
  await other('profile', { ...profile, otp }, 403)
  const change = { current: customer.password, password: randomUUID() }
  await user('profile/password', { ...change, otp }, 403)
  await user('profile', { ...profile, otp })
  await user('profile', { ...profile, name: 'Other', otp }, 403)
  await user('watch', watch)
  await user('watch', watch)
  await sweep()
  assert.equal(sent.length, 1)
  await save(await item(), { stock: 2, locked: true })
  await sweep()
  assert.equal(sent.length, 1)
  await save(await item(), { locked: false })
  await sweep()
  await sweep()
  assert.equal(sent.length, 2)
  assert.match(sent[1].text, /product=0/)
  assert.deepEqual((await user('member')).watches, [])
  await user('otp/request', { purpose: 'password' })
  await user('profile/password', { ...change, otp: sent.at(-1).text.match(/\d{6}/)[0] })
  await other('profile', null, 401)
  await admin('admin/products/0', { ...(await item()), media: { video: 'javascript:bad' } }, 400)
  const data =
    'data:image/png;base64,' +
    (
      await require('sharp')({ create: { width: 32, height: 32, channels: 3, background: 'red' } })
        .png()
        .toBuffer()
    ).toString('base64')
  await save(await item(), { media: { images: [data], video: 'https://example.org/movie.mp4' } })
  assert.match((await user('media/0')).images[0], /^data:image\/webp/)
  assert.equal((await user('media/0')).video, 'https://example.org/movie.mp4')
  await save(await item(), { active: false })
  await user('media/0', null, 404)
})

test('Web Push validates endpoints, signs and encrypts messages and stops on logout or subscription expiry', async (t) => {
  const sends = []
  const notifications = require('../notifications')
  const install = notifications.install
  t.mock.method(notifications, 'install', (...args) =>
    install(...args, async (sub, payload, opts) => {
      const details = require('web-push').generateRequestDetails(sub, payload, opts)
      sends.push({ details, payload })
      if (sends.length === 2) throw Object.assign(Error('Gone'), { statusCode: 410 })
    }),
  )
  const { db, user, browser, sweep, gateway } = await shop(t, bank(), {
    APP_URL: 'https://store.example',
    PROMART_CONFIG_KEY: randomUUID(),
  })
  await browser()('push/key', null, 401)
  const key = await user('push/key')
  assert.equal(key.key, (await user('push/key')).key)
  const crypto = require('node:crypto')
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/example',
    keys: {
      p256dh: require('web-push').generateVAPIDKeys().publicKey,
      auth: crypto.randomBytes(16).toString('base64url'),
    },
  }
  await user(
    'push',
    { action: 'on', subscription: { ...subscription, endpoint: 'https://example.org' } },
    400,
  )
  await user('push', { action: 'on', subscription })
  assert.equal((await user('push', { action: 'status', subscription })).active, true)
  assert.ok(!JSON.stringify(await db.rows('push_devices')).includes(subscription.keys.auth))
  const p = await user('payments', topup())
  const event = await gateway.event(p.code)
  await user('payos/webhook', event)
  await user('payos/webhook', event)
  await sweep()
  assert.equal(sends.length, 1)
  assert.ok(!sends[0].details.body.toString().includes('Nạp ví'))
  assert.equal(JSON.parse(sends[0].payload).tab, 'giao-dich')
  assert.equal((await db.rows('push_queue')).length, 0)
  await notifications.queue(db, customer.email, 'thử', 'bao-mat')
  await sweep()
  assert.equal(sends.length, 2)
  assert.equal((await db.rows('push_devices')).length, 0)
  await user('push', { action: 'on', subscription })
  await notifications.queue(db, customer.email, 'thử', 'bao-mat')
  await user('logout', {})
  await sweep()
  assert.equal(sends.length, 2)
  assert.equal((await db.rows('push_devices')).length, 0)
})

test('Passkey challenges require a trusted origin and enrollments need a session-bound OTP', async (t) => {
  const { db, user, url } = await shop(t, bank(), {
    APP_URL: 'https://store.example',
    PROMART_CONFIG_KEY: randomUUID(),
    RESEND_API_KEY: 'test',
    MAIL_FROM: 'test@example.org',
  })
  await user('passkeys/register', {}, 403)
  const post = (path, origin, cookie = '', body = {}) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, cookie },
      body: JSON.stringify(body),
    })
  const origin = 'https://store.example'
  const auth = await post('auth', origin, '', customer)
  const sid = auth.headers.get('set-cookie').split(';')[0]
  assert.equal((await post('passkeys/register', origin, sid)).status, 403)
  assert.equal((await post('passkeys/login', 'https://unknown.example')).status, 403)
  const start = await post('passkeys/login', origin)
  assert.equal((await start.json()).rpId, 'store.example')
  const flow = start.headers.get('set-cookie').split(';')[0]
  assert.equal((await post('passkeys/verify', origin, flow, { response: { id: 'missing' } })).status, 400)
  assert.equal((await db.rows('challenges')).length, 0)
  assert.equal((await db.rows('passkeys')).length, 0)
})

test('a free automatic product releases the encrypted unit to its owner, not a duplicate caller', async (t) => {
  const secret = randomUUID()
  const { user, admin, browser, gateway, item } = await deliveryShop(t, [secret])
  await admin('admin/vouchers', {
    id: 'GIFT',
    kind: 'percent',
    amount: 100,
    starts: Date.now() - 10000,
    ends: Date.now() + 600000,
    minimum: 0,
    capacity: 2,
    enabled: true,
  })
  const checkout = { ...order('free'), voucher: 'GIFT', amount: 0 }
  const p = await user('payments', checkout)
  assert.equal(p.instant, true)
  assert.equal((await user('payments', checkout)).code, p.code)
  const path = 'orders/' + p.orderId + '/delivery'
  assert.deepEqual((await user(path)).items[0].values, [secret])
  assert.equal((await item()).stock, 0)
  assert.equal((await user('orders'))[0].state, 'Hoàn tất')
  const guest = browser()
  await guest('auth', { ...customer, email: 'newuser@example.org', register: true })
  await guest(path, null, 404)
  await guest('payments', { ...checkout, key: randomUUID() }, 409)
  assert.equal(gateway.links.size, 0)
  assert.equal((await admin('admin/dashboard')).vouchers[0].used, 1)
})
test('old SQLite positive-only payments migrate with intact wallet history and references', async (t) => {
  const fs = require('node:fs')
  const dir = fs.mkdtempSync(require('node:os').tmpdir() + '/promart-')
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const path = dir + '/shop.sqlite'
  const old = new (require('node:sqlite').DatabaseSync)(path)
  old.exec(`CREATE TABLE payments(code INTEGER PRIMARY KEY,email TEXT,request_key TEXT,order_id TEXT,method TEXT,amount INTEGER CHECK(amount>0),status TEXT,link_id TEXT,link_data TEXT,created INTEGER,paid_at INTEGER);
 CREATE TABLE users(email TEXT PRIMARY KEY,salt TEXT,hash TEXT);
 INSERT INTO users(email) VALUES('test@example.org');
 INSERT INTO payments VALUES(1,'test@example.org','req',NULL,'payos',50000,'paid',NULL,NULL,10,20);
 CREATE TABLE wallet_entries(code INTEGER PRIMARY KEY REFERENCES payments,email TEXT,delta INTEGER,created INTEGER);
 INSERT INTO wallet_entries VALUES(1,'test@example.org',50000,20);`)
  old.close()
  const migrated = openDatabase(path)
  try {
    assert.equal(sqliteStore(migrated).balance('test@example.org'), 50000)
    assert.equal(migrated.prepare('SELECT amount FROM payments WHERE code=1').get().amount, 50000)
    assert.equal(migrated.prepare('PRAGMA foreign_key_check').get(), undefined)
    assert.throws(() => migrated.exec('DELETE FROM payments'), /FOREIGN KEY/)
  } finally {
    migrated.close()
  }
})

test('descriptions are scoped to each product, preserved during price and media edits and removable', async (t) => {
  const { db, user, browser } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const spec = {
    kind: 'table',
    rows: [
      ['Bộ nhớ', 'Dung lượng dùng chung'],
      ['Thiết bị', 'Điện thoại, máy tính'],
    ],
  }
  const p = await item()
  await user('admin/products/0', null, 401)
  await user('admin/products/0', { ...p, media: { spec, video: '' } }, 401)
  await save(p, { media: { spec, video: '' } })
  assert.deepEqual((await user('media/0')).spec, spec)
  assert.deepEqual((await admin('admin/products/0')).spec, spec)
  assert.equal((await user('media/1')).spec, null)
  assert.equal((await admin('admin/dashboard')).media[0].specKind, 'table')
  assert.ok(!JSON.stringify(await user('shop')).includes('Dung lượng dùng chung'))
  await save(p, { media: { video: '', spec: null } }, 409)
  await save(await item(), { price: 100000, media: { video: 'https://example.org/clip.mp4' } })
  assert.deepEqual((await user('media/0')).spec, spec)
  await save(await item(), { active: false })
  await user('media/0', null, 404)
  assert.deepEqual((await admin('admin/products/0')).spec, spec)
  await save(await item(), { active: true, media: { video: 'https://example.org/clip.mp4', spec: null } })
  const media = await user('media/0')
  assert.equal(media.spec, null)
  assert.equal(media.video, 'https://example.org/clip.mp4')
  const text = { kind: 'text', text: 'Hướng dẫn\nNội dung thứ hai' }
  const { id } = await admin('admin/products', { ...p, name: 'Mẫu', media: { spec: text, video: '' } }, 201)
  assert.deepEqual((await user('media/' + id)).spec, text)
  const viewer = { email: 'supporter@example.org', password: randomUUID() }
  await admin('admin/staff', { ...viewer, current: customer.password, role: 'support' })
  const staff = browser()
  await staff('admin/auth', viewer)
  await staff('admin/products/0', null, 403)
})

test('description pages are reencoded as images and invalid uploads leave the existing data intact', async (t) => {
  const { db, user, browser } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const png = await require('sharp')({
    create: { width: 60, height: 50, channels: 3, background: '#6288ff' },
  })
    .png()
    .toBuffer()
  const page = 'data:image/png;base64,' + png.toString('base64')
  await save(await item(), {
    media: { video: '', images: [page], spec: { kind: 'pages', pages: [page, page] } },
  })
  const before = await user('media/0')
  assert.equal(before.images.length, 1)
  assert.equal(before.spec.pages.length, 2)
  assert.match(before.spec.pages[0], /^data:image\/webp;base64,/)
  const current = await item()
  for (const spec of [
    { kind: 'html', text: '<b>test</b>' },
    { kind: 'pages', pages: ['data:application/pdf;base64,AAAA'] },
    { kind: 'pages', pages: ['data:image/webp;base64,AAAA'] },
    { kind: 'pages', pages: Array(6).fill(page) },
    { kind: 'table', rows: [['a', 'b', 'c']] },
    { kind: 'table', rows: [['a', ' ']] },
    { kind: 'table', rows: Array(61).fill(['a', 'b']) },
    { kind: 'table', rows: [['a', 'b'.repeat(2001)]] },
    { kind: 'text', text: 'x'.repeat(30001) },
  ])
    await save(current, { media: { video: '', spec } }, 400)
  assert.deepEqual(await user('media/0'), before)
  await save(current, { media: { video: '', spec: { kind: 'text', text: 'Dòng một\nDòng hai' } } })
  assert.equal((await user('media/0')).images.length, 1)
})

test('owner daily product report uses Vietnam payment day, actual quantity, frozen prices and line costs', async (t) => {
  const { db, user, browser, gateway } = await shop(t)
  const { admin, item, save } = await manage(browser, db)
  const path = 'admin/sales?date='
  await user(path + '2027-01-01', null, 401)
  const staff = browser()
  const invitee = { email: 'service@example.org', password: randomUUID() }
  await admin('admin/staff', { ...invitee, current: customer.password, role: 'support' })
  await staff('admin/auth', invitee)
  await staff(path + '2027-01-01', null, 403)
  for (const date of ['', '2027-02-29', '2027-1-1', 'invalid', '2027-01-01&date=2027-01-02'])
    await admin(path + date, null, 400)
  const now = Date.now()
  await save(await item(1), {
    cost: 15000,
    sale_price: 30000,
    sale_start: now - 1000,
    sale_end: now + 900000,
  })
  await save(await item(2), { cost: 91000 })
  await admin('admin/vouchers', {
    id: 'SAVE10',
    kind: 'percent',
    amount: 10,
    starts: now - 1000,
    ends: now + 900000,
    minimum: 1000,
    capacity: 1,
    enabled: true,
  })
  const p = await user('payments', {
    ...order('payos'),
    cart: { 1: 2, 2: 1 },
    voucher: 'SAVE10',
    amount: 143100,
  })
  await save(await item(1), { cost: 18000 })
  await user('payments', order('payos'))
  const deposit = await user('payments', topup())
  const first = await user('payments', order('payos'))
  const midnight = Date.parse('2026-12-31T17:00:00Z')
  for (const payment of [deposit, first, p]) {
    await user('payos/webhook', await gateway.event(payment.code))
    await db.update('payments', { code: payment.code }, { paid_at: midnight - Number(payment === first) })
  }
  await admin('admin/orders/' + p.orderId + '/complete', { products: [1] })
  const before = await admin(path + '2026-12-31')
  assert.equal(before.totals.orders, 1)
  assert.equal(before.totals.missing, 1)
  assert.equal(before.totals.profit, null)
  const report = await admin(path + '2027-01-01')
  assert.deepEqual(report.totals, {
    quantity: 3,
    orders: 1,
    revenue: 143100,
    cost: 121000,
    profit: 22100,
    missing: 0,
  })
  assert.deepEqual(
    report.products.map((p) => [p.id, p.quantity, p.revenue, p.cost, p.profit]),
    [
      [1, 2, 54000, 30000, 24000],
      [2, 1, 89100, 91000, -1900],
    ],
  )
  assert.ok(!JSON.stringify(report).includes(customer.email))
  await admin('admin/orders/' + p.orderId + '/complete', {})
  assert.deepEqual(await admin(path + '2027-01-01'), report)
  assert.equal((await admin(path + '2027-01-02')).totals.orders, 0)
  for (const rows of [await user('orders'), (await staff('admin/dashboard')).orders]) {
    assert.ok(
      rows.every((r) => !('cost' in r) && !('item_costs' in r) && r.items.every((i) => !('cost' in i))),
    )
  }
})

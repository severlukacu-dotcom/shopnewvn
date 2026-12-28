const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const bank = require('../fixtures/bank')
const { openDatabase } = require('../database')
const invite = require('../admin-setup')
const createApp = require('../server')
const { payosConfig } = require('../payments')

const customer = { email: 'customer@example.org', password: 'long-test-password' }
const topup = (amount = 200000) => ({ kind: 'topup', method: 'payos', amount, key: randomUUID() })
const order = (method = 'wallet') => ({
  kind: 'order',
  method,
  cart: { 0: 1 },
  amount: 149000,
  key: randomUUID(),
})

async function shop(t, gateway = bank(), env = {}) {
  const db = openDatabase(':memory:')
  const server = createApp(db, gateway, env).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    db.close()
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
      const data = await res.json()
      if (Array.isArray(expected)) assert.ok(expected.includes(res.status))
      else assert.equal(res.status, expected, path + ' ' + JSON.stringify(data).slice(0, 200))
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      return data
    }
  }
  const user = browser()
  await user('auth', { ...customer, register: true })
  return { db, gateway, user, browser }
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
  const signup = { ...customer, register: true, invite: invite(db) }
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
  db.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON wallet_entries BEGIN SELECT RAISE(ABORT,'test failure'); END",
  )
  t.mock.method(console, 'error', () => {})
  const data = order()
  await user('payments', data, 500)
  assert.equal((await user('wallet')).balance, 200000)
  assert.equal((await user('orders')).length, 0)
  db.exec('DROP TRIGGER interrupt')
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
  await admin('admin/auth', { ...customer, register: true, invite: invite(db) })
  const p = {
    name: 'Design Team',
    desc: 'Dùng cho dự án cá nhân',
    category: 'Thiết kế',
    logo: 'figma',
    active: true,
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
  await admin('admin/products/' + id, { ...p, version: 1, price: 99000 })
  await admin('admin/products/' + id, { ...p, version: 1, price: 88000 }, 409)
  assert.equal((await user('shop')).products.find((item) => item.id === id).price, 99000)
  await user('payments', { ...request, key: randomUUID() }, 409)
  assert.equal((await user('payments', request)).code, payment.code)
  assert.equal((await user('orders'))[0].items[0].price, 80000)
  await admin('admin/products/' + id, { ...p, version: 2, active: false })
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
  await admin('admin/auth', { ...customer, register: true, invite: invite(db) })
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
  const encrypted = Buffer.from(db.prepare('SELECT payload FROM payos_settings').get().payload)
  for (const key of [settings.PAYOS_CLIENT_ID, settings.PAYOS_API_KEY, settings.PAYOS_CHECKSUM_KEY]) {
    assert.equal(encrypted.includes(key), false)
    assert.equal(JSON.stringify([saved, customerView, adminView]).includes(key), false)
  }
  const reloaded = require('../settings')(db, null, env)
  assert.equal(reloaded.current().client.apiKey === settings.PAYOS_API_KEY, true)
  assert.throws(() => require('../settings')(db, null, { PROMART_CONFIG_KEY: randomUUID() }))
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

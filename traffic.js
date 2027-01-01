const { createHash } = require('node:crypto')
const { limit } = require('./auth')
const { ShopError } = require('./database')
const { dayKey } = require('./public/order-batch')
const productSales = require('./sales')
const day = 86400000
const offset = 7 * 3600000
const midnight = (time) => Math.floor((time + offset) / day) * day - offset
const tag = (key, time) =>
  typeof key === 'string' && /^[a-f0-9-]{36}$/.test(key)
    ? createHash('sha256')
        .update(midnight(time) + '/' + key)
        .digest('hex')
    : null

function installPublic(app, db) {
  app.post('/api/visit', limit(120), async (req, res) => {
    const now = Date.now(),
      id = tag(req.body.visit, now)
    if (!id || req.get('DNT') === '1' || req.get('Sec-GPC') === '1') return res.json({})
    if (!(await db.update('traffic', { id }, { seen: now }))) {
      try {
        await db.insert('traffic', { id, created: now, seen: now, expires: midnight(now) + 32 * day })
      } catch (err) {
        if (![11000, 1555].includes(err.code) && err.errcode !== 1555) throw err
      }
    }
    res.json({ ok: true })
  })
}
function installAdmin(app, db) {
  app.get('/api/admin/sales', limit(60), async (req, res) => {
    const { date } = req.query
    const start =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? Date.parse(date + 'T00:00:00+07:00')
        : NaN
    if (!Number.isFinite(start) || dayKey(start) !== date)
      throw new ShopError(400, 'Ngày thanh toán không hợp lệ.')
    res.json({ date, ...productSales(await db.daySales(start, start + day)) })
  })
  app.get('/api/admin/live', limit(60), async (req, res) => {
    const now = Date.now()
    const days = [1, 7, 30].includes(+req.query.days) ? +req.query.days : 7
    const since = midnight(now) - (days - 1) * day
    const [visits, paid] = await db.stats(since)
    const point = () => ({ visits: 0, converted: 0, orders: 0, revenue: 0, profit: 0, missing: 0, bonus: 0 })
    const buckets = Array.from({ length: days }, (_, i) => ({ date: since + i * day, ...point() }))

    for (const p of paid) {
      const item = buckets[Math.floor((p.paid_at - since) / day)]
      if (!item) continue
      if (!p.order_id) {
        item.bonus += p.bonus || 0
        continue
      }
      item.orders++
      item.revenue += p.amount
      if (p.cost == null) item.missing++
      else item.profit += p.amount - p.cost
    }
    let online = 0
    for (const v of visits) {
      if (v.seen >= now - 60000) online++
      const item = buckets[Math.floor((v.created - since) / day)]
      if (!item) continue
      item.visits++
      if (v.converted) item.converted++
    }
    const totals = point()
    for (const item of buckets) for (const k in totals) totals[k] += item[k]
    res.json({ now, online, totals, buckets })
  })
}
// Keep attribution in a temporary table, outside the payment ledger and snapshots.
async function link(tx, code, key, now) {
  const visitor = tag(key, now)
  if (!visitor) return
  const row = await tx.one('traffic', { id: visitor })
  if (row) await tx.insert('traffic_links', { id: code, visitor, expires: row.expires })
}
async function settle(tx, code, paid) {
  const row = await tx.one('traffic_links', { id: code })
  if (!row) return
  if (paid) await tx.update('traffic', { id: row.visitor }, { converted: 1 })
  await tx.remove('traffic_links', { id: code })
}
module.exports = { link, settle, installPublic, installAdmin }

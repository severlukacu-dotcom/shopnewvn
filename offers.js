const { randomUUID } = require('node:crypto')
const { ShopError } = require('./database')

const active = (v, now) => !!v?.enabled && v.starts <= now && now < v.ends
async function programs(db, now = Date.now()) {
  return (await db.rows('campaigns', { enabled: 1 })).filter((v) => active(v, now))
}
async function topupGift(tx, amount, now) {
  let bonus = 0,
    campaign = null
  for (const p of await programs(tx, now)) {
    if (amount < p.minimum) continue
    const value = Math.min(p.cap, Math.floor((amount * p.percent) / 100))
    if (value > bonus) {
      bonus = value
      campaign = p.name
    }
  }
  return { bonus, campaign }
}
async function welcome(tx, email) {
  const now = Date.now()
  const offer = (await tx.rows('vouchers', { welcome: 1, enabled: 1 }))
    .filter((v) => active(v, now) && v.used < v.capacity)
    .sort((a, b) => a.ends - b.ends || a.id.localeCompare(b.id))[0]
  if (!offer) return
  await tx.update('users', { email }, { gift: offer.id })
  await tx.insert('alerts', {
    id: randomUUID(),
    email,
    created: now,
    message:
      'Quà mở tài khoản · Mã ' +
      offer.id +
      ' giảm ' +
      (offer.kind === 'percent'
        ? offer.amount.toLocaleString('vi-VN') + '%'
        : offer.amount.toLocaleString('vi-VN') + 'đ') +
      '. Chọn mã khi thanh toán, áp dụng trong thời hạn và số lượt còn lại.',
  })
}
async function availableGift(db, email) {
  if (!email) return null
  const account = await db.one('users', { email })
  if (!account?.gift) return null
  const v = await db.one('vouchers', { id: account.gift, welcome: 1 })
  if (!active(v, Date.now()) || v.used >= v.capacity) return null
  const { id, kind, amount, minimum, ends } = v
  return { id, kind, amount, minimum, ends }
}
function install(app, db) {
  app.post('/api/admin/campaigns', async (req, res) => {
    const { id, name, percent, minimum, cap, starts, ends, enabled } = req.body
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 60 ||
      typeof enabled !== 'boolean' ||
      ![percent, minimum, cap, starts, ends].every(Number.isSafeInteger) ||
      percent < 1 ||
      percent > 100 ||
      minimum < 10000 ||
      minimum > 10000000 ||
      cap < 1 ||
      cap > 10000000 ||
      starts < 0 ||
      ends <= starts ||
      ends > 8640000000000000
    )
      throw new ShopError(400, 'Kiểm tra tên, thời hạn, tỷ lệ 1–100%, mức nạp tối thiểu và trần thưởng.')
    const fields = { name: name.trim(), percent, minimum, cap, starts, ends, enabled: +enabled }
    if (id == null) await db.insert('campaigns', { id: randomUUID(), ...fields })
    else if (typeof id !== 'string' || !(await db.update('campaigns', { id }, fields)))
      throw new ShopError(404, 'Không tìm thấy chương trình.')
    res.json({ ok: true })
  })
}
module.exports = { programs, topupGift, welcome, availableGift, install }

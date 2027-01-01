const gemRules = require('./public/gems')
const planTerm = require('./public/duration')
const { randomInt, randomUUID } = require('node:crypto')
const { PayOS } = require('@payos/node')
const QRCode = require('qrcode')
const { ShopError } = require('./database')
const { customer, limit } = require('./auth')
const { profile } = require('./storefront')
const { agreement } = require('./policy')
const traffic = require('./traffic')
const { topupGift } = require('./offers')
const { discount } = require('./commerce')
const { recipients } = require('./delivery')

const keyNames = ['PAYOS_CLIENT_ID', 'PAYOS_API_KEY', 'PAYOS_CHECKSUM_KEY']

function paymentKeys(env) {
  const keys = {}
  for (const name of keyNames) {
    const value = env[name]?.trim()
    if (value && value !== 'UNSET') keys[name] = value
  }
  return keys
}
const validKey = (value) => typeof value === 'string' && /^[!-~]{8,512}$/.test(value)

function payosConfig(env) {
  if (env.PROMART_DEMO === 'true') return null
  const APP_URL = env.APP_URL || env.RENDER_EXTERNAL_URL
  const keys = paymentKeys(env)
  if (!APP_URL || !keyNames.every((name) => validKey(keys[name]))) return null
  const { PAYOS_CLIENT_ID: clientId, PAYOS_API_KEY: apiKey, PAYOS_CHECKSUM_KEY: checksumKey } = keys
  if (
    !URL.canParse(APP_URL) ||
    new URL(APP_URL).protocol !== 'https:' ||
    new URL(APP_URL).origin !== APP_URL.replace(/\/$/, '')
  )
    return null
  return {
    origin: new URL(APP_URL).origin,
    client: new PayOS({ clientId, apiKey, checksumKey, timeout: 12000, maxRetries: 0, logLevel: 'off' }),
  }
}

function quote(data, products, email) {
  if (data.kind === 'topup') {
    if (
      data.method !== 'payos' ||
      !Number.isSafeInteger(data.amount) ||
      data.amount < 10000 ||
      data.amount > 10000000
    ) {
      throw new ShopError(400, 'Số tiền nạp phải từ 10.000đ đến 10.000.000đ.')
    }
    return { amount: data.amount, items: null }
  }
  if (
    data.kind !== 'order' ||
    !['wallet', 'payos', 'free'].includes(data.method) ||
    (data.method === 'free' && (data.amount !== 0 || !data.voucher)) ||
    !data.cart ||
    typeof data.cart !== 'object' ||
    Array.isArray(data.cart)
  ) {
    throw new ShopError(400, 'Phương thức hoặc giỏ hàng không hợp lệ.')
  }
  const items = Object.entries(data.cart).map(([id, q]) => {
    const item = /^(0|[1-9]\d*)$/.test(id) && gemRules.line(products[id], q)
    if (!item && products[id]?.gemTiers)
      throw new ShopError(409, 'Số ngọc, giá hoặc ngọc tặng không khớp. Hãy chọn lại gói.')
    if (!item) {
      throw new ShopError(400, 'Sản phẩm hoặc số lượng không hợp lệ.')
    }
    if (data.modes && data.modes[id] !== item.delivery)
      throw new ShopError(409, 'Cách giao hàng đã thay đổi. Vui lòng kiểm tra lại.')
    if (
      data.conditions &&
      (data.conditions[id]?.license !== item.license ||
        data.conditions[id]?.lead !== item.lead ||
        !planTerm.same(data.conditions[id], item))
    )
      throw new ShopError(409, 'Điều kiện sản phẩm đã đổi. Vui lòng xem lại trước khi đặt hàng.')
    return { ...item, recipients: recipients(data, item, email) }
  })
  if (!items.length) throw new ShopError(400, 'Giỏ hàng đang trống.')
  const amount = items.reduce((sum, p) => sum + p.price * p.q, 0)

  return { amount, items }
}

function payments(db, settings, catalog) {
  const find = (code, tx = db) => tx.one('payments', { code: Number(code) })
  async function owned(email, code) {
    const payment = await find(code)
    if (!payment || payment.email !== email) throw new ShopError(404, 'Không tìm thấy giao dịch.')
    return payment
  }

  // Never re-allocate released inventory on late notifications. Such transfers require review.
  async function transition(tx, code, status) {
    const p = await find(code, tx)
    if (!p || p.status === 'paid' || p.status === status) return
    if (status === 'paid' && (!['pending', 'review'].includes(p.status) || (p.order_id && !p.held)))
      status = 'review'
    if (status === 'review' && p.status === 'review') return
    if (status !== 'review' && status !== 'paid' && !['pending', 'creating'].includes(p.status)) return
    const now = Date.now()
    if (p.order_id) {
      if (status !== 'review') await traffic.settle(tx, p.code, status === 'paid')
      let state = {
        paid: 'Đã thanh toán',
        cancelled: 'Đã hủy',
        expired: 'Đã hết hạn',
        failed: 'Không thành công',
        review: 'Cần đối soát',
      }[status]
      if (p.held && status !== 'review') {
        const order = await tx.one('orders', { id: p.order_id })
        const items = JSON.parse(order.items)
        await catalog.adjust(tx, items, status === 'paid' ? 'sell' : 'release', p.order_id)
        if (status !== 'paid' && order.voucher) {
          const row = await tx.one('vouchers', { id: order.voucher })
          if (row?.welcome) await tx.update('users', { email: p.email }, { gift: order.voucher })
          if (row?.used) await tx.update('vouchers', { id: order.voucher }, { used: row.used - 1 })
        }
        if (status === 'paid' && items.every((item) => item.delivery === 'auto')) state = 'Hoàn tất'
      }
      await tx.update(
        'orders',
        { id: p.order_id },
        { state, ...(state === 'Hoàn tất' ? { completed: now } : {}) },
      )
    }
    await tx.update(
      'payments',
      { code: p.code },
      { status, paid_at: status === 'paid' ? now : null, held: status === 'review' ? p.held : 0 },
    )
    if (status === 'paid') await settings.receipt?.(tx, p)
    if (status === 'paid' && (!p.order_id || p.method === 'wallet')) {
      // Give simultaneous entries a stable per-account order for running balances.
      if (!p.order_id) await tx.lockWallet(p.email)
      const sequence = 1 + (await tx.count('wallet_entries', { email: p.email }))
      await tx.insert('wallet_entries', {
        sequence,
        code: p.code,
        email: p.email,
        delta: p.order_id ? -p.amount : p.amount + (p.bonus || 0),
        created: now,
      })
    }
  }

  async function reserve(email, data) {
    const { key } = data
    const method = data.kind === 'order' && data.amount === 0 ? 'free' : data.method
    if (typeof key !== 'string' || !/^[a-f0-9-]{32,64}$/.test(key))
      throw new ShopError(400, 'Thiếu mã yêu cầu.')
    async function attempt(tx) {
      const old = await tx.one('payments', { email, request_key: key })
      if (old) {
        const order = old.order_id && (await tx.one('orders', { id: old.order_id }))
        const previous = order && JSON.parse(order.items)
        const matches = previous
          ? data.kind === 'order' &&
            data.cart &&
            Object.keys(data.cart).length === previous.length &&
            previous.every(
              (p) =>
                gemRules.matches(p, data.cart[p.id]) &&
                (!p.recipients ||
                  JSON.stringify(p.recipients) === JSON.stringify(recipients(data, p, email))),
            )
          : data.kind === 'topup'
        if (
          (order?.voucher || '') !== (data.voucher || '') ||
          old.amount !== data.amount ||
          old.method !== method ||
          !matches
        ) {
          throw new ShopError(409, 'Yêu cầu đã được sử dụng cho giao dịch khác.')
        }
        return { code: old.code }
      }
      await require('./site').check(tx)
      const consent = agreement(data)
      const { amount: subtotal, items } = quote(
        data,
        Object.fromEntries((await catalog.list(false, tx)).map((p) => [p.id, p])),
        email,
      )
      if (!items && data.voucher) throw new ShopError(400, 'Mã giảm giá chỉ áp dụng cho đơn hàng.')
      const price = await discount(tx, data.voucher, subtotal, true, email)
      const { amount } = price
      if (data.amount !== amount || (method === 'free' && (amount !== 0 || !items || !price.voucher)))
        throw new ShopError(409, 'Giá đã thay đổi. Vui lòng xem lại trước khi thanh toán.')
      if (method === 'payos' && !settings.enabled())
        throw new ShopError(503, 'Cửa hàng chưa kết nối payOS. Vui lòng quay lại sau.')
      if (method === 'wallet') await tx.lockWallet(email)
      if (method === 'wallet' && (await tx.balance(email)) < amount)
        throw new ShopError(409, 'Số dư không đủ. Vui lòng nạp thêm tiền.')
      const code = randomInt(100000000000, 1000000000000)
      const now = Date.now()
      const { bonus, campaign } = items ? { bonus: 0, campaign: null } : await topupGift(tx, amount, now)
      if (!items && data.expectedBonus !== undefined && bonus !== data.expectedBonus)
        throw new ShopError(409, 'Ưu đãi nạp vừa thay đổi. Tải lại trang và kiểm tra mức thưởng.')
      if (items) await traffic.link(tx, code, data.visit, now)
      const orderId = items ? randomUUID() : null
      if (items) {
        // Snapshot line totals separately from the buyer-visible item descriptions.
        const itemCosts = {}
        let cost = 0
        for (const p of items) {
          const current = await tx.one('products', { id: p.id })
          const line = current.cost == null ? null : current.cost * p.q
          itemCosts[p.id] = line
          cost = cost == null || line == null ? null : cost + line
        }
        await catalog.adjust(tx, items, 'hold', orderId)
        await tx.insert('orders', {
          id: orderId,
          email,
          items: JSON.stringify(items),
          seller: JSON.stringify(await profile(tx)),
          total: amount,
          cost,
          item_costs: JSON.stringify(itemCosts),
          voucher: price.voucher,
          discount: price.discount,
          state: 'Chờ thanh toán',
          created: now,
        })
      }
      await tx.insert('payments', {
        code,
        email,
        request_key: key,
        bonus,
        campaign,
        ...consent,
        order_id: orderId,
        method,
        amount,
        status: method === 'payos' ? 'creating' : 'pending',
        created: now,
        held: items ? 1 : 0,
        link_id: null,
        link_data: null,
        paid_at: null,
      })
      if (method !== 'payos') await transition(tx, code, 'paid')
      return { code, createLink: method === 'payos' }
    }
    try {
      return await db.transaction(attempt)
    } catch (err) {
      // Duplicate request on a different instance can win the unique index race.
      if (err.code === 11000 && (await db.one('payments', { email, request_key: key })))
        return db.transaction(attempt)
      throw err
    }
  }

  async function brandedQR(text) {
    // Keep all the VietQR modules and the quiet zone intact, even for small screens.
    const png = await QRCode.toBuffer(text, { width: 576, margin: 4, errorCorrectionLevel: 'M' })
    const mark = Buffer.from(`<svg width="576" height="94" xmlns="http://www.w3.org/2000/svg">
      <rect width="576" height="94" fill="white"/>
      <g transform="translate(119 10)" fill="none" stroke="#3156ed" stroke-width="9" stroke-linecap="round">
      <circle cx="28" cy="27" r="22"/><path d="M34 35L51 52"/></g>
      <text x="190" y="52" font-family="DejaVu Sans,sans-serif" font-size="42" font-weight="bold" fill="#14213d">quocchienn</text>
    </svg>`)
    const buffer = await require('sharp')(png)
      .extend({ bottom: 94, background: '#fff' })
      .composite([{ input: mark, top: 576, left: 0 }])
      .png()
      .toBuffer()
    return 'data:image/png;base64,' + buffer.toString('base64')
  }
  async function createLinkForPayment(code) {
    const p = await find(code)
    const { client, origin } = settings.current()
    const expiredAt = Math.floor(Date.now() / 1000) + 900
    try {
      const link = await client.paymentRequests.create({
        orderCode: code,
        amount: p.amount,
        description: (p.order_id ? 'PM' : 'NAP') + code,
        returnUrl: origin + '/?payment=' + code,
        cancelUrl: origin + '/?payment=' + code + '&back=1',
        expiredAt,
      })
      const url = new URL(link.checkoutUrl)
      if (
        link.currency !== 'VND' ||
        link.amount !== p.amount ||
        link.orderCode !== code ||
        !link.paymentLinkId ||
        !link.qrCode ||
        url.protocol !== 'https:' ||
        !/^(?:[a-z0-9-]+\.)*payos\.vn$/.test(url.hostname) ||
        link.status !== 'PENDING'
      ) {
        throw new Error('Invalid link')
      }
      const details = {
        checkoutUrl: url.href,
        qr: await brandedQR(link.qrCode),
        account: link.accountNumber,
        name: link.accountName,
        description: link.description,
        expires: (link.expiredAt || expiredAt) * 1000,
      }
      await db.update(
        'payments',
        { code, status: 'creating' },
        { link_id: link.paymentLinkId, link_data: JSON.stringify(details), status: 'pending' },
      )
    } catch {
      await db.transaction((tx) => transition(tx, code, 'failed'))
      if (p.order_id && p.amount < 2000)
        throw new ShopError(
          502,
          'Chưa tạo được QR cho đơn ' +
            p.amount.toLocaleString('vi-VN') +
            'đ. Kiểm tra lịch sử trước khi thử trả bằng ví ProMart hoặc thêm sản phẩm.',
        )
      throw new ShopError(502, 'Chưa tạo được mã thanh toán payOS. Hãy kiểm tra lịch sử và thử lại.')
    }
  }

  async function present(p) {
    const { code, order_id, method, amount, status, created, paid_at } = p
    const received =
      order_id && status === 'paid'
        ? JSON.parse((await db.one('orders', { id: order_id })).items).some((p) => p.delivery === 'auto')
        : false
    return {
      code,
      instant: !!received,
      bonus: p.bonus || 0,
      campaign: p.campaign || null,
      orderId: order_id,
      method,
      amount,
      status,
      created,
      paidAt: paid_at,
      link: status === 'pending' ? JSON.parse(p.link_data) : undefined,
      balance: await db.balance(p.email),
    }
  }

  // The browser return URL only identifies a payment. Use the signed SDK response to reconcile it.
  async function reconcile(p, cancel = false) {
    if (p.method !== 'payos' || !['pending', 'review'].includes(p.status)) return
    const gateway = settings.current()
    if (!gateway) throw new ShopError(503, 'Chưa kết nối payOS.')
    if (cancel && p.status === 'review') throw new ShopError(409, 'Giao dịch đang được đối soát.')
    let result
    try {
      const api = gateway.client.paymentRequests
      result = cancel ? await api.cancel(p.code, 'Khach hang huy') : await api.get(p.code)
    } catch {
      throw new ShopError(502, 'Chưa thể xác minh với payOS. Hãy kiểm tra lại trước khi chuyển tiền.')
    }
    if (result.orderCode !== p.code || result.id !== p.link_id || result.amount !== p.amount) {
      throw new ShopError(502, 'Chi tiết giao dịch không khớp với payOS.')
    }
    await db.transaction(async (tx) => {
      if (result.status === 'PAID' && result.amountPaid === p.amount && result.amountRemaining === 0) {
        await transition(tx, p.code, 'paid')
      } else if (result.amountPaid > 0 || ['PAID', 'UNDERPAID'].includes(result.status)) {
        await transition(tx, p.code, 'review')
      } else if (['CANCELLED', 'EXPIRED', 'FAILED'].includes(result.status)) {
        await transition(tx, p.code, result.status.toLowerCase())
      }
    })
  }

  async function webhook(body) {
    const gateway = settings.current()
    if (!gateway) throw new ShopError(503, 'Chưa kết nối payOS.')
    let data
    try {
      data = await gateway.client.webhooks.verify(body)
    } catch {
      throw new ShopError(400, 'Thông báo payOS không hợp lệ.')
    }
    if (data.code !== '00') return
    await db.transaction(async (tx) => {
      const p = await find(data.orderCode, tx)
      // payOS also sends a signed sample to confirm a webhook URL.
      if (!p || p.method !== 'payos') return
      if (p.status === 'creating') throw new ShopError(503, 'Đang khởi tạo.')
      if (p.link_id !== data.paymentLinkId || data.currency !== 'VND' || !data.reference) {
        throw new ShopError(400, 'Sai thông tin giao dịch.')
      }
      if (p.status === 'paid' || p.status === 'review') return
      await transition(tx, p.code, data.amount === p.amount ? 'paid' : 'review')
    })
  }

  // A crashed process may leave a reservation without a link. A pending QR, however,
  // is only released after the gateway confirms a terminal state.
  let sweeping = false
  async function sweep() {
    if (sweeping) return
    sweeping = true
    try {
      await settings.refresh()
      for (const row of await db.stale('creating', Date.now() - 120000)) {
        await db.transaction(async (tx) => {
          if ((await find(row.code, tx))?.status === 'creating') await transition(tx, row.code, 'failed')
        })
      }
      if (!settings.current()) return
      for (const row of await db.stale('pending', Date.now() - 900000)) {
        try {
          await reconcile(row)
        } catch {
          console.warn('Chưa đối soát được một giao dịch quá hạn. Sẽ thử lại.')
        }
      }
    } finally {
      sweeping = false
    }
  }
  function install(app) {
    app.post('/api/payos/webhook', async (req, res) => {
      await webhook(req.body)
      res.json({ success: true })
    })
    app.post('/api/payments', customer, limit(20), async (req, res) => {
      const { code, createLink } = await reserve(req.email, req.body)
      if (createLink) await createLinkForPayment(code)
      res.json(await present(await find(code)))
    })
    app.get('/api/payments/:code', customer, async (req, res) => {
      res.json(await present(await owned(req.email, req.params.code)))
    })
    app.post('/api/payments/:code/:action', customer, limit(30), async (req, res) => {
      if (!['check', 'cancel'].includes(req.params.action)) throw new ShopError(404, 'Yêu cầu không hợp lệ.')
      const p = await owned(req.email, req.params.code)
      await reconcile(p, req.params.action === 'cancel')
      res.json(await present(await find(p.code)))
    })
  }
  return { install, reconcile, find, sweep }
}

module.exports = { payments, payosConfig, paymentKeys, keyNames, validKey }

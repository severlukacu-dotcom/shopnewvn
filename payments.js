const { randomInt, randomUUID } = require('node:crypto')
const { PayOS } = require('@payos/node')
const QRCode = require('qrcode')
const { atomic, balance, ShopError } = require('./database')
const { customer, limit } = require('./auth')

function payosConfig(env) {
  if (env.PROMART_DEMO === 'true') return null
  const { APP_URL, PAYOS_CLIENT_ID: clientId, PAYOS_API_KEY: apiKey, PAYOS_CHECKSUM_KEY: checksumKey } = env
  if (![APP_URL, clientId, apiKey, checksumKey].every((value) => value?.trim())) return null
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

function quote(data, products) {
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
    !['wallet', 'payos'].includes(data.method) ||
    !data.cart ||
    typeof data.cart !== 'object' ||
    Array.isArray(data.cart)
  ) {
    throw new ShopError(400, 'Phương thức hoặc giỏ hàng không hợp lệ.')
  }
  const items = Object.entries(data.cart).map(([id, q]) => {
    if (!/^(0|[1-9]\d*)$/.test(id) || !products[id] || !Number.isInteger(q) || q < 1 || q > 20) {
      throw new ShopError(400, 'Sản phẩm hoặc số lượng không hợp lệ.')
    }
    return { ...products[id], q }
  })
  if (!items.length) throw new ShopError(400, 'Giỏ hàng đang trống.')
  const amount = items.reduce((sum, p) => sum + p.price * p.q, 0)
  if (data.amount !== amount) throw new ShopError(409, 'Giá đã thay đổi. Vui lòng tải lại trang.')
  return { amount, items }
}

function payments(db, settings, catalog) {
  const lookup = db.prepare('SELECT * FROM payments WHERE code=?')
  const find = (code) => lookup.get(code)
  const owned = (email, code) => {
    const payment = find(code)
    if (!payment || payment.email !== email) throw new ShopError(404, 'Không tìm thấy giao dịch.')
    return payment
  }

  // The status and the corresponding fulfillment/ledger entry must commit together.
  function transition(code, status) {
    const p = find(code)
    if (!p || p.status === 'paid' || p.status === status) return
    if (status === 'paid' && !['pending', 'review'].includes(p.status)) status = 'review'
    if (status !== 'review' && status !== 'paid' && p.status !== 'pending' && p.status !== 'creating') return
    const now = Date.now()
    db.prepare('UPDATE payments SET status=?, paid_at=? WHERE code=?').run(
      status,
      status === 'paid' ? now : null,
      code,
    )
    if (p.order_id) {
      const state = {
        paid: 'Đã thanh toán',
        cancelled: 'Đã hủy',
        expired: 'Đã hết hạn',
        failed: 'Không thành công',
        review: 'Cần đối soát',
      }[status]
      db.prepare('UPDATE orders SET state=? WHERE id=?').run(state, p.order_id)
    }
    if (status === 'paid' && (!p.order_id || p.method === 'wallet')) {
      db.prepare('INSERT INTO wallet_entries VALUES(?,?,?,?)').run(
        code,
        p.email,
        p.order_id ? -p.amount : p.amount,
        now,
      )
    }
  }

  function reserve(email, data) {
    const { key, method } = data
    if (typeof key !== 'string' || !/^[a-f0-9-]{32,64}$/.test(key))
      throw new ShopError(400, 'Thiếu mã yêu cầu.')
    return atomic(db, () => {
      const old = db.prepare('SELECT * FROM payments WHERE email=? AND request_key=?').get(email, key)
      if (old) {
        const previous =
          old.order_id &&
          JSON.parse(db.prepare('SELECT items FROM orders WHERE id=?').get(old.order_id).items)
        const matches = previous
          ? data.kind === 'order' &&
            data.cart &&
            Object.keys(data.cart).length === previous.length &&
            previous.every((p) => data.cart[p.id] === p.q)
          : data.kind === 'topup'
        if (old.amount !== data.amount || old.method !== method || !matches) {
          throw new ShopError(409, 'Yêu cầu đã được sử dụng cho giao dịch khác.')
        }
        return { code: old.code }
      }
      const { amount, items } = quote(data, Object.fromEntries(catalog.list().map((p) => [p.id, p])))
      if (method === 'payos' && !settings.enabled())
        throw new ShopError(503, 'Cửa hàng chưa kết nối payOS. Vui lòng quay lại sau.')
      if (method === 'wallet' && balance(db, email) < amount)
        throw new ShopError(409, 'Số dư không đủ. Vui lòng nạp thêm tiền.')
      const code = randomInt(100000000000, 1000000000000)
      const now = Date.now()
      const orderId = items ? randomUUID() : null
      if (items) {
        db.prepare('INSERT INTO orders(id,email,items,total,state,created) VALUES(?,?,?,?,?,?)').run(
          orderId,
          email,
          JSON.stringify(items),
          amount,
          'Chờ thanh toán',
          now,
        )
      }
      db.prepare(
        `INSERT INTO payments(code,email,request_key,order_id,method,amount,status,created)
                  VALUES(?,?,?,?,?,?,?,?)`,
      ).run(code, email, key, orderId, method, amount, method === 'wallet' ? 'pending' : 'creating', now)
      if (method === 'wallet') transition(code, 'paid')
      return { code, createLink: method === 'payos' }
    })
  }

  async function createLinkForPayment(code) {
    const p = find(code)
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
        qr: await QRCode.toDataURL(link.qrCode, { width: 320, margin: 4 }),
        account: link.accountNumber,
        name: link.accountName,
        description: link.description,
        expires: (link.expiredAt || expiredAt) * 1000,
      }
      db.prepare(
        "UPDATE payments SET link_id=?,link_data=?,status='pending' WHERE code=? AND status='creating'",
      ).run(link.paymentLinkId, JSON.stringify(details), code)
    } catch {
      atomic(db, () => transition(code, 'failed'))
      throw new ShopError(502, 'Chưa tạo được mã thanh toán payOS. Hãy kiểm tra lịch sử và thử lại.')
    }
  }

  function present(p) {
    const { code, order_id, method, amount, status, created, paid_at } = p
    return {
      code,
      orderId: order_id,
      method,
      amount,
      status,
      created,
      paidAt: paid_at,
      link: status === 'pending' ? JSON.parse(p.link_data) : undefined,
      balance: balance(db, p.email),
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
    atomic(db, () => {
      if (result.status === 'PAID' && result.amountPaid === p.amount && result.amountRemaining === 0) {
        transition(p.code, 'paid')
      } else if (result.amountPaid > 0 || ['PAID', 'UNDERPAID'].includes(result.status)) {
        transition(p.code, 'review')
      } else if (['CANCELLED', 'EXPIRED', 'FAILED'].includes(result.status)) {
        transition(p.code, result.status.toLowerCase())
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
    atomic(db, () => {
      const p = find(data.orderCode)
      // payOS also sends a signed sample to confirm a webhook URL.
      if (!p || p.method !== 'payos') return
      if (p.status === 'creating') throw new ShopError(503, 'Đang khởi tạo.')
      if (p.link_id !== data.paymentLinkId || data.currency !== 'VND' || !data.reference) {
        throw new ShopError(400, 'Sai thông tin giao dịch.')
      }
      if (p.status === 'paid' || p.status === 'review') return
      transition(p.code, data.amount === p.amount ? 'paid' : 'review')
    })
  }

  function install(app) {
    // This deployment uses one application process per database. A link isn't
    // shown to the customer until its ID and QR have both been committed.
    atomic(db, () => {
      for (const row of db.prepare("SELECT code FROM payments WHERE status='creating'").all()) {
        transition(row.code, 'failed')
      }
    })
    app.post('/api/payos/webhook', async (req, res) => {
      await webhook(req.body)
      res.json({ success: true })
    })
    app.post('/api/payments', customer, limit(20), async (req, res) => {
      const { code, createLink } = reserve(req.email, req.body)
      if (createLink) await createLinkForPayment(code)
      res.json(present(find(code)))
    })
    app.get('/api/payments/:code', customer, (req, res) => {
      res.json(present(owned(req.email, req.params.code)))
    })
    app.post('/api/payments/:code/:action', customer, limit(30), async (req, res) => {
      if (!['check', 'cancel'].includes(req.params.action)) throw new ShopError(404, 'Yêu cầu không hợp lệ.')
      const p = owned(req.email, req.params.code)
      await reconcile(p, req.params.action === 'cancel')
      res.json(present(find(p.code)))
    })
  }
  return { install, reconcile, find }
}

module.exports = { payments, payosConfig }

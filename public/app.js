const colors = [
  '#12ba91,#006e5b',
  '#ff413f,#d50016',
  '#00cfc3,#8c25f7',
  '#12568a,#00132b',
  '#21cf73,#035633',
  '#699afa,#933eeb',
  '#eb2323,#300108',
  '#525961,#141415',
]
const shop = { products: [], balance: 0 }
const brands = [
  'openai',
  'youtube',
  'canva',
  'adobelightroom',
  'spotify',
  'googlegemini',
  'netflix',
  'notion',
]
const brandIndex = (p) => brands.indexOf(p.logo)
const palette = (p) => colors[brandIndex(p)] || '#3575c9,#512cac'
const productIcon = (p) =>
  p.logo === 'package' ? icon('package') : `<s style="--icon:url(/icons/${p.logo}.svg)"></s>`
const modal = $('#modal')
const cart = JSON.parse(localStorage.cart || '{}')
let likes = JSON.parse(localStorage.likes || '[]')
let category = 0
let hidden = localStorage.hideBalance === 'true'
let pollTimer
let authNext
let checkoutItems
let deliveryEmails = {}
let fromCart
let submitting = false
let currentCode

function available(p) {
  return p && !p.locked ? Math.min(20, p.stock) : 0
}
function stockText(p) {
  return p.locked ? 'Tạm khóa' : p.stock ? 'Còn ' + p.stock.toLocaleString('vi-VN') : 'Hết hàng'
}
function stockLabel(p) {
  return `<span class="availability ${available(p) ? 'in-stock' : 'paused'}">${stockText(p)}</span>`
}
async function loadShop() {
  Object.assign(shop, { email: null }, await api('shop'))
  $('#demo').hidden = !shop.demo
  for (const [key, q] of Object.entries(cart)) {
    const limit = available(shop.products.find((p) => String(p.id) === key))
    if (!Number.isInteger(q) || q < 1 || !limit) delete cart[key]
    else cart[key] = Math.min(q, limit)
  }
  localStorage.cart = JSON.stringify(cart)
  render()
}
function syncHeader() {
  $('#count').textContent = Object.values(cart).reduce((a, b) => a + b, 0)
  $('#username').textContent = shop.email ? 'Tài khoản' : 'Đăng nhập'
  $('#balance').textContent = shop.email && !hidden ? money(shop.balance) : '••• ••• đ'
  $('#eye').innerHTML = icon(hidden ? 'eye-off' : 'eye')
  paint()
}
function cover(p) {
  const [a, b] = palette(p).split(',')
  const index = brandIndex(p)
  const label =
    ['ChatGPT', 'YouTube', '', 'Lightroom', 'Spotify', 'Gemini', 'Netflix', 'Notion'][index] ?? p.name
  const discount = Math.round(100 - (p.price / p.old) * 100)
  return `<div class="cover c${index}" style="--a:${a};--b:${b}">${productIcon(p)}${escapeText(label)}${discount > 0 ? `<b class="sale">-${discount}%</b>` : ''}</div>`
}
const price = (p) =>
  `<div class="price">${money(p.price)}${p.old > p.price ? ` <del>${money(p.old)}</del>` : ''}</div>`
function render() {
  const categories = ['Tất cả', 'AI', 'Giải trí', 'Thiết kế', 'Công việc', 'Yêu thích']
  $('#filters').innerHTML = categories
    .map(
      (c, i) =>
        `<button data-do="category" data-id="${i}" aria-pressed="${category === i}" class="${category === i ? 'active' : ''}">${icon(['layout-grid', 'sparkles', 'circle-play', 'palette', 'briefcase', 'heart'][i])}${c}</button>`,
    )
    .join('')
  const query = $('#query').value.trim().toLowerCase()
  const list = shop.products
    .filter(
      (p) =>
        (!category || (category === 5 ? likes.includes(p.id) : p.category === categories[category])) &&
        p.name.toLowerCase().includes(query),
    )
    .sort((a, b) => $('#sort').value * (a.price - b.price))
  $('#grid').innerHTML =
    list
      .map(
        (p) => `<article>
    <button class="product" data-do="detail" data-id="${p.id}" aria-label="Xem ${escapeText(p.name)}">${cover(p)}</button>
    <button data-do="like" data-id="${p.id}" aria-label="Yêu thích ${escapeText(p.name)}" aria-pressed="${likes.includes(p.id)}" class="heart ${likes.includes(p.id) ? 'liked' : ''}">${icon('heart')}</button>
    <div class="info">
      <button class="product-name" data-do="detail" data-id="${p.id}">${escapeText(p.name)}</button>
      <small class="product-meta"><span>${icon('clock-3')} ${p.months} tháng</span>${stockLabel(p)}</small>
      ${price(p)}
      <div class="deliver-label">${icon(p.delivery === 'auto' ? 'zap' : 'mail')}${p.delivery === 'auto' ? 'Giao tự động' : 'Nâng cấp theo email'}</div>
      <div class="buy-row">
        ${
          available(p)
            ? `<button class="buy" data-do="buy" data-id="${p.id}">${icon('zap')} Mua ngay</button>
        <button aria-label="Thêm ${escapeText(p.name)}" class="add" data-do="add" data-id="${p.id}">${icon('shopping-cart')}</button>`
            : `<button class="buy disabled-stock" disabled>${icon(p.locked ? 'lock-keyhole' : 'package-x')} ${p.locked ? 'Tạm ngừng bán' : 'Đã hết hàng'}</button>`
        }
      </div>
    </div></article>`,
      )
      .join('') ||
    '<div class="empty">Không có sản phẩm phù hợp.<button class="outline" data-do="reset">Xem tất cả</button></div>'
  syncHeader()
}
$('#query').oninput = $('#sort').onchange = render
$('#query').onkeydown = (e) => {
  if (e.key === 'Enter') $('#catalog').scrollIntoView()
}
function clearView() {
  clearTimeout(pollTimer)
  currentCode = null
  const message = $('#toast')
  if (message) {
    message.hidden = true
    document.body.append(message)
  }
}
modal.onclose = () => {
  if (!modal.open) {
    clearView()
    if (modal.querySelector('.receipt')) modal.replaceChildren()
  }
}
function show(title, body) {
  clearView()
  modal.innerHTML = `<div class="row"><h2 id="modalTitle">${title}</h2><button class="close" data-do="close" aria-label="Đóng">${icon('x')}</button></div><section>${body}</section>`
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
  paint()
}
function detail(i) {
  const p = shop.products.find((item) => item.id === +i)
  show(
    escapeText(p.name),
    `${cover(p)}<p>${escapeText(p.desc)}</p><div class="row">Gói ${p.months} tháng ${price(p)}</div>
    ${stockLabel(p)}
    <small class="delivery-note">${p.delivery === 'auto' ? 'Sau khi thanh toán, mở Đơn hàng → Nhận gói Pro để lấy nội dung từ kho.' : 'Nhập email tài khoản cần nâng cấp khi thanh toán. Cửa hàng sẽ kích hoạt thủ công và cập nhật trạng thái đơn.'}</small>
    ${
      available(p)
        ? `<button class="primary" data-do="buy" data-id="${i}">${icon('zap')} Mua ngay</button>
    <button class="outline" data-do="add" data-id="${i}">${icon('shopping-cart')} Thêm vào giỏ hàng</button>`
        : '<small>Sản phẩm hiện chưa thể đặt mua.</small>'
    }`,
  )
}
function account() {
  if (!shop.email) return login()
  show(
    'Tài khoản',
    `<b class="break">${escapeText(shop.email)}</b>
    <button class="outline" data-do="wallet">${icon('wallet')} Ví ProMart · ${money(shop.balance)}</button>
    <button class="outline" data-do="orders">${icon('package')} Đơn hàng của tôi</button>
    <button data-do="logout">Đăng xuất</button>`,
  )
}
function login(next, register = false) {
  authNext = next
  show(
    register ? 'Tạo tài khoản' : 'Đăng nhập',
    `${authForm(register)}
    <button data-do="${register ? 'login' : 'register'}">${register ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}</button>
    <a class="sub-link" href="/admin">${icon('shield-check')} Đăng nhập quản trị</a>`,
  )
  bindAuth(register, false, async () => {
    await loadShop()
    if (next) await next()
    else modal.close()
  })
}
function change(i, delta) {
  const limit = available(shop.products.find((p) => p.id === +i))
  if (delta > 0 && (cart[i] || 0) >= limit) return notify('Đã đạt số lượng có thể mua.')
  cart[i] = Math.min(limit, (cart[i] || 0) + delta)
  if (cart[i] <= 0) delete cart[i]
  localStorage.cart = JSON.stringify(cart)
  syncHeader()
  basket()
}
function lines(items, edit) {
  return shop.products
    .filter((p) => items[p.id])
    .map(
      (p) => `<div class="row item">
    <div class="mini" style="background:${palette(p).split(',')[0]}">${productIcon(p)}</div>
    <div>${escapeText(p.name)}<small>${p.months} tháng · ${money(p.price)} ${edit ? '' : '× ' + items[p.id]}</small></div>
    ${edit ? `<div class="stepper"><button data-do="minus" data-id="${p.id}" aria-label="Giảm">${items[p.id] === 1 ? icon('trash-2') : '−'}</button>${items[p.id]}<button data-do="add" data-id="${p.id}" aria-label="Tăng" ${items[p.id] >= available(p) ? 'disabled' : ''}>+</button></div>` : `<b>${money(p.price * items[p.id])}</b>`}
    </div>`,
    )
    .join('')
}
const total = (items) => shop.products.reduce((sum, p) => sum + (items[p.id] || 0) * p.price, 0)
function basket() {
  show(
    'Giỏ hàng',
    total(cart)
      ? `${lines(cart, true)}<hr>
    <div class="row">Tổng cộng <b class="price">${money(total(cart))}</b></div>
    <button class="primary" data-do="checkout">Thanh toán ${icon('arrow-right')}</button>
    <button data-do="close">Tiếp tục mua sắm</button>`
      : '<p>Giỏ hàng đang trống.</p><button class="primary" data-do="browse">Chọn sản phẩm</button>',
  )
}
function checkout(items, cartOrder, resume = false) {
  if (!shop.email) return login(() => checkout(items, cartOrder))
  if (!resume) deliveryEmails = {}
  if (
    !Object.keys(items || {}).length ||
    Object.entries(items).some(([id, q]) => q > available(shop.products.find((p) => p.id === +id)))
  ) {
    basket()
    return notify('Tồn kho vừa thay đổi. Hãy kiểm tra lại giỏ hàng.')
  }
  checkoutItems = { ...items }
  fromCart = cartOrder
  const amount = total(items)
  const enough = shop.balance >= amount
  const selected = shop.products.filter((p) => items[p.id])
  const manual = selected.filter((p) => p.delivery !== 'auto')
  const instant = selected.filter((p) => p.delivery === 'auto')
  const modes = Object.fromEntries(selected.map((p) => [p.id, p.delivery]))
  show(
    'Thanh toán',
    `${lines(items, false)}
    <hr><div class="row">Tổng thanh toán<b class="price">${money(amount)}</b></div>
    <form id="checkout">
      ${instant.length ? `<div class="delivery-note"><b>${icon('zap')} Nhận ngay sau thanh toán</b>${instant.map((p) => escapeText(p.name)).join(', ')} · Mở Đơn hàng → Nhận gói Pro.</div>` : ''}
      ${
        manual.length
          ? `<div class="delivery-note">
        <b>${icon('mail')} Email cần nâng cấp</b>
        <small>Cửa hàng sẽ nâng cấp thủ công cho từng email. Không gửi mật khẩu hoặc mã OTP.</small>
        ${manual
          .map((p) =>
            Array.from(
              { length: items[p.id] },
              (_, index) => `<label>${escapeText(p.name)}${items[p.id] > 1 ? ' · Gói ' + (index + 1) : ''}
          <input type="email" name="email-${p.id}" required maxlength="254" autocomplete="off" value="${escapeText(deliveryEmails[p.id]?.[index] ?? (index ? '' : shop.email))}">
        </label>`,
            ).join(''),
          )
          .join('')}
      </div>`
          : ''
      }
      <b>Phương thức thanh toán</b>
      <label class="choice">${icon('wallet')}<span>Ví ProMart<small>Số dư · ${money(shop.balance)}</small></span>
        <input type="radio" name="method" value="wallet" ${enough ? 'checked' : ''}></label>
      <label class="choice">${icon('qr-code')}<span>Chuyển khoản ngân hàng<small>Quét VietQR qua payOS</small></span>
        <input type="radio" name="method" value="payos" ${!enough ? 'checked' : ''}></label>
      <small id="paymentNote"></small>
      <button class="primary" id="payButton"></button>
    </form>
    ${cartOrder ? '<button data-do="cart">Quay lại giỏ hàng</button>' : ''}`,
  )
  const form = $('#checkout')
  function update() {
    const wallet = form.elements.method.value === 'wallet'
    const button = $('#payButton')
    $('#paymentNote').textContent = wallet
      ? enough
        ? 'Số tiền sẽ được trừ ngay sau khi bạn xác nhận.'
        : 'Bạn cần nạp thêm ' + money(amount - shop.balance) + ' để mua bằng ví.'
      : shop.demo
        ? 'Bản thử công khai không nhận thanh toán.'
        : shop.payos
          ? 'Mã QR sẽ được tạo riêng cho đơn hàng này.'
          : 'Cửa hàng chưa kết nối payOS. Chưa thể chuyển khoản.'
    button.disabled = !wallet && !shop.payos
    button.textContent = wallet
      ? enough
        ? 'Xác nhận trả ' + money(amount)
        : 'Nạp tiền vào ví'
      : 'Tạo mã QR · ' + money(amount)
  }
  update()
  form.onchange = update
  form.onsubmit = (e) => {
    e.preventDefault()
    const method = form.elements.method.value
    const values = new FormData(form)
    deliveryEmails = Object.fromEntries(
      manual.map((p) => [p.id, values.getAll('email-' + p.id).map((s) => s.trim())]),
    )
    if (method === 'wallet' && !enough) return topup(Math.max(10000, amount - shop.balance), true)
    submitPayment(
      { kind: 'order', cart: checkoutItems, method, amount, recipients: deliveryEmails, modes },
      cartOrder,
    )
  }
}
function topup(amount = 100000, resume = false) {
  if (!shop.email) return login(() => topup(amount, resume))
  show(
    'Nạp tiền vào ví',
    `<div class="balance-line">${icon('wallet')} Số dư hiện tại <b>${money(shop.balance)}</b></div>
    <form id="topup">
      <label>Số tiền nạp (VNĐ)<input name="amount" type="number" required inputmode="numeric" min="10000" max="10000000" step="1" value="${Math.min(10000000, amount)}"></label>
      <div class="presets">${[50000, 100000, 200000, 300000, 500000, 1000000].map((value) => `<button type="button" data-do="amount" data-id="${value}">${money(value)}</button>`).join('')}</div>
      <small>Mỗi lần nạp từ 10.000đ đến 10.000.000đ.</small>
      <div class="choice">${icon('qr-code')}<span>Chuyển khoản ngân hàng<small>Quét VietQR qua payOS</small></span>${icon('circle-check')}</div>
      <small>${shop.demo ? 'Không nạp tiền thật trên bản dùng thử.' : shop.payos ? 'Tiền sẽ được cộng vào ví sau khi payOS xác nhận.' : 'Cửa hàng chưa kết nối payOS. Chưa thể nhận tiền nạp.'}</small>
      <button class="primary" ${shop.payos ? '' : 'disabled'}>Tạo mã QR nạp tiền</button>
    </form><button data-do="${resume ? 'resume' : 'wallet'}">${resume ? 'Quay lại thanh toán' : 'Xem lịch sử ví'}</button>`,
  )
  const form = $('#topup')
  form.oninput = () => {
    for (const b of form.querySelectorAll('.presets button'))
      b.classList.toggle('selected', +b.dataset.id === form.elements.amount.valueAsNumber)
  }
  form.oninput()
  form.onsubmit = (e) => {
    e.preventDefault()
    submitPayment(
      { kind: 'topup', method: 'payos', amount: form.elements.amount.valueAsNumber },
      false,
      resume,
    )
  }
}
function requestKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  )
}
async function submitPayment(data, cartOrder, resume = false) {
  if (submitting) return
  submitting = true
  const button = modal.querySelector('form .primary')
  button.disabled = true
  const storageKey = 'intent:' + shop.email + JSON.stringify(data)
  const key = sessionStorage.getItem(storageKey) || requestKey()
  sessionStorage.setItem(storageKey, key)
  try {
    const p = await api('payments', { ...data, key })
    sessionStorage.removeItem(storageKey)
    if (cartOrder && ['paid', 'pending'].includes(p.status)) {
      for (const [id, q] of Object.entries(data.cart)) {
        if (cart[id] === q) delete cart[id]
      }
      localStorage.cart = JSON.stringify(cart)
    }
    if (resume)
      sessionStorage.setItem(
        'resume:' + p.code,
        JSON.stringify({ items: checkoutItems, fromCart, deliveryEmails }),
      )
    paymentView(p)
  } catch (err) {
    if (err.status === 409 || err.status === 400) {
      await loadShop()
      modal.close()
    }
    if (err.status === 502) sessionStorage.removeItem(storageKey)
    if (err.status === 401) {
      await loadShop()
      return login()
    }
    throw err
  } finally {
    submitting = false
    button.disabled = false
  }
}
function paymentView(p) {
  shop.balance = p.balance
  syncHeader()
  const isOrder = !!p.orderId
  const paid = p.status === 'paid'
  const link = p.link
  const resume = sessionStorage.getItem('resume:' + p.code)
  if (resume) {
    const info = JSON.parse(resume)
    deliveryEmails = info.deliveryEmails || {}
    checkoutItems = info.items
    fromCart = info.fromCart
  }
  const expired = link && Date.now() >= link.expires
  const heading = paid
    ? isOrder
      ? 'Thanh toán thành công'
      : 'Nạp tiền thành công'
    : isOrder
      ? 'Thanh toán đơn hàng'
      : 'Nạp tiền vào ví'
  show(
    heading,
    `<div class="row"><small>#${p.code}</small>${badge(p.status)}</div>
    <div class="result">
      ${paid ? icon('circle-check-big') : ''}
      <b>${money(p.amount)}</b>
      <small>${p.method === 'wallet' ? 'Ví ProMart' : 'Chuyển khoản qua payOS'}</small>
    </div>
    ${
      link && !expired
        ? `
    <img class="qr" alt="Mã QR chuyển khoản payOS" src="${link.qr}">
    <small class="center">Quét bằng ứng dụng ngân hàng trước ${dateText(link.expires)}. Chỉ chuyển một lần.</small>
    <div class="details">
      <div class="row">Chủ tài khoản<b>${escapeText(link.name)}</b></div>
      <div class="row">Tài khoản<b>${escapeText(link.account)}</b></div>
      <div class="row">Nội dung<b>${escapeText(link.description)}</b></div>
    </div>
    <a class="primary" href="${escapeText(link.checkoutUrl)}">Mở trang payOS ${icon('external-link')}</a>`
        : ''
    }
    ${expired ? '<small>Mã đã quá hạn. Vui lòng kiểm tra trạng thái trước khi tạo giao dịch mới.</small>' : ''}
    ${p.status === 'review' ? '<p>Khoản tiền cần được đối soát. Vui lòng giữ biên lai và không chuyển thêm.</p>' : ''}
    ${['pending', 'review'].includes(p.status) ? '<button class="outline" data-do="check">Kiểm tra thanh toán</button>' : ''}
    ${p.status === 'pending' ? '<button data-do="cancel">Hủy yêu cầu</button>' : ''}
    ${paid ? `<p class="center">${isOrder ? (p.instant ? 'Gói giao tự động đã sẵn sàng.' : 'Cửa hàng đã nhận yêu cầu nâng cấp theo email.') : 'Số dư mới · ' + money(p.balance)}</p>` : ''}
    ${isOrder && paid ? receiptButton(p.orderId, p.instant) : ''}
    ${resume && paid ? '<button class="primary" data-do="resume">Tiếp tục thanh toán</button>' : ''}
    <button data-do="${isOrder ? 'orders' : 'wallet'}">${isOrder ? 'Xem đơn hàng' : 'Lịch sử ví'}</button>`,
  )
  currentCode = p.code
  if (isOrder) loadShop().catch(() => {})
  if (['pending', 'creating'].includes(p.status) && !expired) {
    let checks = 0
    async function poll() {
      if (currentCode !== p.code || !modal.open) return
      checks++
      try {
        const verify = link && (checks % 15 === 0 || Date.now() >= link.expires)
        const latest = verify
          ? await api('payments/' + p.code + '/check', {})
          : await api('payments/' + p.code)
        if (currentCode !== p.code || !modal.open) return
        if (latest.status !== p.status || (link && Date.now() >= link.expires)) return paymentView(latest)
      } catch {
        if (currentCode !== p.code || !modal.open) return
        if (link && Date.now() >= link.expires) return paymentView(p)
      }
      if (checks < 230) pollTimer = setTimeout(poll, 4000)
    }
    pollTimer = setTimeout(poll, 4000)
  }
}
async function payment(code, action = '') {
  if (!shop.email) return login(() => payment(code, action))
  if (action === 'cancel' && !confirm('Chỉ hủy nếu bạn chưa chuyển tiền. Tiếp tục hủy?')) return
  const p = await api('payments/' + code + (action ? '/' + action : ''), action ? {} : undefined)
  paymentView(p)
  if (action === 'check' && p.status === 'pending') notify('payOS chưa xác nhận giao dịch.')
}
async function wallet() {
  if (!shop.email) return login(wallet)
  const data = await api('wallet')
  shop.balance = data.balance
  syncHeader()
  show(
    'Ví ProMart',
    `<div class="balance-line">${icon('wallet')} Số dư khả dụng<b>${money(data.balance)}</b></div>
    <button class="primary" data-do="topup">${icon('circle-plus')} Nạp tiền</button><h3>Lịch sử giao dịch</h3>
    ${
      data.history
        .map(
          (p) => `<button class="row history" data-do="payment" data-id="${p.code}">
      <span>${p.orderId ? 'Thanh toán đơn' : 'Nạp tiền'}<small>${dateText(p.created)} · #${p.code}</small></span>
      <span>${p.status === 'paid' ? (p.orderId ? '−' : '+') : ''}${money(p.amount)}${badge(p.status, p.status === 'paid' ? 'Thành công' : null)}</span>
    </button>`,
        )
        .join('') || '<small>Chưa có giao dịch nào.</small>'
    }`,
  )
}
function receiptButton(id, instant) {
  return `<button class="primary receipt-btn" data-do="receive" data-id="${escapeText(id)}">${icon(instant ? 'package-open' : 'mail-check')}${instant ? 'Nhận gói Pro' : 'Xem trạng thái nâng cấp'}</button>`
}
async function receive(id) {
  const result = await api('orders/' + encodeURIComponent(id) + '/delivery')
  if (!modal.open) return
  show(
    'Gói Pro của bạn',
    `
    <small>Đơn hàng #${result.code}</small>
    ${result.items
      .map(
        (p) => `<div class="delivery-note receipt">
      <b>${escapeText(p.name)} · ${p.months} tháng</b>
      ${
        p.delivery === 'auto'
          ? `
        ${badge('paid', 'Đã giao tự động')}
        <small>Giữ kín nội dung bên dưới. Bạn có thể xem lại trong Đơn hàng.</small>
        ${p.values
          .map(
            (v, i) => `<div class="receipt-line">
          <span>Gói ${i + 1}</span><code>${escapeText(v)}</code>
          <button class="outline copy-unit" type="button">${icon('copy')} Sao chép</button>
        </div>`,
          )
          .join('')}`
          : `
        ${p.complete ? badge('paid', 'Đã nâng cấp') : badge('pending', 'Chờ cửa hàng nâng cấp')}
        ${p.emails.map((v) => `<span class="break">${escapeText(v)}</span>`).join('')}
        <small>${p.complete ? 'Đăng nhập dịch vụ bằng email trên để kiểm tra quyền Pro.' : 'Cửa hàng sẽ cập nhật trạng thái tại đây sau khi nâng cấp. Kiểm tra cả hộp thư nếu dịch vụ yêu cầu nhận lời mời.'}</small>`
      }
    </div>`,
      )
      .join('')}
    <button class="outline" data-do="orders">Đơn hàng của tôi</button>`,
  )
  for (const b of modal.querySelectorAll('.copy-unit'))
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText(b.previousElementSibling.textContent)
        notify('Đã sao chép.')
      } catch {
        notify('Hãy chọn nội dung trong khung để sao chép.')
      }
    }
}
async function orders() {
  if (!shop.email) return login(orders)
  const list = await api('orders')
  show(
    'Đơn hàng của tôi',
    list
      .map(
        (o) => `<div class="order">
    <div class="row"><b>#${o.code || o.id.slice(0, 8)}</b>${badge(o.status, o.state)}</div>
    <small>${dateText(o.created)} · ${o.method === 'wallet' ? 'Ví ProMart' : o.method === 'payos' ? 'payOS' : 'Đơn thử nghiệm'}</small>
    <p>${o.items.map((p) => escapeText(p.name) + ' × ' + p.q).join('<br>')}</p>
    <div class="row"><b>${money(o.total)}</b>
    ${o.code ? `<button class="outline" data-do="payment" data-id="${o.code}">${o.status === 'pending' ? 'Thanh toán' : 'Giao dịch'}</button>` : ''}
    ${o.state === 'Chờ xác nhận' ? `<button data-do="legacy" data-id="${o.id}">Hủy đơn</button>` : ''}</div>
    ${
      o.status === 'paid'
        ? receiptButton(
            o.id,
            o.items.some((item) => item.delivery === 'auto'),
          )
        : ''
    }
    </div>`,
      )
      .join('') ||
      '<p>Bạn chưa đặt đơn hàng nào.</p><button class="primary" data-do="browse">Chọn sản phẩm</button>',
  )
}
function help() {
  show(
    'Hướng dẫn mua hàng',
    `<b>1. Chọn sản phẩm</b><small>Chọn Mua ngay hoặc thêm vào giỏ. Đăng nhập bằng tài khoản ProMart của bạn.</small>
    <b>2. Chọn phương thức thanh toán</b><small>Dùng số dư ví hoặc quét VietQR qua payOS. Bạn cũng có thể nạp ví trước để mua nhanh. Không cung cấp mật khẩu ngân hàng cho cửa hàng.</small>
    <b>3. Kiểm tra kết quả</b><small>Mở Đơn hàng hoặc Lịch sử ví. Nếu đã chuyển tiền, chọn Kiểm tra thanh toán và giữ lại biên lai. Không thanh toán lại.</small>
    <b>4. Nhận gói Pro</b><small>Vào Đơn hàng → Nhận gói Pro để lấy hàng tự động. Với gói nâng cấp theo email, mở Xem trạng thái nâng cấp để theo dõi.</small>
    <button class="primary" data-do="browse">Xem sản phẩm</button>`,
  )
}
const actions = {
  close: () => modal.close(),
  help,
  account,
  orders,
  receive,
  wallet,
  cart: basket,
  register: () => login(authNext, true),
  login: () => login(authNext),
  logout: async () => {
    await api('logout', {})
    modal.close()
    await loadShop()
  },
  visibility: () => {
    if (!shop.email) return login()
    hidden = !hidden
    localStorage.hideBalance = String(hidden)
    syncHeader()
  },
  browse: () => {
    modal.close()
    $('#catalog').scrollIntoView({ behavior: 'smooth' })
  },
  reset: () => {
    category = 0
    $('#query').value = ''
    render()
  },
  category: (i) => {
    category = +i
    render()
  },
  like: (i) => {
    likes = likes.includes(+i) ? likes.filter((id) => id !== +i) : [...likes, +i]
    localStorage.likes = JSON.stringify(likes)
    render()
  },
  detail,
  add: (i) => change(i, 1),
  minus: (i) => change(i, -1),
  buy: (i) => checkout({ [i]: 1 }, false),
  checkout: () => checkout(cart, true),
  resume: () => checkout(checkoutItems, fromCart, true),
  topup: () => topup(),
  amount: (i) => {
    const form = $('#topup')
    form.elements.amount.value = i
    form.oninput()
  },
  check: () => payment(currentCode, 'check'),
  cancel: () => payment(currentCode, 'cancel'),
  payment: (i) => payment(i),
  legacy: async (id) => {
    if (confirm('Hủy đơn thử nghiệm?')) {
      await api('orders/' + id + '/cancel', {})
      await orders()
    }
  },
}
document.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-do]')
  if (!button || submitting) return
  const action = actions[button.dataset.do]
  if (!action) return
  button.disabled = true
  try {
    await action(button.dataset.id)
  } catch (error) {
    if (error.status === 401) {
      await loadShop()
      login()
    } else showError(error)
  } finally {
    button.disabled = false
  }
})
async function start() {
  await loadShop()
  const code = new URLSearchParams(location.search).get('payment')
  if (code && /^\d{12}$/.test(code)) {
    history.replaceState(null, '', '/')
    await payment(code, 'check')
  }
}
start()

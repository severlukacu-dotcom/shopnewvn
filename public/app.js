const colors = [
  '#0fb692,#007363',
  '#ff393e,#e60023',
  '#00cfc3,#8c25f7',
  '#076aaf,#071a46',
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
let checkoutVoucher = ''
let fromCart
let submitting = false
let currentCode

// Clear private views in other open tabs when this browser changes customers.
const sessionEvents = 'BroadcastChannel' in window ? new BroadcastChannel('promart-session') : null
if (sessionEvents) sessionEvents.onmessage = () => location.reload()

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
  shop.offset = shop.serverTime - Date.now()
  nextSale = Math.min(Infinity, ...shop.products.flatMap((p) => [p.saleStart, p.saleEnd]).filter(Boolean))
  const sales = shop.products.filter((p) => p.saleEnd).length
  $('#saleInfo').textContent = sales ? sales + ' gói đang Flash Sale' : ''
  $('#demo').hidden = !shop.demo
  for (const [key, q] of Object.entries(cart)) {
    const product = shop.products.find((p) => String(p.id) === key)
    const limit = available(product)
    if (product?.gemTiers) {
      if (!limit || !gemRules.line(product, q)) delete cart[key]
      continue
    }
    if (!Number.isInteger(q) || q < 1 || !limit) delete cart[key]
    else cart[key] = Math.min(q, limit)
  }
  localStorage.cart = JSON.stringify(cart)
  const duration = $('#duration')
  const previous = duration.value
  duration.innerHTML =
    '<option value="">Tất cả thời hạn</option>' +
    [...new Map(shop.products.map((p) => [planTerm.key(p), p])).values()]
      .sort(compareTerms)
      .map((p) => '<option value="' + planTerm.key(p) + '">' + planTerm.label(p) + '</option>')
      .join('')
  duration.value = previous
  if (duration.selectedIndex === -1) duration.selectedIndex = 0
  recentProducts()
  showBenefits()
  render()
}
function syncHeader() {
  $('#count').textContent = Object.values(cart).reduce((a, b) => a + (Number.isInteger(b) ? b : 1), 0)
  $('#username').textContent = shop.email ? 'Tài khoản' : 'Đăng nhập'
  $('#balance').textContent = shop.email && !hidden ? money(shop.balance) : '••• ••• đ'
  $('#eye').hidden = $('#balance').hidden = !shop.email
  $('#eye').innerHTML = icon(hidden ? 'eye-off' : 'eye')
  paint()
}
function cover(p) {
  if (p.gemTiers) return '<div class="cover gem-cover"><img src="/gem.svg" alt="">Duolingo</div>'
  const [a, b] = palette(p).split(',')
  const index = brandIndex(p)
  const label =
    ['ChatGPT', 'YouTube', '', 'Lightroom', 'Spotify', 'Gemini', 'Netflix', 'Notion'][index] ?? p.name
  const discount = Math.round(100 - (p.price / p.old) * 100)
  return `<div class="cover c${index}" style="--a:${a};--b:${b}">${productIcon(p)}${escapeText(label)}${discount > 0 ? `<b class="sale">-${discount}%</b>` : ''}</div>`
}
const listedPrice = (p) => (p.gemTiers ? 'Từ ' : '') + money(p.price)
const price = (p) =>
  `<div class="price">${listedPrice(p)}${p.old > p.price ? ` <del>${money(p.old)}</del>` : ''}</div>`
function render() {
  const categories = ['Tất cả', 'Bán chạy', 'AI', 'Giải trí', 'Thiết kế', 'Công việc', 'Yêu thích']
  if (shop.products.some((p) => p.category === 'Học tập')) categories.push('Học tập')
  $('#filters').innerHTML = categories
    .map(
      (c, i) =>
        `<button data-do="category" data-id="${i}" aria-pressed="${category === i}" class="${category === i ? 'active' : ''}">${icon(['layout-grid', 'trending-up', 'sparkles', 'circle-play', 'palette', 'briefcase', 'heart', 'graduation-cap'][i])}${c}</button>`,
    )
    .join('')
  const query = normalizeSearch($('#query').value)
  const mode = $('#mode').value
  const budget = $('#budget').value
  const duration = $('#duration').value
  const inStock = $('#stockOnly').checked
  const filters = [mode, budget, duration, inStock].filter(Boolean).length
  $('#filterCount').textContent = filters
  $('#filterCount').hidden = !filters
  const sort = $('#sort').value
  const list = shop.products
    .filter((p) => {
      const band = p.price < 50000 ? 'low' : p.price > 100000 ? 'high' : 'mid'
      return (
        (!category ||
          (category === 1
            ? p.rank > 0
            : category === 6
              ? likes.includes(p.id)
              : p.category === categories[category])) &&
        (!mode || mode === p.delivery) &&
        (!duration || duration === planTerm.key(p)) &&
        (!inStock || available(p)) &&
        (!budget || band === budget) &&
        searchScore(p, query) > 0
      )
    })
    .sort((a, b) =>
      category === 1
        ? a.rank - b.rank
        : query && sort === '0'
          ? searchScore(b, query) - searchScore(a, query)
          : sort === 'stock'
            ? Number(!!available(b)) - Number(!!available(a))
            : sort === 'months'
              ? compareTerms(b, a)
              : Number(sort) * (a.price - b.price),
    )
  $('#sort').disabled = category === 1
  $('#found').hidden = !(query || filters || category)
  $('#found').innerHTML =
    (category === 1 ? 'Theo doanh thu thực thu sau giảm giá · ' : '') +
    list.length +
    ' sản phẩm <button data-do="reset">Xóa bộ lọc</button>'
  $('#grid').innerHTML =
    list
      .map(
        (p) => `<article>
    ${category === 1 ? `<strong class="rank-number">#${p.rank}</strong>` : ''}
    <button class="product" data-do="detail" data-id="${p.id}" aria-label="Xem ${escapeText(p.name)}">${cover(p)}</button>
    <button data-do="like" data-id="${p.id}" aria-label="Yêu thích ${escapeText(p.name)}" aria-pressed="${likes.includes(p.id)}" class="heart ${likes.includes(p.id) ? 'liked' : ''}">${icon('heart')}</button>
    <div class="info">
      <button class="product-name" data-do="detail" data-id="${p.id}">${escapeText(p.name)}</button>
      <small class="product-meta"><span>${icon('clock-3')} ${planTerm.label(p)}</span>${stockLabel(p)}</small>
      <div class="deliver-label">${icon(p.delivery === 'auto' ? 'zap' : 'mail')}${p.gemTiers ? 'Nạp theo email' : p.delivery === 'auto' ? 'Giao tự động' : 'Nâng cấp theo email'}</div>
      ${salesInfo(p)}
      ${price(p)}
      ${variants(p).length > 1 ? `<button class="other-plans" data-do="detail" data-id="${p.id}">${variants(p).length} thời hạn · Chọn gói</button>` : ''}
      <div class="buy-row">
        ${
          p.gemTiers
            ? `<button class="buy" data-do="detail" data-id="${p.id}">${available(p) ? 'Chọn số ngọc' : 'Xem giá'} ${icon('arrow-right')}</button>`
            : available(p)
              ? `<button class="buy" data-do="buy" data-id="${p.id}">${icon('zap')} Mua ngay</button>
        <button aria-label="Thêm ${escapeText(p.name)}" class="add" data-do="add" data-id="${p.id}">${icon('shopping-cart')}</button>`
              : `<button class="buy more" data-do="detail" data-id="${p.id}">Xem chi tiết ${icon('arrow-right')}</button>`
        }
      </div>
    </div></article>`,
      )
      .join('') ||
    (category === 1 && !shop.products.some((p) => p.rank)
      ? '<div class="empty">Chưa có doanh thu từ đơn đã thanh toán. <button class="outline" data-do="reset">Xem tất cả</button></div>'
      : '<div class="empty">Không có sản phẩm phù hợp.<button class="outline" data-do="reset">Xem tất cả</button></div>')
  syncHeader()
  saleClock()
}
function recentProducts(id) {
  let entries = JSON.parse(localStorage.recentProducts || '[]')
  if (id !== undefined) entries = [id, ...entries.filter((i) => i !== id)].slice(0, 4)
  localStorage.recentProducts = JSON.stringify(entries)
  const products = entries.map((i) => shop.products.find((p) => p.id === i)).filter(Boolean)
  $('.recent').hidden = !products.length
  $('#recentItems').innerHTML = products
    .map(
      (p) =>
        `<button data-do="detail" data-id="${p.id}"><div class="mini" style="background:${palette(p).split(',')[0]}">${productIcon(p)}</div><span>${escapeText(p.name)}<small>${listedPrice(p)} · ${stockText(p)}</small></span></button>`,
    )
    .join('')
}
$('#clearRecent').onclick = () => {
  localStorage.removeItem('recentProducts')
  recentProducts()
}
$('#filterButton').onclick = () => {
  $('#options').hidden = !$('#options').hidden
  $('#filterButton').setAttribute('aria-expanded', String(!$('#options').hidden))
}
$('#options').onchange = render
document.addEventListener('keydown', (e) => {
  if (
    !accountPage &&
    e.key === '/' &&
    !modal.open &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    e.target !== $('#query')
  ) {
    e.preventDefault()
    $('#query').focus()
  }
})
$('#sort').onchange = render
bindSuggestions()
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
    modal.replaceChildren()
    if (accountPage && shop.email) refreshPersonal()
  }
}
function show(title, body) {
  clearView()
  modal.innerHTML = `<div class="row"><h2 id="modalTitle">${title}</h2><button class="close" data-do="close" aria-label="Đóng">${icon('x')}</button></div><section>${body}</section>`
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
  paint()
}
function deliveryTime(p) {
  return p.delivery === 'auto'
    ? 'Ngay sau xác nhận thanh toán'
    : p.lead || 'Liên hệ người bán để xác nhận thời gian nâng cấp trước khi mua.'
}
function conditions(p) {
  return `<small class="license">${escapeText(deliveryTime(p))}${p.license ? '<br>' + escapeText(p.license) : ''}</small>`
}
function detail(i) {
  if (i === undefined) return notify('Sản phẩm chưa mở bán.')
  recentProducts(+i)
  const p = shop.products.find((item) => item.id === +i)
  if (!p) return notify('Sản phẩm chưa mở bán.')
  if (p.gemTiers) return gemPicker(p)
  show(
    escapeText(p.name),
    `<div id="mediaGallery">${cover(p)}</div><p class="short-copy">${escapeText(p.desc)}</p><button id="specJump" type="button" hidden></button><div class="row">Gói ${planTerm.label(p)} ${price(p)}</div>
    ${stockLabel(p)}${salesInfo(p)}${choices(p)}
    ${conditions(p)}
    <a class="legal-link" href="/chinh-sach#ban-quyen" target="_blank" rel="noopener">Quyền sử dụng, đổi trả và hỗ trợ</a>
    <small class="delivery-note">${p.delivery === 'auto' ? 'Sau khi thanh toán, mở Đơn hàng → Nhận gói Pro để lấy nội dung từ kho.' : 'Nhập email tài khoản cần nâng cấp khi thanh toán. Cửa hàng sẽ kích hoạt thủ công và cập nhật trạng thái đơn.'}</small>
    ${
      available(p)
        ? `<button class="primary" data-do="buy" data-id="${i}">${icon('zap')} Mua ngay</button>
    <button class="outline" data-do="add" data-id="${i}">${icon('shopping-cart')} Thêm vào giỏ hàng</button>`
        : !p.locked && shop.connections.mail
          ? `<button class="primary" data-do="watch" data-id="${p.id}">${icon('bell-plus')}Báo qua email khi có hàng</button>`
          : '<small>Sản phẩm hiện chưa thể đặt mua.</small>'
    }<button class="outline" data-do="compare" data-id="${p.id}">${icon('columns-2')}So sánh gói</button>
    <div id="productSpec" hidden></div>
    <div id="productVideo"></div><details class="ratings"><summary>Đánh giá đã xác minh (${p.votes})</summary><div id="reviewList"></div></details>`,
  )
  saleClock()
  loadGallery(p).catch(showError)
  listReviews(p).catch(showError)
}
function account() {
  if (!shop.email) return login()
  if (!accountPage) location.assign('/tai-khoan')
  else location.hash = 'tong-quan'
}
function login(next, register = false) {
  authNext = next
  show(
    register ? 'Tạo tài khoản' : 'Đăng nhập',
    `${authForm(register)}
    ${!register && window.PublicKeyCredential ? `<button class="outline" data-do="keyLogin">${icon('fingerprint')}Đăng nhập bằng Passkey</button>` : ''}
    ${shop.connections.google ? '<button class="outline" data-do="google">Tiếp tục với Google</button>' : ''}
    ${!register && shop.connections.mail ? '<button data-do="forgot">Quên mật khẩu?</button>' : ''}
    <button data-do="${register ? 'login' : 'register'}">${register ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}</button>`,
  )
  bindAuth(
    register,
    false,
    async () => {
      sessionEvents?.postMessage('login')
      await loadShop()
      if (next) await next()
      else modal.close()
    },
    shop.terms,
  )
}
function change(i, delta) {
  const product = shop.products.find((p) => p.id === +i)
  if (product?.gemTiers) {
    if (delta > 0) return detail(i)
    delete cart[i]
    localStorage.cart = JSON.stringify(cart)
    syncHeader()
    return basket()
  }
  const limit = available(product)
  if (delta > 0 && (cart[i] || 0) >= limit) return notify('Đã đạt số lượng có thể mua.')
  cart[i] = Math.min(limit, (cart[i] || 0) + delta)
  if (cart[i] <= 0) delete cart[i]
  localStorage.cart = JSON.stringify(cart)
  syncHeader()
  basket()
}
function cartLines(items) {
  return shop.products
    .filter((p) => items[p.id])
    .map((p) => gemRules.line(p, items[p.id]))
    .filter(Boolean)
}
function lines(items, edit) {
  return cartLines(items)
    .map(
      (p) => `<div class="row item">
    <div class="mini" style="background:${palette(p).split(',')[0]}">${productIcon(p)}</div>
    <div>${escapeText(p.name)}<small>${planTerm.label(p)} · ${p.old > p.price ? `<del>${money(p.old)}</del> ` : ''}${money(p.price)} ${edit ? '' : '× ' + p.q}</small></div>
    ${edit && p.gemOrder ? `<div class="stepper"><button data-do="detail" data-id="${p.id}" aria-label="Sửa số ngọc">${icon('pencil')}</button><button data-do="minus" data-id="${p.id}" aria-label="Xóa gói ngọc">${icon('trash-2')}</button></div>` : edit ? `<div class="stepper"><button data-do="minus" data-id="${p.id}" aria-label="Giảm">${items[p.id] === 1 ? icon('trash-2') : '−'}</button>${items[p.id]}<button data-do="add" data-id="${p.id}" aria-label="Tăng" ${items[p.id] >= available(p) ? 'disabled' : ''}>+</button></div>` : `<b>${money(p.price * p.q)}</b>`}
    </div>`,
    )
    .join('')
}
const total = (items) => cartLines(items).reduce((sum, p) => sum + p.q * p.price, 0)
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
  if (!resume) {
    deliveryEmails = {}
    checkoutVoucher = ''
  }
  const selected = cartLines(items || {})
  if (
    !selected.length ||
    selected.length !== Object.keys(items).length ||
    selected.some((p) => p.q > available(p))
  ) {
    basket()
    return notify('Tồn kho vừa thay đổi. Hãy kiểm tra lại giỏ hàng.')
  }
  checkoutItems = { ...items }
  fromCart = cartOrder
  let amount = total(items),
    voucher = ''
  let enough = shop.balance >= amount
  const manual = selected.filter((p) => p.delivery !== 'auto')
  const gem = manual.find((p) => p.gemOrder)
  const instant = selected.filter((p) => p.delivery === 'auto')
  const conditionsByProduct = Object.fromEntries(
    selected.map(({ id, license, lead, months, days }) => [id, { license, lead, months, days }]),
  )
  const modes = Object.fromEntries(selected.map((p) => [p.id, p.delivery]))
  show(
    'Thanh toán',
    `${lines(items, false)}
    ${shop.gift ? `<button type="button" id="useGift" class="promo-card">${escapeText(giftText(shop.gift))} · Dùng ngay</button>` : ''}
    <div class="coupon"><label class="search">${icon('ticket-percent')}<input id="voucher" placeholder="Nhập mã giảm giá" aria-label="Mã giảm giá" maxlength="24"></label><button type="button" class="outline" id="applyVoucher">Áp dụng</button></div>
    <small id="discountInfo" aria-live="polite"></small>
    <hr><div class="row">Tổng thanh toán<b id="finalTotal" class="price">${money(amount)}</b></div>
    <form id="checkout">
      ${instant.length ? `<div class="delivery-note"><b>${icon('zap')} Nhận ngay sau thanh toán</b>${instant.map((p) => escapeText(p.name)).join(', ')} · Mở Đơn hàng → Nhận gói Pro.</div>` : ''}
      ${
        manual.length
          ? `<div class="delivery-note">
        <b>${icon('mail')} ${manual.length === 1 && manual[0].gemOrder ? 'Email tài khoản Duolingo' : 'Email nhận hàng'}</b>
        <small>Kiểm tra đúng email của từng dịch vụ. Shop giao thủ công sau thanh toán. Không gửi mật khẩu hoặc mã OTP.</small>
        ${manual
          .map((p) =>
            Array.from(
              { length: p.q },
              (_, index) => `<label>${escapeText(p.name)}${p.q > 1 ? ' · Gói ' + (index + 1) : ''}
          <input type="email" name="email-${p.id}" required maxlength="254" autocapitalize="none" spellcheck="false" autocomplete="off" ${p.gemOrder ? 'placeholder="Email đăng nhập Duolingo" aria-describedby="gemDestination"' : ''} value="${escapeText(deliveryEmails[p.id]?.[index] ?? (index || p.gemOrder ? '' : shop.email))}">
        </label>`,
            ).join(''),
          )
          .join('')}
        ${
          gem
            ? `<button type="button" class="outline" id="useBuyerEmail">${icon('user-round')} Dùng email mua hàng</button>
        <small role="status" id="gemDestination"></small>`
            : ''
        }
      </div>`
          : ''
      }
      <details class="terms-details"><summary>Thời gian giao và điều kiện sử dụng</summary>${selected.map((p) => `<b>${escapeText(p.name)} · ${planTerm.label(p)}</b>${conditions(p)}`).join('')}</details>
      <small>Giao trực tuyến · Phí giao hàng 0đ. Tổng tiền đã bao gồm các khoản cửa hàng thu.</small>
      <b id="methodTitle">Phương thức thanh toán</b>
      <label class="choice">${icon('wallet')}<span>Ví ProMart<small>Số dư · ${money(shop.balance)}</small></span>
        <input type="radio" name="method" value="wallet" ${enough ? 'checked' : ''}></label>
      <label class="choice">${icon('qr-code')}<span>Chuyển khoản ngân hàng<small>Quét VietQR qua payOS</small></span>
        <input type="radio" name="method" value="payos" ${!enough ? 'checked' : ''}></label>
      <small id="paymentNote"></small>
      ${agreementBox()}
      <button class="primary" id="payButton"></button>
    </form>
    ${cartOrder ? '<button data-do="cart">Quay lại giỏ hàng</button>' : ''}`,
  )
  const form = $('#checkout')
  if (gem) {
    const field = form.elements['email-' + gem.id]
    const destination = $('#gemDestination')
    function previewRecipient() {
      const email = field.value.trim().toLowerCase()
      const valid = !field.validity.typeMismatch && /@[^@]+\.[^@]+$/.test(email)
      destination.textContent = valid
        ? 'Sẽ nạp ' + gem.gemOrder.total.toLocaleString('vi-VN') + ' ngọc vào ' + email
        : 'Nhập địa chỉ email của tài khoản Duolingo cần nạp.'
      field.setCustomValidity(email && !valid ? 'Kiểm tra lại email Duolingo.' : '')
      $('#useBuyerEmail').hidden = email === shop.email
    }
    field.oninput = () => {
      form.elements.agree.checked = false
      previewRecipient()
    }
    $('#useBuyerEmail').onclick = () => {
      field.value = shop.email
      field.dispatchEvent(new Event('input', { bubbles: true }))
      field.focus()
    }
    previewRecipient()
  }
  function update() {
    const button = $('#payButton')
    const free = amount === 0
    for (const row of form.querySelectorAll('#methodTitle,.choice')) row.hidden = free
    if (free) {
      $('#paymentNote').textContent = 'Voucher đã giảm toàn bộ giá trị đơn. Không trừ tiền ví hoặc tạo mã QR.'
      button.disabled = false
      button.textContent = 'Xác nhận đơn 0đ'
      return
    }
    const wallet = form.elements.method.value === 'wallet'
    $('#paymentNote').textContent = wallet
      ? enough
        ? 'Số tiền sẽ được trừ ngay sau khi bạn xác nhận.'
        : 'Bạn cần nạp thêm ' + money(amount - shop.balance) + ' để mua bằng ví.'
      : shop.demo
        ? 'Bản thử công khai không nhận thanh toán.'
        : shop.payos
          ? amount < 2000
            ? 'Nếu ngân hàng không hỗ trợ số tiền nhỏ, bạn có thể thanh toán bằng ví ProMart.'
            : 'Mã QR sẽ được tạo riêng cho đơn hàng này.'
          : 'Cửa hàng chưa kết nối payOS. Chưa thể chuyển khoản.'
    button.disabled = !wallet && !shop.payos
    button.textContent = wallet
      ? enough
        ? 'Xác nhận trả ' + money(amount)
        : 'Nạp tiền vào ví'
      : 'Tạo mã QR · ' + money(amount)
  }
  redeem(form, items, (due, code) => {
    amount = due
    voucher = code
    checkoutVoucher = code
    enough = shop.balance >= amount
    $('#finalTotal').textContent = money(amount)
    form.elements.agree.checked = false
    update()
  })
  update()
  if ($('#useGift'))
    $('#useGift').onclick = () => {
      if ($('#voucher').readOnly) $('#applyVoucher').click()
      $('#voucher').value = shop.gift.id
      $('#applyVoucher').click()
    }
  if (resume && checkoutVoucher) {
    $('#voucher').value = checkoutVoucher
    $('#applyVoucher').click()
  }
  form.onchange = update
  form.onsubmit = (e) => {
    e.preventDefault()
    if ($('#applyVoucher').disabled) return notify('Đang kiểm tra mã giảm giá.')
    if ($('#voucher').value.trim() && !voucher) return notify('Hãy áp dụng hoặc xóa mã trước khi thanh toán.')
    const method = amount === 0 ? 'free' : form.elements.method.value
    const values = new FormData(form)
    deliveryEmails = Object.fromEntries(
      manual.map((p) => [p.id, values.getAll('email-' + p.id).map((s) => s.trim())]),
    )
    if (method === 'wallet' && !enough) return topup(Math.max(10000, amount - shop.balance), true)
    submitPayment(
      {
        kind: 'order',
        cart: checkoutItems,
        voucher,
        method,
        amount,
        recipients: deliveryEmails,
        modes,
        conditions: conditionsByProduct,
      },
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
      <div id="bonusPreview" aria-live="polite"></div>
      <small>Mỗi lần nạp từ 10.000đ đến 10.000.000đ.</small>
      <div class="choice">${icon('qr-code')}<span>Chuyển khoản ngân hàng<small>Quét VietQR qua payOS</small></span>${icon('circle-check')}</div>
      <small>${shop.demo ? 'Không nạp tiền thật trên bản dùng thử.' : shop.payos ? 'Tiền sẽ được cộng vào ví sau khi payOS xác nhận.' : 'Cửa hàng chưa kết nối payOS. Chưa thể nhận tiền nạp.'}</small>
      ${agreementBox()}<button class="primary" ${shop.payos ? '' : 'disabled'}>Tạo mã QR nạp tiền</button>
    </form><button data-do="${resume ? 'resume' : 'wallet'}">${resume ? 'Quay lại thanh toán' : 'Xem lịch sử ví'}</button>`,
  )
  const form = $('#topup')
  let expectedBonus = 0
  form.oninput = () => {
    expectedBonus = previewBonus(form.elements.amount.valueAsNumber)
    for (const b of form.querySelectorAll('.presets button'))
      b.classList.toggle('selected', +b.dataset.id === form.elements.amount.valueAsNumber)
  }
  form.oninput()
  form.onsubmit = (e) => {
    e.preventDefault()
    submitPayment(
      { kind: 'topup', method: 'payos', expectedBonus, amount: form.elements.amount.valueAsNumber },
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
    const p = await api('payments', { ...data, key, terms: shop.terms, visit: visitKey() })
    sessionStorage.removeItem(storageKey)
    if (cartOrder && ['paid', 'pending'].includes(p.status)) {
      for (const [id, q] of Object.entries(data.cart)) {
        if (cart[id] === q || (q?.gems && cart[id]?.gems === q.gems)) delete cart[id]
      }
      localStorage.cart = JSON.stringify(cart)
    }
    if (resume)
      sessionStorage.setItem(
        'resume:' + p.code,
        JSON.stringify({ items: checkoutItems, fromCart, deliveryEmails, checkoutVoucher }),
      )
    paymentView(p)
  } catch (err) {
    if (err.status === 409 || err.status === 400) {
      sessionStorage.removeItem(storageKey)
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
    checkoutVoucher = info.checkoutVoucher || ''
    deliveryEmails = info.deliveryEmails || {}
    checkoutItems = info.items
    fromCart = info.fromCart
  }
  const expired = link && Date.now() >= link.expires
  const heading = paid
    ? isOrder
      ? p.method === 'free'
        ? 'Đặt đơn 0đ thành công'
        : 'Thanh toán thành công'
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
      ${p.bonus ? `<small>${escapeText(p.campaign)} · Thưởng ${money(p.bonus)} · ${p.status === 'paid' ? 'Đã cộng' : 'Nếu thành công, ví nhận'} ${money(p.amount + p.bonus)}</small>` : ''}
      <small>${p.method === 'free' ? 'Miễn phí' : p.method === 'wallet' ? 'Ví ProMart' : 'Chuyển khoản qua payOS'}</small>
    </div>
    ${
      link && !expired
        ? `
    <img class="qr" alt="Mã QR thanh toán payOS · quocchienn" src="${link.qr}">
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
    ${paid ? `<p class="center">${isOrder ? (p.instant ? 'Gói giao tự động đã sẵn sàng.' : 'Cửa hàng đã nhận yêu cầu giao theo email.') : 'Số dư mới · ' + money(p.balance)}</p>` : ''}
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
    <button class="primary" data-do="topup">${icon('circle-plus')} Nạp tiền</button><a class="outline" id="viewBalance" href="/tai-khoan#giao-dich">Xem biến động số dư</a><h3>Lịch sử giao dịch</h3>
    ${
      data.history
        .map(
          (p) => `<button class="row history" data-do="payment" data-id="${p.code}">
      <span>${p.orderId ? 'Thanh toán đơn' : 'Nạp tiền'}<small>${dateText(p.created)} · #${p.code}</small></span>
      <span>${p.status === 'paid' ? (p.orderId ? '−' : '+') : ''}${money(p.amount + ((p.status === 'paid' && p.bonus) || 0))}${p.bonus ? '<small>Thưởng ' + money(p.bonus) + '</small>' : ''}${badge(p.status, p.status === 'paid' ? 'Thành công' : null)}</span>
    </button>`,
        )
        .join('') || '<small>Chưa có giao dịch nào.</small>'
    }`,
  )
  $('#viewBalance').onclick = () => modal.close()
}
function receiptButton(id, instant) {
  return `<button class="primary receipt-btn" data-do="receive" data-id="${escapeText(id)}">${icon(instant ? 'package-open' : 'mail-check')}${instant ? 'Nhận gói Pro' : 'Xem trạng thái giao hàng'}</button>`
}
async function receive(id) {
  const fromPage = !modal.open
  if (fromPage) show('Chi tiết giao hàng', '<small>Đang tải nội dung đơn…</small>')
  try {
    const result = await api('orders/' + encodeURIComponent(id) + '/delivery')
    if (!modal.open) return
    show(
      result.items.some((p) => p.gemOrder) ? 'Chi tiết giao hàng' : 'Gói Pro của bạn',
      `
    <small>Đơn hàng #${result.code}</small>
    ${result.items
      .map(
        (p) => `<div class="delivery-note receipt">
      <b>${escapeText(p.name)} · ${planTerm.label(p)}</b>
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
        ${p.gemOrder ? (p.complete ? badge('paid', 'Đã nạp ngọc') : badge('pending', 'Chờ shop nạp ngọc')) : p.complete ? badge('paid', 'Đã nâng cấp') : badge('pending', 'Chờ cửa hàng nâng cấp')}
        ${p.emails.map((v) => `<span class="break">${escapeText(v)}</span>`).join('')}
        <small>${p.gemOrder ? 'Kiểm tra số ngọc trong tài khoản Duolingo theo email trên.' : p.complete ? 'Đăng nhập dịch vụ bằng email trên để kiểm tra quyền Pro.' : 'Cửa hàng sẽ cập nhật trạng thái tại đây sau khi nâng cấp. Kiểm tra cả hộp thư nếu dịch vụ yêu cầu nhận lời mời.'}</small>`
      }
    </div>`,
      )
      .join('')}
    <button class="outline" data-do="orders">Đơn hàng của tôi</button>`,
    )
  } catch (error) {
    if (fromPage) modal.close()
    throw error
  }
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
function orderSummary(order) {
  const summary = [
    'ProMart · Chi tiết đơn #' + (order.code || order.id),
    dateText(order.created),
    order.email,
    orderState(order),
    '',
  ]
  const seller = Object.values(order.seller || {}).filter(Boolean)
  if (seller.length) summary.push('Người bán', ...seller, '')
  for (const p of order.items)
    summary.push(
      p.name +
        deliveryProgress(order, p) +
        ' · ' +
        planTerm.label(p) +
        ' · ' +
        money(p.price) +
        ' × ' +
        p.q +
        ' = ' +
        money(p.price * p.q),
      p.old > p.price ? 'Giá tham chiếu ' + money(p.old) : '',
      p.desc,
      p.gemOrder ? 'Nạp theo email Duolingo' : p.delivery === 'auto' ? 'Giao tự động' : 'Nâng cấp theo email',
      deliveryTime(p),
      p.license,
      '',
    )
  summary.push(
    order.discount ? 'Mã ' + order.voucher + ' · Giảm ' + money(order.discount) : '',
    'Tổng cộng ' + money(order.total),
    order.method === 'free'
      ? 'Miễn phí'
      : order.method === 'wallet'
        ? 'Ví ProMart'
        : order.method === 'payos'
          ? 'Chuyển khoản qua payOS'
          : 'Đơn thử nghiệm',
  )
  if (order.terms)
    summary.push(
      'Đồng ý điều khoản phiên bản ' + order.terms + ' lúc ' + dateText(order.accepted),
      location.origin + '/chinh-sach',
    )
  downloadFile('ProMart-' + (order.code || order.id) + '.txt', summary.join('\r\n'))
}
function support(order) {
  show(
    'Hỗ trợ đơn #' + escapeText(order.code || order.id.slice(0, 8)),
    `<form id="support">
    ${chatHistory(order, 'buyer')}
    <button class="primary" type="submit">${icon('send')} Gửi yêu cầu</button>
    </form><button data-do="orders">Trở về đơn hàng</button>`,
  )
  const sync = bindConversation(order, 'buyer')
  $('#support').onsubmit = async (event) => {
    event.preventDefault()
    const form = event.target
    const send = form.querySelector('[type="submit"]')
    if (send.disabled) return
    const text = form.elements.text.value
    send.disabled = true
    try {
      await api('orders/' + order.id + '/support', { text })
      if (!form.isConnected) return
      if (form.elements.text.value === text) form.elements.text.value = ''
      await sync()
      if (form.isConnected) notify('Đã gửi. Phản hồi của shop sẽ hiện trong cuộc trò chuyện này.')
    } finally {
      send.disabled = false
    }
  }
}
function orderCard(o) {
  const reply = o.messages.at(-1)?.author
  const code = escapeText(o.code || o.id.slice(0, 8))
  const id = escapeText(o.id)
  const again =
    o.status === 'paid' &&
    o.items.every((item) => available(shop.products.find((p) => p.id === item.id)) >= item.q)
  return `<div class="order">
      <div class="row"><b>#${code}</b>${badge(o.partial ? 'pending' : o.status, orderState(o))}</div>
      <small>${dateText(o.created)} · ${o.method === 'free' ? 'Miễn phí' : o.method === 'wallet' ? 'Ví ProMart' : o.method === 'payos' ? 'payOS' : 'Đơn thử nghiệm'}</small>
      ${o.items.map((p) => `<details><summary>${escapeText(p.name)} × ${p.q}${deliveryProgress(o, p)}</summary><small>${planTerm.label(p)} · ${money(p.price)} mỗi gói · ${p.gemOrder ? 'Nạp theo email Duolingo' : p.delivery === 'auto' ? 'Giao tự động' : 'Nâng cấp theo email'}</small>${conditions(p)}</details>`).join('')}
      ${o.discount ? `<small>Mã ${escapeText(o.voucher)} · Giảm ${money(o.discount)}</small>` : ''}
      <div class="row"><b>${money(o.total)}</b>
      ${o.code ? `<button class="outline" data-do="payment" data-id="${o.code}">${o.status === 'pending' ? 'Thanh toán' : 'Giao dịch'}</button>` : ''}
      ${o.state === 'Chờ xác nhận' ? `<button data-do="legacy" data-id="${id}">Hủy đơn</button>` : ''}</div>
      ${
        o.status === 'paid'
          ? receiptButton(
              o.id,
              o.items.some((p) => p.delivery === 'auto'),
            )
          : ''
      }
      ${o.status === 'paid' ? `<div class="order-actions"><button data-do="review" data-id="${id}">${icon('star')}Đánh giá</button><button data-do="warranty" data-id="${id}">${icon('shield-check')}Bảo hành</button></div>` : ''}
      <div class="order-actions">
      <button data-thread="${id}">${icon('messages-square')}${reply === 'shop' ? 'Xem phản hồi' : reply ? 'Đã gửi hỗ trợ' : 'Hỗ trợ'}</button>
      <button data-download="${id}">${icon('download')}Tải đơn</button>
      ${again ? `<button data-repeat="${id}">${icon('repeat')}Mua lại</button>` : ''}
      </div></div>`
}
function bindOrders(container, list) {
  container.onclick = (e) => {
    const b = e.target.closest('[data-thread],[data-download],[data-repeat]')
    if (!b) return
    const { thread, download, repeat } = b.dataset
    const order = list.find((o) => o.id === (thread || download || repeat))
    if (thread) return support(order)
    if (download) return orderSummary(order)
    const entries = order.items.map((p) => {
      if (!p.gemOrder) return [p.id, p.q]
      const current = shop.products.find((x) => x.id === p.id)
      const quote = gemRules.quote(current?.gemTiers, p.gemOrder.base)
      return [p.id, quote && gemRules.selection(quote)]
    })
    checkout(Object.fromEntries(entries), false)
  }
}
async function orders() {
  if (!shop.email) return login(orders)
  const list = await api('orders')
  show(
    'Đơn hàng của tôi',
    list.length
      ? `<label class="search">${icon('search')}<input type="search" aria-label="Tìm đơn hàng" placeholder="Mã đơn hoặc tên sản phẩm" id="orderQuery"></label><div id="orders"></div>`
      : '<p>Bạn chưa đặt đơn hàng nào.</p><button class="primary" data-do="browse">Chọn sản phẩm</button>',
  )
  if (!list.length) return
  const container = $('#orders')
  function display() {
    const query = normalizeSearch($('#orderQuery').value)
    container.innerHTML =
      list
        .filter((o) =>
          normalizeSearch([o.code, orderState(o), ...o.items.map((p) => p.name)].join(' ')).includes(query),
        )
        .map(orderCard)
        .join('') || '<p>Không tìm thấy đơn hàng.</p>'
    paint()
  }
  $('#orderQuery').oninput = display
  bindOrders(container, list)
  display()
}
const actions = {
  sendCode,
  manageKey,
  keyLogin,
  changePush,
  watch: watchProduct,
  unwatch: async (id) => {
    await api('watch', { product: +id, enabled: false })
    await refreshPersonal()
    notify('Đã hủy theo dõi.')
  },
  compare,
  chat: bot,
  guide: () => location.assign('/huong-dan'),
  google: googleStart,
  forgot: () => otpForm('reset'),
  verify: () => otpForm('verify'),
  review: reviewOrder,
  warranty: warrantyForm,
  renew: renewPlan,
  revoke: revokeDevice,
  markSeen: readAlerts,
  close: () => modal.close(),
  account,
  orders,
  receive,
  wallet,
  cart: basket,
  register: () => login(authNext, true),
  login: () => login(authNext),
  logout: async () => {
    await api('logout', {})
    sessionEvents?.postMessage('logout')
    deliveryEmails = {}
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('resume:') || key.startsWith('intent:' + shop.email)) sessionStorage.removeItem(key)
    }
    modal.close()
    if (accountPage) return location.replace('/')
    await loadShop()
  },
  visibility: () => {
    if (!shop.email) return login()
    hidden = !hidden
    localStorage.hideBalance = String(hidden)
    syncHeader()
    if (accountPage) updateProfileBalance()
  },
  browse: () => {
    modal.close()
    if (accountPage) return location.assign('/#catalog')
    $('#catalog').scrollIntoView({ behavior: 'smooth' })
  },
  reset: () => {
    category = 0
    $('#query').value = $('#mode').value = $('#budget').value = $('#duration').value = ''
    $('#sort').value = '0'
    $('#stockOnly').checked = false
    render()
  },
  category: (i) => {
    category = +i
    render()
  },
  like: (i) => {
    likes = likes.includes(+i) ? likes.filter((id) => id !== +i) : [...likes, +i]
    localStorage.likes = JSON.stringify(likes)
    if (accountPage && personalData) renderPersonal()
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
      if (accountPage) await refreshPersonal()
      login()
    } else showError(error)
  } finally {
    button.disabled = false
  }
})
async function start() {
  storeLayout()
  await loadShop()
  startVisits()
  api('storefront')
    .then((info) => {
      $('#sellerInfo').textContent = [
        info.name,
        info.registration,
        info.address,
        info.phone,
        info.email,
        info.hours,
      ]
        .filter(Boolean)
        .join('\n')
    })
    .catch(() => {})
  if (new URLSearchParams(location.search).get('google') === 'error')
    notify(
      'Không thể đăng nhập Google. Nếu đã có tài khoản, hãy đăng nhập bằng mật khẩu để liên kết đúng email.',
    )
  if (accountPage) return refreshPersonal()
  const productID = new URLSearchParams(location.search).get('product')
  if (productID === 'ngoc-duolingo') detail(shop.products.find((p) => p.gemTiers)?.id)
  else if (productID !== null && /^\d+$/.test(productID)) detail(+productID)
  const code = new URLSearchParams(location.search).get('payment')
  if (code && /^\d{12}$/.test(code)) {
    history.replaceState(null, '', '/')
    await payment(code, 'check')
  }
}
start()

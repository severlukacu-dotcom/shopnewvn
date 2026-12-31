const timetable = () => Date.now() + (shop.offset || 0)
let nextSale = Infinity
function saleClock() {
  const now = timetable()
  document.querySelectorAll('[data-countdown]').forEach((node) => {
    const s = Math.max(0, Math.ceil((+node.dataset.countdown - now) / 1000))
    node.textContent =
      'Flash Sale · ' +
      (s >= 86400 ? Math.floor(s / 86400) + 'n ' : '') +
      [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
        .map((n) => String(n).padStart(2, '0'))
        .join(':')
  })
  if (now >= nextSale) {
    nextSale = Infinity
    loadShop().catch(() => (nextSale = timetable() + 30000))
  }
}
setInterval(saleClock, 1000)
function salesInfo(p) {
  return `<div class="social-proof"><span>${icon('star')}${p.votes ? p.rating.toFixed(1) + ' (' + p.votes + ')' : 'Chưa có'}</span><span>Đã bán ${p.sold}</span></div>
 ${p.saleEnd ? `<strong data-countdown="${p.saleEnd}"></strong>` : ''}`
}
function compareTerms(a, b) {
  return planTerm.endAt(shop.serverTime, a) - planTerm.endAt(shop.serverTime, b) || a.months - b.months
}
function variants(p) {
  const base = p.family ?? p.id
  return shop.products.filter((row) => (row.family ?? row.id) === base)
}
function choices(p) {
  const group = variants(p)
  const terms = new Map([1, 3, 6, 12].map((months) => [String(months), { months }]))
  for (const item of group) terms.set(planTerm.key(item), item)
  return `<div class="plans">${[...terms.values()]
    .sort(compareTerms)
    .map(
      (item) =>
        `<button class="outline" data-do="detail" data-id="${item.id ?? ''}" aria-pressed="${item.id === p.id}" ${item.id == null ? 'disabled' : ''}>${planTerm.label(item)}</button>`,
    )
    .join('')}</div><small>Chọn thời hạn để xem giá và số lượng còn lại. Mục mờ chưa được mở bán.</small>`
}
async function listReviews(p) {
  const container = $('#reviewList')
  if (!container) return
  const rows = await api('reviews/' + p.id)
  container.innerHTML =
    rows
      .map(
        (r) =>
          `<p><b>${'★'.repeat(r.stars)}</b> · Đã mua · ${dateText(r.created)}<br>${escapeText(r.note)}</p>`,
      )
      .join('') || '<small>Chưa có đánh giá.</small>'
}
function compare(a, b) {
  const options = (id) =>
    shop.products
      .map(
        (p) =>
          `<option value="${p.id}" ${p.id === id ? 'selected' : ''}>${escapeText(p.name)} · ${planTerm.label(p)}</option>`,
      )
      .join('')
  function unitPrice(p) {
    if (p.gemTiers) return 'Gói 40.000 ngọc'
    if (left.gemTiers || right.gemTiers) return planTerm.label(p)
    if (!left.days && !right.days) return money(Math.round(p.price / p.months)) + '/tháng'
    const span = (planTerm.endAt(shop.serverTime, p) - shop.serverTime) / 86400000
    return '≈ ' + money(Math.round(p.price / span)) + '/ngày'
  }
  const card = (
    p,
  ) => `<div><select aria-label="Chọn sản phẩm so sánh">${options(p.id)}</select>${cover(p)}<b>${listedPrice(p)}</b><small>${unitPrice(p)}</small>
 <p>${escapeText(p.desc)}</p><div>${stockLabel(p)}</div><b>${planTerm.label(p)} · ${p.delivery === 'auto' ? 'Tự động' : 'Qua email'}</b>${conditions(p)}${salesInfo(p)}
 <button class="primary" data-do="detail" data-id="${p.id}">Chi tiết</button></div>`
  if (shop.products.length < 2) return notify('Cần ít nhất hai gói để so sánh.')
  const left = shop.products.find((p) => p.id === +a) || shop.products[0]
  const right = shop.products.find((p) => p.id === +b && p !== left) || shop.products.find((p) => p !== left)
  show('So sánh gói', `<div class="comparison">${card(left)}${card(right)}</div>`)
  const [l, r] = modal.querySelectorAll('select')
  l.onchange = () => compare(l.value, r.value)
  r.onchange = () => compare(r.value === l.value ? right.id : l.value, r.value)
  saleClock()
}
function carousel(slides) {
  const hero = $('.hero')
  if (!hero || accountPage) return
  const original = $('.scene').innerHTML,
    title = $('.copy h1').innerHTML,
    text = $('.copy p').innerHTML
  if (!slides.length)
    slides = [
      { original: true },
      {
        title: 'Chọn đúng gói Pro',
        text: 'Đặt hai gói cạnh nhau để đối chiếu giá, thời hạn và cách giao.',
        target: 'compare',
        art: 'columns-2',
      },
      {
        title: 'Mua gói trong 9 bước',
        text: 'Xem cách thanh toán, nhận gói và theo dõi đơn của bạn.',
        target: 'guide',
        art: 'circle-play',
      },
    ]
  const nav = document.createElement('div')
  nav.className = 'pager'
  hero.append(nav)
  let index = 0,
    paused = matchMedia('(prefers-reduced-motion: reduce)').matches
  function draw(i) {
    index = i
    const slide = slides[i]
    hero.dataset.slide = i % 3
    $('.copy h1').innerHTML = slide.original ? title : escapeText(slide.title)
    $('.copy p').innerHTML = slide.original ? text : escapeText(slide.text)
    $('.scene').innerHTML = slide.original
      ? original
      : slide.photo
        ? `<img class="slide-image" src="${slide.photo}" alt="">`
        : `<div class="orbital"></div><div class="slide-art">${icon(slide.art || 'ticket-percent')}</div>`
    const action = $('.ctas button')
    action.dataset.do =
      slide.target === 'compare'
        ? 'compare'
        : slide.target === 'guide'
          ? 'guide'
          : /^\d+$/.test(slide.target)
            ? 'detail'
            : 'browse'
    action.dataset.id = slide.target || ''
    action.innerHTML =
      (slide.target === 'compare'
        ? 'So sánh ngay'
        : slide.target === 'guide'
          ? 'Xem video'
          : 'Khám phá ngay') + icon('arrow-right')
    $('.watch-guide').hidden = slide.target === 'guide'
    nav.innerHTML =
      slides.length > 1
        ? slides
            .map(
              (_, j) =>
                `<button data-go="${j}" aria-label="Banner ${j + 1}" aria-pressed="${i === j}"></button>`,
            )
            .join('') +
          `<button aria-label="${paused ? 'Tự động chuyển' : 'Tạm dừng'}">${icon(paused ? 'play' : 'pause')}</button>`
        : ''
    paint()
  }
  nav.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.go === undefined) {
      paused = !paused
      draw(index)
    } else draw(+b.dataset.go)
  }
  draw(0)
  if (slides.length > 1)
    setInterval(() => {
      if (!document.hidden && !paused && !modal.open && !hero.matches(':hover,:focus-within'))
        draw((index + 1) % slides.length)
    }, 7500)
}
function bot() {
  show(
    'Trợ lý mua hàng',
    `<small>Trả lời tự động theo chủ đề và tồn kho hiện tại của cửa hàng.</small><div class="answers"><p>Bạn muốn tìm sản phẩm hay cần trợ giúp với đơn hàng?</p></div>
 <div class="suggestions">${['Còn hàng', 'Cách thanh toán', 'Nhận gói', 'Bảo hành', 'Liên hệ'].map((t) => `<button class="outline">${t}</button>`).join('')}</div>
 <form id="ask"><label class="search"><input aria-label="Nhập câu hỏi" required maxlength="160" placeholder="Ví dụ Canva còn không?"><button aria-label="Gửi">${icon('send')}</button></label></form><small>Không nhập mật khẩu, OTP hay thông tin ngân hàng.</small>
 <a class="outline" href="/tai-khoan#ho-tro">Trao đổi với người bán</a>`,
  )
  function respond(value) {
    const q = normalizeSearch(value)
    const products = shop.products.filter(
      (p) => q.includes(normalizeSearch(p.name.split(' ')[0])) || normalizeSearch(p.name).includes(q),
    )
    let answer
    if (products.length || /con hang|ton kho|gia goi/.test(q))
      answer =
        (products.length ? products : shop.products)
          .map(
            (p) =>
              `<button data-do="detail" data-id="${p.id}">${escapeText(p.name)} · ${planTerm.label(p)} · ${listedPrice(p)} · ${stockText(p)}</button>`,
          )
          .join('') || 'Chưa có gói mở bán.'
    else if (/thanh toan|chuyen khoan|nap|qr|vi tien/.test(q))
      answer =
        'Chọn ví hoặc chuyển khoản ở bước thanh toán. Nếu đã chuyển tiền, mở giao dịch và chọn Kiểm tra thanh toán. Không chuyển lại.'
    else if (/bao hanh|doi tra|hoan tien|loi/.test(q))
      answer = 'Vào Tài khoản → Đơn hàng → Bảo hành. Mô tả vấn đề để cửa hàng kiểm tra và phản hồi.'
    else if (/nhan|giao|nang cap|kich hoat/.test(q))
      answer = 'Mở Đơn hàng → Nhận gói Pro để lấy mã hoặc chọn Xem trạng thái nâng cấp nếu giao qua email.'
    else if (/gia han|het han/.test(q))
      answer = 'Vào Tài khoản → Gói của tôi để xem hạn dự kiến và chọn Gia hạn.'
    else if (/lien he|zalo|ho tro|messenger/.test(q))
      answer = 'Chọn Hỗ trợ trong đơn hoặc xem <a href="/chinh-sach#lien-he">thông tin liên hệ.</a>'
    else
      answer =
        'Tôi chưa hiểu câu hỏi này. Bạn có thể chọn một chủ đề bên dưới hoặc gửi yêu cầu cho người bán.'
    const box = $('.answers')
    box.insertAdjacentHTML('beforeend', `<p class="asker">${escapeText(value)}</p><div>${answer}</div>`)
    box.scrollTop = box.scrollHeight
  }
  $('#ask').onsubmit = (e) => {
    e.preventDefault()
    const input = $('#ask input')
    if (input.value.trim()) respond(input.value.trim())
    input.value = ''
  }
  $('.suggestions').onclick = (e) => {
    const b = e.target.closest('button')
    if (b) respond(b.textContent)
  }
}
function redeem(form, items, change) {
  const input = $('#voucher'),
    btn = $('#applyVoucher'),
    label = $('#discountInfo')
  const base = total(items)
  let appliedCode = false
  const clearMessage = () => {
    label.textContent = ''
    label.classList.remove('coupon-error')
  }
  input.oninput = clearMessage
  btn.onclick = async () => {
    clearMessage()
    if (input.readOnly) {
      appliedCode = false
      input.readOnly = false
      input.value = ''
      btn.textContent = 'Áp dụng'
      label.textContent = ''
      change(base, '')
      return
    }
    btn.disabled = true
    input.readOnly = true
    try {
      const applied = await api('discount', { voucher: input.value, cart: items })
      if (!form.isConnected) return
      if (applied.subtotal !== base) return notify('Giá đã thay đổi, hãy mở lại giỏ hàng.')
      input.value = applied.voucher
      input.readOnly = true
      btn.textContent = 'Bỏ mã'
      appliedCode = true
      label.textContent = 'Đã giảm ' + money(applied.discount) + ' · Còn ' + money(applied.amount)
      change(applied.amount, applied.voucher)
    } catch (err) {
      label.textContent = err.status ? err.message : 'Không kiểm tra được mã. Vui lòng thử lại.'
      label.classList.add('coupon-error')
    } finally {
      btn.disabled = false
      input.readOnly = appliedCode
    }
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      btn.click()
    }
  }
}
function googleStart() {
  show(
    'Tiếp tục với Google',
    `<p>${shop.email ? 'Chọn đúng email đang đăng nhập để liên kết với Google.' : 'Dùng Gmail hoặc Google Workspace. Tài khoản mới sẽ dùng email Google. Nếu đã đăng ký bằng mật khẩu, hãy đăng nhập trước và liên kết Google tại Bảo mật.'}</p><form id="googleConsent">${shop.email ? otpFields('linkGoogle') : ''}${agreementBox()}<button class="primary">Tiếp tục với Google</button></form>`,
  )
  $('#googleConsent').onsubmit = async (e) => {
    e.preventDefault()
    const { url } = await api('google/start', { terms: shop.terms, otp: e.target.elements.otp?.value })
    location.assign(url)
  }
}
function otpForm(purpose, after) {
  const reset = purpose === 'reset'
  show(
    reset ? 'Quên mật khẩu' : 'Xác minh email',
    `<p>Nhận mã xác thực qua email. Mã có hiệu lực trong 10 phút.</p><form id="otpForm">
 <label>Email<input name="email" type="email" required ${reset ? '' : 'readonly'} value="${escapeText(reset ? '' : shop.email)}"></label>
 <button class="primary">Gửi mã OTP</button></form>`,
  )
  const f = $('#otpForm')
  f.onsubmit = async (e) => {
    e.preventDefault()
    const email = f.elements.email.value
    await api('otp/request', { email, purpose })
    f.innerHTML = `<small>Nếu tài khoản hợp lệ, hãy kiểm tra hộp thư và thư rác của ${escapeText(email)}.</small>
   <label>OTP<input name="otp" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></label>
   ${reset ? '<label>Mật khẩu mới<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label>' : ''}
   <button class="primary">Xác nhận</button>`
    f.onsubmit = async (event) => {
      event.preventDefault()
      await api('otp/confirm', { email, purpose, ...Object.fromEntries(new FormData(f)) })
      if (reset) {
        login()
        notify('Mật khẩu đã đổi. Hãy đăng nhập lại.')
      } else {
        if (after) return after()
        modal.close()
        notify('Email đã xác minh.')
      }
    }
  }
}

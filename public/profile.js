const accountPage = location.pathname.replace(/\/$/, '') === '/tai-khoan'
const personal = document.querySelector('#personal')
const sections = {
  'tong-quan': ['layout-dashboard', 'Tổng quan'],
  'don-hang': ['package', 'Đơn hàng'],
  'giao-dich': ['wallet', 'Ví & giao dịch', 'Ví'],
  'goi-pro': ['calendar-clock', 'Gói của tôi'],
  'thong-bao': ['bell', 'Thông báo'],
  vip: ['award', 'Thành viên VIP', 'VIP'],
  'bao-hanh': ['shield-plus', 'Bảo hành'],
  'yeu-thich': ['heart', 'Yêu thích'],
  'ho-tro': ['messages-square', 'Hỗ trợ'],
  'ho-so': ['user-round', 'Hồ sơ'],
  'bao-mat': ['shield-check', 'Bảo mật'],
}
const avatarColors = { blue: 'Xanh dương', violet: 'Tím', green: 'Xanh ngọc', orange: 'Cam', pink: 'Hồng' }
let personalData
let refreshIndex = 0
if (accountPage) {
  document.title = 'Tài khoản của tôi • ProMart'
  document.body.classList.add('my-page')
  document.querySelector('#store').hidden = true
  personal.hidden = false
  personal.innerHTML = '<p role="status">Đang tải trang cá nhân…</p>'
  window.addEventListener('hashchange', () => {
    if (personalData) {
      renderPersonal()
      window.scrollTo(0, 0)
    }
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload()
  })
}
function guestPage() {
  personalData = null
  personal.innerHTML = `<div class="profile-guest">
    <div class="guest-art"><img src="/shopping.svg" alt=""></div>
    <div><h1>Tài khoản của tôi</h1><p>Đăng nhập để nhận gói Pro, theo dõi đơn hàng và xem các giao dịch trong ví.</p>
    <button class="primary" data-do="account">${icon('log-in')}Đăng nhập</button>
    <a class="guide-link" href="/huong-dan">${icon('circle-play')}Video hướng dẫn mua hàng</a></div></div>`
  paint()
}
async function refreshPersonal() {
  const sequence = ++refreshIndex
  if (!shop.email) return guestPage()
  try {
    const [profile, purchases, purse, member] = await Promise.all([
      api('profile'),
      api('orders'),
      api('wallet'),
      api('member'),
    ])
    if (sequence !== refreshIndex) return
    if (profile.email !== shop.email) return location.reload()
    personalData = { profile, purchases, purse, member }
    shop.balance = purse.balance
    syncHeader()
    renderPersonal()
  } catch (err) {
    if (sequence !== refreshIndex) return
    if (err.status === 401) {
      shop.email = null
      shop.balance = 0
      syncHeader()
      return guestPage()
    }
    if (!personalData)
      personal.innerHTML = '<p>Chưa tải được tài khoản.</p><a class="outline" href="/tai-khoan">Tải lại</a>'
    showError(err)
  }
}
function initials(profile) {
  const parts = (profile.name || profile.email.split('@')[0]).split(/\s+/)
  return escapeText((parts[0].slice(0, 1) + (parts.length > 1 ? parts.at(-1).slice(0, 1) : '')).toUpperCase())
}
function avatar(profile) {
  if (personalData?.member.photo)
    return `<img class="avatar" alt="" src="${escapeText(personalData.member.photo)}">`
  return `<span aria-hidden="true" class="avatar" data-color="${profile.color}">${initials(profile)}</span>`
}
function profileBalance() {
  return `<div class="credit-card"><div class="row"><span>${icon('wallet')}Số dư ví</span><button aria-label="Ẩn hoặc hiện số dư ví" data-do="visibility" id="personalEye"></button></div>
    <strong id="personalBalance"></strong><button class="fund" data-do="topup">${icon('circle-plus')} Nạp tiền</button></div>`
}
function updateProfileBalance() {
  if (!$('#personalBalance')) return
  $('#personalBalance').textContent = hidden ? '••• ••• đ' : money(shop.balance)
  $('#personalEye').innerHTML = icon(hidden ? 'eye-off' : 'eye')
  paint()
}
function placeholder(symbol, title, description, action = '') {
  return `<div class="profile-empty">${icon(symbol)}<b>${title}</b><p>${description}</p>${action}</div>`
}
function pageHeading(title, subtitle) {
  return `<div class="row personal-heading"><div><h1>${title}</h1><p>${subtitle}</p></div><button class="outline reload" aria-label="Làm mới">${icon('refresh-cw')}<span>Làm mới</span></button></div>`
}
function orderPanel(list, summary = false) {
  const empty = placeholder(
    'shopping-bag',
    'Chưa có đơn hàng',
    'Chọn gói phù hợp để bắt đầu mua sắm.',
    '<a class="primary" href="/#catalog">Khám phá sản phẩm</a>',
  )
  return `<div class="account-box">
    ${
      summary
        ? `<div class="row block-title"><h2>Đơn hàng gần đây</h2><a href="#don-hang">Xem tất cả ${icon('arrow-right')}</a></div>`
        : `<div class="order-filter"><label class="search">${icon('search')}<input type="search" id="personalQuery" placeholder="Mã đơn hoặc tên sản phẩm" aria-label="Tìm đơn"></label>
    <select id="personalStatus" aria-label="Lọc đơn"><option value="">Tất cả trạng thái</option><option value="waiting">Chờ thanh toán</option><option value="processing">Chờ giao hàng</option><option value="done">Hoàn tất</option><option value="review">Cần đối soát</option><option value="closed">Đã hủy, lỗi hoặc hết hạn</option></select></div>`
    }
    <div id="purchaseList">${list.length ? list.map(orderCard).join('') : empty}</div></div>`
}
function overview({ profile, purchases }) {
  const paid = purchases.filter((o) => o.status === 'paid')
  const spending = paid.reduce((n, o) => n + o.total, 0)
  const open = paid.filter((o) => o.state === 'Đã thanh toán').length
  const replies = purchases.filter(
    (o) => o.messages.at(-1)?.author === 'shop' && !o.messages.at(-1).resolved,
  ).length
  return (
    pageHeading(
      'Xin chào' + (profile.name ? ', ' + escapeText(profile.name) : '') + '!',
      'Theo dõi các gói đã mua và hoạt động tài khoản.',
    ) +
    `<div class="personal-stats">${profileBalance()}
    <a href="#don-hang" class="stat"><span>${icon('package-check')}Đơn đã thanh toán</span><strong>${paid.length}</strong><small>${open ? open + ' đơn chờ giao' : purchases.length + ' đơn đã tạo'}</small></a>
    <a href="#giao-dich" class="stat"><span>${icon('chart-no-axes-combined')}Tổng chi tiêu</span><strong>${money(spending)}</strong><small>Đơn trả bằng ví và payOS</small></a></div>
    ${membershipSummary(spending)}
    ${replies ? `<a class="support-alert" href="#ho-tro">${icon('messages-square')}Cửa hàng đã trả lời trong ${replies} đơn. Xem phản hồi ${icon('chevron-right')}</a>` : ''}
    ${orderPanel(purchases.slice(0, 3), true)}
    <a class="tutorial-banner" href="/huong-dan">${icon('circle-play')}<span>Hướng dẫn mua hàng<small>Video từ bước đăng nhập đến nhận gói Pro</small></span>${icon('arrow-right')}</a>`
  )
}
function accountTransactions({ purse, purchases }) {
  const topups = purse.history.filter((p) => !p.orderId)
  const sales = purchases.filter((o) => o.code).map((o) => ({ ...o, amount: o.total, orderId: o.id }))
  const history = [...topups, ...sales].sort((a, b) => b.created - a.created)
  const total = topups.filter((p) => p.status === 'paid').reduce((n, p) => n + p.amount, 0)
  return (
    pageHeading('Ví & giao dịch', 'Lịch sử nạp tiền và thanh toán bằng ví hoặc chuyển khoản.') +
    `<div class="wallet-info">${profileBalance()}<div class="stat"><span>${icon('arrow-down-to-line')}Tổng nạp thành công</span><strong>${money(total)}</strong><small>Không gồm thanh toán trực tiếp</small></div></div>
  ${balanceHistory(purse.entries, purchases)}
  <div class="account-box"><h2>Lịch sử giao dịch</h2>${history.map((p) => `<button class="ledger-row" data-do="payment" data-id="${p.code}"><span>${icon(p.orderId ? 'shopping-bag' : 'wallet')}<span>${p.orderId ? 'Mua hàng' : 'Nạp ví'} · ${p.method === 'free' ? 'Miễn phí' : p.method === 'wallet' ? 'Ví' : 'payOS'}<small>#${p.code} · ${dateText(p.created)}</small></span></span><span>${p.status === 'paid' && p.amount ? (p.orderId ? '−' : '+') : ''}${money(p.amount + ((p.status === 'paid' && p.bonus) || 0))}${p.bonus ? '<small>Thưởng ' + money(p.bonus) + '</small>' : ''}${badge(p.status, p.status === 'paid' ? 'Thành công' : null)}</span></button>`).join('') || placeholder('receipt', 'Chưa có giao dịch', 'Các khoản nạp ví và thanh toán sẽ hiện ở đây.')}</div>`
  )
}
function favorites() {
  const saved = shop.products.filter((p) => likes.includes(p.id))
  return (
    pageHeading('Sản phẩm yêu thích', 'Danh sách yêu thích lưu trên trình duyệt này.') +
    `<div class="account-box">${saved.map((p) => `<div class="saved-item"><button data-do="detail" data-id="${p.id}"><span class="mini" style="background:${palette(p).split(',')[0]}">${productIcon(p)}</span><span>${escapeText(p.name)}<small>${listedPrice(p)} · ${stockText(p)}</small></span></button><button class="remove-like" data-do="like" data-id="${p.id}" aria-label="Bỏ yêu thích ${escapeText(p.name)}">${icon('heart')}</button></div>`).join('') || placeholder('heart', 'Chưa lưu sản phẩm nào', 'Nhấn trái tim trên sản phẩm để lưu tại đây.', '<a href="/#catalog" class="primary">Chọn sản phẩm</a>')}</div>`
  )
}
function accountSupport({ purchases }) {
  const list = purchases
    .filter((o) => o.messages.length)
    .sort((a, b) => b.messages.at(-1).created - a.messages.at(-1).created)
  return (
    pageHeading('Hỗ trợ đơn hàng', 'Nhắn thêm trong cuộc trò chuyện để mở lại yêu cầu đã xử lý.') +
    `<div class="account-box">
    <a class="outline" href="#don-hang">${icon('message-square-plus')} Chọn đơn cần hỗ trợ</a>
    ${
      list.length
        ? `<div class="inbox-filter"><label class="search">${icon('search')}<input type="search" id="threadSearch" placeholder="Mã đơn, sản phẩm, nội dung" aria-label="Tìm cuộc trò chuyện"></label>
    <select id="threadFilter" aria-label="Trạng thái hỗ trợ"><option value="">Tất cả</option><option value="buyer">Chờ trả lời</option><option value="shop">Đã trả lời</option><option value="resolved">Đã xử lý</option></select></div>
    <small id="noThreads" hidden>Không tìm thấy cuộc trò chuyện phù hợp.</small>`
        : ''
    }${
      list
        .map((o) => {
          const last = o.messages.at(-1)
          return `<button class="support-row" data-thread="${escapeText(o.id)}"><span>Đơn #${escapeText(o.code || o.id.slice(0, 8))} · ${dateText(last.created)}</span>
      ${threadBadge(o.messages)}<b>${o.items.map((p) => escapeText(p.name)).join(' · ')}</b><small>${escapeText(messagePreview(last))}</small></button>`
        })
        .join('') ||
      placeholder(
        'messages-square',
        'Chưa có trao đổi',
        'Các câu hỏi và phản hồi sẽ được lưu theo từng đơn hàng.',
      )
    }
    </div><a class="guide-link" href="/chinh-sach#ho-tro">Quy trình hỗ trợ và khiếu nại</a>`
  )
}
function editAccount({ profile: p }) {
  return (
    pageHeading('Hồ sơ cá nhân', 'Tùy chỉnh tên và màu đại diện của bạn.') +
    `<form class="account-box pref" id="userInfo">
    <div class="avatar-picker">${avatar(p)}<fieldset><legend>Màu đại diện</legend>${Object.entries(
      avatarColors,
    )
      .map(
        ([key, label]) =>
          `<input name="color" value="${key}" type="radio" data-color="${key}" title="${label}" aria-label="${label}" ${key === p.color ? 'checked' : ''}>`,
      )
      .join('')}</fieldset></div>
    <label>Tên hiển thị<input name="name" autocomplete="nickname" maxlength="60" value="${escapeText(p.name)}" placeholder="Nhập tên bạn muốn hiển thị"></label>
    <label>Email đăng nhập<input type="email" readonly value="${escapeText(p.email)}"></label>
    <small>Tên hiển thị là tùy chọn. Bạn có thể xóa tên rồi lưu để dùng lại email. Email đăng nhập cố định. Bạn có thể chọn email nhận gói khác khi thanh toán.</small>
    ${p.joined ? `<small>Ngày tham gia · ${dateText(p.joined)}</small>` : ''}
    ${otpFields('profile', true)}
    <small class="error" role="alert"></small><button type="submit" class="primary">${icon('check')}Lưu thay đổi</button></form>`
  )
}
function security({ profile: p }) {
  return (
    pageHeading('Bảo mật', 'Đổi mật khẩu ProMart và đăng xuất khỏi các thiết bị khác.') +
    `<form class="account-box pref" id="userSecurity">
    <label>Mật khẩu hiện tại<input type="password" name="current" autocomplete="current-password" required maxlength="128"></label>
    <label>Mật khẩu mới<input type="password" name="password" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="Tối thiểu 8 ký tự"></label>
    <label>Nhập lại mật khẩu mới<input type="password" name="repeat" autocomplete="new-password" required minlength="8" maxlength="128"></label>
    ${p.passwordChanged ? `<small>Lần đổi mật khẩu gần nhất · ${dateText(p.passwordChanged)}</small>` : ''}
    <small>Thiết bị đang dùng vẫn đăng nhập. Không cung cấp mật khẩu hoặc OTP cho bộ phận hỗ trợ.</small>
    ${otpFields('password')}
    <small role="alert" class="error"></small><button type="submit" class="primary">${icon('lock-keyhole')}Đổi mật khẩu</button></form>`
  )
}
function renderPersonal() {
  const tab = Object.hasOwn(sections, location.hash.slice(1)) ? location.hash.slice(1) : 'tong-quan'
  const { profile: p, purchases } = personalData
  const view = {
    'tong-quan': overview,
    'don-hang': () =>
      pageHeading('Đơn hàng của tôi', 'Xem chi tiết, nhận gói Pro hoặc gửi yêu cầu hỗ trợ.') +
      orderPanel(purchases),
    'giao-dich': accountTransactions,
    'ho-tro': accountSupport,
    'yeu-thich': favorites,
    'goi-pro': myPlans,
    'thong-bao': inbox,
    vip: benefitView,
    'bao-hanh': warranties,
    'ho-so': (data) => editAccount(data) + photoControls(),
    'bao-mat': (data) => security(data) + passkeyPanel(data) + loginDevices(data),
  }[tab]
  personal.innerHTML = `<aside class="account-sidebar">
    <a href="#ho-so" class="profile-id">${avatar(p)}<span>${escapeText(p.name || 'Tài khoản của tôi')}<small>${escapeText(p.email)}</small></span></a>
    <nav aria-label="Trang cá nhân">${Object.entries(sections)
      .map(
        ([key, [symbol, label, short]]) =>
          `<a href="#${key}" ${key === tab ? 'aria-current="page"' : ''}>${icon(symbol)}${short ? `<span class="wide-label">${label}</span><span class="compact-label">${short}</span>` : label}</a>`,
      )
      .join('')}
      <a href="/huong-dan">${icon('circle-play')}Hướng dẫn</a></nav>
    <button class="exit" data-do="logout">${icon('log-out')}Đăng xuất</button></aside>
    <div class="account-content">${view(personalData)}</div>`
  const content = $('.account-content')
  bindOrders(content, purchases)
  customerControls()
  $('.reload').onclick = async (e) => {
    e.currentTarget.disabled = true
    await refreshPersonal()
    $('.reload')?.removeAttribute('disabled')
  }
  if (tab === 'ho-tro' && $('#threadSearch')) {
    const rows = [...content.querySelectorAll('[data-thread]')].map((row) => {
      const order = purchases.find((o) => o.id === row.dataset.thread)
      const last = order.messages.at(-1)
      return {
        row,
        status: last.resolved ? 'resolved' : last.author,
        text: normalizeSearch(
          [order.code, ...order.items.map((p) => p.name), ...order.messages.map(messagePreview)].join(' '),
        ),
      }
    })
    $('#threadSearch').oninput = $('#threadFilter').onchange = () => {
      const q = normalizeSearch($('#threadSearch').value),
        status = $('#threadFilter').value
      for (const entry of rows)
        entry.row.hidden = !entry.text.includes(q) || !!(status && status !== entry.status)
      $('#noThreads').hidden = rows.some((entry) => !entry.row.hidden)
    }
  }
  if (tab === 'don-hang') {
    const filter = () => {
      const q = normalizeSearch($('#personalQuery').value)
      const status = $('#personalStatus').value
      const list = purchases.filter((o) => {
        const group =
          o.state === 'Hoàn tất'
            ? 'done'
            : o.status === 'paid'
              ? 'processing'
              : o.status === 'review'
                ? 'review'
                : ['pending', 'creating'].includes(o.status)
                  ? 'waiting'
                  : 'closed'
        return (
          (!status || group === status) &&
          normalizeSearch([o.code, orderState(o), ...o.items.map((i) => i.name)].join(' ')).includes(q)
        )
      })
      $('#purchaseList').innerHTML = list.map(orderCard).join('') || '<p>Không có đơn hàng phù hợp.</p>'
      paint()
    }
    $('#personalQuery').oninput = $('#personalStatus').onchange = filter
  }
  if ($('#userInfo')) {
    bindPhoto()
    $('#userInfo').oninput = () => {
      const values = Object.fromEntries(new FormData($('#userInfo')))
      const otp = $('#userInfo .otp-entry')
      if (otp) {
        otp.hidden = values.name.trim() === p.name
        otp.querySelector('input').required = !otp.hidden
      }
      $('.avatar-picker .avatar').outerHTML = avatar({ ...p, ...values, name: values.name.trim() })
    }
  }
  const form = personal.querySelector('form')
  if (form)
    form.onsubmit = async (event) => {
      event.preventDefault()
      const save = form.querySelector('[type=submit]')
      const error = form.querySelector('.error')
      const { name, color, current, password, repeat, otp } = Object.fromEntries(new FormData(form))
      if (password && password !== repeat) {
        error.textContent = 'Mật khẩu nhập lại chưa khớp.'
        return
      }
      error.textContent = ''
      save.disabled = true
      try {
        if (form.id === 'userInfo') personalData.profile = await api('profile', { name, color, otp })
        else Object.assign(p, await api('profile/password', { current, password, otp }))
        renderPersonal()
        notify(password ? 'Đã đổi mật khẩu và đăng xuất các thiết bị khác.' : 'Đã lưu hồ sơ.')
      } catch (err) {
        if (err.status === 401) return location.reload()
        error.textContent = err.status ? err.message : 'Chưa thể lưu. Vui lòng kiểm tra kết nối.'
      } finally {
        save.disabled = false
      }
    }
  updateProfileBalance()
  paint()
}

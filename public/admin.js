const root = $('#admin')
let data
let tab = 'products'
let register = false
const tabs = {
  products: 'Sản phẩm',
  orders: 'Đơn hàng',
  transactions: 'Giao dịch',
  customers: 'Khách hàng',
  support: 'Hỗ trợ',
}
function auth() {
  orderDay = search = selection = ''
  data = null
  $('#logout').hidden = true
  root.innerHTML = `<section class="admin-login">
    <div class="admin-art">
      ${icon('shield-check')}
      <h1>Quản trị<br>ProMart</h1>
      <p>Quản lý sản phẩm, tồn kho, đơn hàng và thanh toán payOS.</p>
    </div>
    <div class="admin-form">
      <h2>${register ? 'Tạo tài khoản quản trị' : 'Đăng nhập quản trị'}</h2>
      <p>Khu vực dành riêng cho quản trị viên.</p>
      ${authForm(register, true)}
      <button id="switch">${register ? 'Đã có tài khoản? Đăng nhập' : 'Tạo tài khoản quản trị'}</button>
    </div>
  </section>`
  $('#switch').onclick = () => {
    register = !register
    auth()
  }
  paint()
  bindAuth(register, true, dashboard)
}
let search = ''
let selection = ''
let page = 0
let orderDay = ''
let clockOffset = 0
function selectedDay(value = orderDay) {
  const now = Date.now() + clockOffset
  if (value === 'today') return orderBatch.dayKey(now)
  if (value === 'yesterday') return orderBatch.dayKey(now - 86400000)
  return value
}
function setOrderDay(value) {
  orderDay = value
  page = 0
  table()
}
const pageSize = 12
const awaiting = (o) => o.messages.at(-1)?.author === 'buyer'
const pending = (o) => o.status === 'paid' && o.state === 'Đã thanh toán'
const inventory = (p) =>
  !p.active ? 'Đã ẩn' : p.locked || p.blocked ? 'Đã khóa' : !p.stock ? 'Hết hàng' : 'Đang bán'
const groups = {
  products: {
    'Đang bán': (r) => inventory(r) === 'Đang bán',
    'Cảnh báo kho': (r) => r.active && r.stock <= data.design.warning,
    'Rà soát quyền': (r) => r.active && (!r.rights || r.rights === 'legacy' || r.blocked),
    'Hết hàng': (r) => inventory(r) === 'Hết hàng',
    'Đã khóa': (r) => r.locked,
    'Đã ẩn': (r) => !r.active,
    'Thiếu điều kiện': (r) => !r.license || (!r.lead && r.delivery !== 'auto'),
  },
  orders: {
    'Chờ giao': pending,
    'Đã giao một phần': (r) => r.partial,
    'Chờ thanh toán': (r) => r.status === 'pending',
    'Hoàn tất': (r) => r.state === 'Hoàn tất',
    'Cần đối soát': (r) => r.status === 'review',
    'Đã hủy hoặc hết hạn': (r) => ['expired', 'cancelled', 'failed'].includes(r.status),
  },
  transactions: {
    'Đã thanh toán': (r) => r.status === 'paid',
    'Chờ thanh toán': (r) => r.status === 'pending',
    'Cần đối soát': (r) => r.status === 'review',
    'Nạp ví': (r) => !r.orderId,
    'Mua hàng': (r) => r.orderId,
  },
  customers: { 'Có số dư': (r) => r.balance > 0, 'Số dư 0đ': (r) => r.balance === 0 },
  support: {
    'Chờ trả lời': awaiting,
    'Đã trả lời': (r) => !awaiting(r) && !r.messages.at(-1)?.resolved,
    'Đã xử lý': (r) => r.messages.at(-1)?.resolved,
    'Đơn chờ giao': pending,
  },
}
function selectTab(name, filter = '') {
  orderDay = ''
  tab = name
  const activeTab = root.querySelector('[data-tab="' + name + '"]')
  activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  search = $('#find').value = ''
  selection = filter
  page = 0
  table()
}
function exportReport(rows) {
  // Summary data only. Do not export buyer emails, messages, or delivery codes.
  const summaries = {
    products: ['Tên sản phẩm', 'Danh mục', 'Giá (VND)', 'Tháng', 'Ngày', 'Có sẵn', 'Đang giữ', 'Trạng thái'],
    orders: ['Đơn hàng', 'Ngày tạo', 'Sản phẩm', 'Tổng (VND)', 'Trạng thái'],
    transactions: ['Mã giao dịch', 'Ngày tạo', 'Loại', 'Phương thức', 'Số tiền (VND)', 'Trạng thái'],
  }
  const values = rows.map((r) =>
    tab === 'products'
      ? [r.name, r.category, r.price, r.months, r.days ?? 0, r.stock, r.reserved, inventory(r)]
      : tab === 'orders'
        ? [
            r.code || r.id,
            orderBatch.dateText(r.created),
            r.items.map((i) => i.name + ' · ' + planTerm.label(i) + ' × ' + i.q).join(', '),
            r.total,
            orderState(r),
          ]
        : [
            r.code,
            dateText(r.created),
            r.orderId ? 'Mua hàng' : 'Nạp ví',
            r.method,
            r.amount,
            states[r.status],
          ],
  )
  exportCsv('ProMart-' + tab + '.csv', [summaries[tab], ...values])
}
function exportCsv(filename, lines) {
  function cell(value) {
    if (typeof value === 'number') return String(value)
    const s = String(value).replace(/[\r\n\t]+/g, ' ')
    return '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
  }
  downloadFile(filename, lines.map((line) => line.map(cell).join(',')).join('\r\n'), 'text/csv')
}
async function dashboard() {
  try {
    data = await api('admin/dashboard')
  } catch (err) {
    if (err.status === 401) return auth()
    throw err
  }
  clockOffset = data.serverTime - Date.now()
  $('#logout').hidden = false
  data.support = data.orders
    .filter((o) => o.messages.length)
    .sort(
      (a, b) =>
        Number(awaiting(b)) - Number(awaiting(a)) || b.messages.at(-1).created - a.messages.at(-1).created,
    )
  const waiting = data.support.filter(awaiting).length
  const paid = data.transactions.filter((p) => p.status === 'paid')
  const revenue = paid.filter((p) => p.orderId).reduce((n, p) => n + p.amount, 0)
  const metrics = [
    ['Doanh thu từ đầu', money(revenue), 'chart-no-axes-combined', 'orders', ''],
    ['Đơn chờ giao', data.orders.filter(pending).length, 'package', 'orders', 'Chờ giao'],
    [
      'Sản phẩm hết hàng',
      data.products.filter(groups.products['Hết hàng']).length,
      'package-x',
      'products',
      'Hết hàng',
    ],
    ['Hỗ trợ chờ trả lời', waiting, 'messages-square', 'support', 'Chờ trả lời'],
  ]
  const icons = {
    products: 'box',
    orders: 'shopping-bag',
    transactions: 'arrow-left-right',
    customers: 'users',
    support: 'messages-square',
  }
  const incomplete = ['name', 'phone', 'email', 'address', 'registration'].some((k) => !data.storefront[k])
  const config = data.settings
  root.innerHTML = `
    <div class="row page-heading"><div><h2>Tổng quan cửa hàng</h2><small>${escapeText(data.email)}</small></div>
    <div class="row-actions"><button class="outline" id="profile">${icon('store')} Thông tin người bán</button><button class="outline" id="refresh">${icon('refresh-cw')} Làm mới</button></div></div>
    <div class="metrics">${metrics.map(([label, value, i, name, filter]) => `<button data-target="${name}" data-filter="${filter}">${icon(i)}<span>${label}</span><b>${value}</b>${icon('arrow-up-right')}</button>`).join('')}</div>
    <div class="gateway">${icon('landmark')}<div><b>${escapeText(config.storage)} · payOS · ${config.demo ? 'Bản thử miễn phí' : config.missing?.length ? 'Thiếu khóa trên máy chủ' : data.payos ? 'Đang bật' : config.hasKeys ? 'Đang tắt' : 'Chưa cấu hình'}</b>
    <small>${config.demo ? 'Không nhận tiền thật.' : config.webhook ? 'Webhook · ' + escapeText(config.webhook) : 'Thiết lập kênh chuyển khoản và nạp ví.'}</small></div>
    <button class="outline" id="config">${icon('settings-2')} Cấu hình API</button></div>
    ${incomplete ? `<button id="incomplete">${icon('circle-alert')}Bổ sung thông tin người bán công khai cho trang chính sách ${icon('chevron-right')}</button>` : ''}
    <div class="panel">
    <nav aria-label="Quản lý cửa hàng">${Object.entries(tabs)
      .map(
        ([key, label]) =>
          `<button data-tab="${key}">${icon(icons[key])}${label}${key === 'support' && waiting ? `<b>${waiting}</b>` : ''}</button>`,
      )
      .join('')}</nav>
    <div id="orderDates" hidden>
      <span>Ngày đặt <small>Giờ Việt Nam</small></span>
      <div class="day-options">
        <button data-day="">Tất cả</button><button data-day="today">Hôm nay</button><button data-day="yesterday">Hôm qua</button>
      </div>
      <input type="date" id="orderDate" aria-label="Chọn ngày đặt hàng">
      ${data.role === 'owner' ? '<button class="outline" id="salesByDate">Thống kê sản phẩm</button>' : ''}
      <small id="dayInfo" aria-live="polite"></small>
    </div>
    <div class="row tools">
    <label class="search">${icon('search')}<input id="find" aria-label="Tìm kiếm" type="search" value="${escapeText(search)}"></label>
    <select id="segment" aria-label="Lọc danh sách"></select>
    <button id="export" class="outline">${icon('download')}Xuất CSV</button>
    <button class="primary" id="approveEmails" hidden>${icon('mail-check')}Duyệt theo email</button>
    <button class="primary" id="newProduct" hidden>${icon('plus')} Thêm sản phẩm</button>
    </div>
    <div id="records"></div><div class="row pagination"><small id="total"></small>
    <div class="row-actions"><button class="outline" id="prev" aria-label="Trang trước">${icon('chevron-left')}</button><span id="index"></span><button class="outline" id="next" aria-label="Trang sau">${icon('chevron-right')}</button></div></div>
    </div>`
  $('#refresh').onclick = dashboard
  $('#profile').onclick = editSeller
  if (incomplete) $('#incomplete').onclick = editSeller
  for (const b of root.querySelectorAll('[data-day]')) b.onclick = () => setOrderDay(b.dataset.day)
  $('#orderDate').onchange = (e) => setOrderDay(e.target.value)
  if ($('#salesByDate')) $('#salesByDate').onclick = () => productReport(orderDay || 'today')
  $('#newProduct').onclick = () => editProduct()
  $('#config').onclick = editGateway
  $('#find').oninput = (e) => {
    page = 0
    search = e.target.value
    table()
  }
  $('#segment').onchange = (e) => {
    page = 0
    selection = e.target.value
    table()
  }
  $('#prev').onclick = () => {
    page--
    table()
  }
  $('#next').onclick = () => {
    page++
    table()
  }
  for (const b of root.querySelectorAll('[data-tab]')) b.onclick = () => selectTab(b.dataset.tab)
  for (const b of root.querySelectorAll('[data-target]'))
    b.onclick = () => {
      selectTab(b.dataset.target, b.dataset.filter)
      $('.panel').scrollIntoView({ block: 'nearest' })
    }
  management()
  livePanel()
  table()
  if (data.role === 'owner' && /^#ket-noi(?:-[a-z]+)?$/.test(location.hash)) {
    const result = location.hash.slice('#ket-noi-'.length)
    history.replaceState(null, '', '/admin')
    connectionPanel(result)
  }
}
function table() {
  for (const b of root.querySelectorAll('[data-tab]')) {
    b.classList.toggle('current', b.dataset.tab === tab)
    b.setAttribute('aria-pressed', String(b.dataset.tab === tab))
  }
  $('#approveEmails').hidden = tab !== 'orders' || data.role === 'catalog'
  $('#newProduct').hidden = tab !== 'products'
  $('#find').placeholder =
    tab === 'support'
      ? 'Mã đơn, email, nội dung hỗ trợ'
      : tab === 'products'
        ? 'Tìm tên hoặc danh mục'
        : tab === 'orders'
          ? 'Mã đơn, người mua, email, sản phẩm'
          : 'Tìm theo mã hoặc email'
  const filter = normalizeSearch(search)
  const fields = {
    products: ['Sản phẩm', 'Danh mục', 'Giá bán', 'Có sẵn', 'Trạng thái', 'Thao tác'],
    orders: ['Đơn hàng', 'Sản phẩm', 'Tổng tiền', 'Trạng thái', 'Thao tác'],
    transactions: ['Giao dịch', 'Loại', 'Số tiền', 'Trạng thái', 'Thao tác'],
    customers: ['Email', 'Số dư ví', 'Trạng thái', 'Thao tác'],
    support: ['Đơn hàng', 'Tin nhắn mới nhất', 'Trạng thái', 'Thao tác'],
  }[tab]
  const filters = groups[tab]
  $('#orderDates').hidden = tab !== 'orders'
  const day = tab === 'orders' ? selectedDay() : ''
  const scope = day ? data.orders.filter((r) => orderBatch.dayKey(r.created) === day) : data[tab]
  const buyers = new Map(tab === 'orders' ? data.customers.map((c) => [c.email, c.name]) : [])
  $('#segment').innerHTML =
    '<option value="">Tất cả (' +
    scope.length +
    ')</option>' +
    Object.keys(filters)
      .map((key) => `<option value="${key}">${key} (${scope.filter(filters[key]).length})</option>`)
      .join('')
  $('#segment').value = selection
  const matching = scope.filter(
    (r) =>
      (!selection || filters[selection](r)) &&
      normalizeSearch(
        [
          r.email,
          buyers.get(r.email),
          r.code,
          r.id,
          orderState(r),
          states[r.status],
          r.name,
          r.category,
          r.months != null ? planTerm.label(r) : '',
          r.items?.map((p) => p.name + ' ' + planTerm.label(p)).join(' '),
          tab === 'support' ? r.messages.map((m) => m.text).join(' ') : '',
          r.items?.flatMap((p) => p.recipients || []).join(' '),
        ].join(' '),
      ).includes(filter),
  )
  if (tab === 'orders') {
    for (const b of root.querySelectorAll('[data-day]'))
      b.setAttribute('aria-pressed', String(b.dataset.day === orderDay))
    $('#orderDate').value = day
    const waiting = matching.filter(pending)
    $('#dayInfo').textContent =
      matching.length +
      ' đơn · ' +
      new Set(matching.map((o) => o.email)).size +
      ' người đặt · ' +
      waiting.length +
      ' chờ giao'
    $('#approveEmails').disabled = !waiting.length
    $('#approveEmails').onclick = () => approvalDialog(waiting, day)
  }
  const pages = Math.max(1, Math.ceil(matching.length / pageSize))
  page = Math.max(0, Math.min(page, pages - 1))
  $('#prev').disabled = page === 0
  $('#next').disabled = page === pages - 1
  $('#index').textContent = page + 1 + ' / ' + pages
  $('#total').textContent =
    matching.length +
    ' kết quả' +
    (tab === 'customers'
      ? ' · Tổng số dư ' + money(matching.reduce((n, c) => n + c.balance, 0))
      : tab === 'transactions'
        ? ' · Tổng nạp ví thành công ' +
          money(matching.filter((p) => !p.orderId && p.status === 'paid').reduce((n, p) => n + p.amount, 0))
        : '')
  $('#export').hidden = ['support', 'customers'].includes(tab)
  $('#export').disabled = !matching.length
  $('#export').onclick = () => exportReport(matching)
  const rows = matching.slice(page * pageSize, (page + 1) * pageSize)
  const cells = rows.map((r) => {
    if (tab === 'products')
      return [
        `<div class="prod"><div class="prod-logo">${r.logo === 'package' ? icon('package') : `<s style="--icon:url(/icons/${r.logo}.svg)"></s>`}</div><div><b>${escapeText(r.name)}</b><small>#${r.id} · ${planTerm.label(r)} · ${r.delivery === 'auto' ? 'Tự động' : 'Theo email'}</small></div></div>`,
        escapeText(r.category),
        `<b>${r.gemTiers ? 'Từ ' : ''}${money(r.price)}</b>${r.old > r.price ? `<small><del>${money(r.old)}</del></small>` : ''}`,
        `<b class="stock-value">${r.stock.toLocaleString('vi-VN')}</b>${r.reserved ? '<small>Đang giữ ' + r.reserved + '</small>' : ''}`,
        !r.active
          ? badge('', 'Đã ẩn')
          : r.blocked
            ? badge('failed', 'Dừng phân phối')
            : r.locked
              ? badge('pending', 'Đã khóa')
              : !r.stock
                ? badge('failed', 'Hết hàng')
                : badge('paid', 'Đang bán'),
        `<div class="row-actions"><button class="outline" data-product="${r.id}">${icon('pencil')} Sửa</button>
        <button class="outline" data-lock="${r.id}" aria-label="${r.locked ? 'Mở khóa' : 'Khóa'} ${escapeText(r.name)}">${icon(r.locked ? 'lock-open' : 'lock-keyhole')} ${r.locked ? 'Mở khóa' : 'Khóa'}</button></div>`,
      ]
    const email = escapeText(r.email)
    if (tab === 'customers')
      return [
        email,
        money(r.balance),
        r.blocked ? badge('failed', 'Đã khóa') : badge('paid', 'Hoạt động'),
        `<button class="outline" data-customer="${email}">Lịch sử & khóa</button>`,
      ]
    const buyer = buyers.get(r.email)
    const details = `<b>#${r.code || r.id.slice(0, 8)}</b>${buyer ? `<small>${escapeText(buyer)}</small>` : ''}<small>${email}</small><small>${tab === 'orders' ? orderBatch.dateText(r.created) : dateText(r.created)}</small>`
    if (tab === 'support') {
      const last = r.messages.at(-1)
      return [
        details + `<small>${r.items.map((p) => escapeText(p.name)).join(' · ')}</small>`,
        `<span class="excerpt">${escapeText(last.text)}</span><small>${dateText(last.created)}</small>`,
        threadBadge(r.messages),
        `<div class="row-actions"><button class="outline" data-reply="${r.id}">${icon('reply')} Trả lời</button>
        <button class="outline" data-open-order="${r.id}">Xem đơn</button></div>`,
      ]
    }
    const method =
      r.method === 'payos'
        ? 'payOS'
        : r.method === 'free'
          ? 'Miễn phí'
          : r.method === 'wallet'
            ? 'Ví ProMart'
            : 'Thử nghiệm'
    const check =
      data.role === 'owner' && ['pending', 'review'].includes(r.status)
        ? `<button class="outline" data-check="${r.code}">Đối soát</button>`
        : '—'
    if (tab === 'transactions')
      return [
        details,
        (r.orderId ? 'Mua hàng' : 'Nạp ví') + ' · ' + method,
        money(r.amount) + (r.bonus ? '<small>Thưởng ' + money(r.bonus) + '</small>' : ''),
        badge(r.status),
        check,
      ]
    const waiting = pending(r) ? orderBatch.manual(r) : []
    return [
      details,
      r.items
        .map((p) => {
          const delivered = p.deliveredAt || r.state === 'Hoàn tất'
          const title = `<b>${escapeText(p.name)} × ${p.q}</b><small>${planTerm.label(p)}</small>`
          let info = ''
          if (p.delivery === 'auto') info = r.status === 'paid' ? 'Đã giao tự động' : 'Giao tự động'
          else if (r.status !== 'paid') info = p.gemOrder ? 'Nạp ngọc theo email' : 'Nâng cấp theo email'
          else
            info = `${delivered ? 'Đã giao' + (p.deliveredAt ? ' · ' + orderBatch.dateText(p.deliveredAt) : '') : 'Chờ giao'}
          ${(p.recipients || [r.email]).map((email) => `<div class="recipient">${escapeText(email)}</div>`).join('')}
          ${!delivered && waiting.length > 1 ? `<button class="outline" data-complete="${r.id}" data-product-id="${p.id}">Duyệt riêng</button>` : ''}`
          return `<div class="fulfillment">${title}<div class="delivery-info">${info}</div></div>`
        })
        .join(''),
      money(r.total) +
        '<small>' +
        method +
        '</small>' +
        (r.voucher ? `<small>${escapeText(r.voucher)} · −${money(r.discount)}</small>` : ''),
      badge(r.partial ? 'pending' : r.status, orderState(r)),
      `<div class="row-actions">
      ${
        waiting.length
          ? `<button class="primary" data-complete="${r.id}">${waiting.length > 1 ? 'Duyệt tất cả' : r.partial ? 'Duyệt gói còn lại' : waiting[0].item.gemOrder ? 'Đã giao đủ' : 'Đã nâng cấp'}</button>
        <button class="outline" data-copy-recipients="${r.id}">${icon('copy')} Sao chép email</button>`
          : check === '—'
            ? ''
            : check
      }
      <button class="outline" data-reply="${r.id}">${icon('messages-square')} Hỗ trợ</button></div>`,
    ]
  })
  $('#records').innerHTML =
    `<table><thead><tr>${fields.map((s) => '<th>' + s + '</th>').join('')}</tr></thead>
    <tbody>${cells.map((row) => '<tr>' + row.map((s, i) => `<td data-label="${fields[i]}"><div>${s}</div></td>`).join('') + '</tr>').join('')}</tbody></table>
    ${rows.length ? '' : '<div class="empty">Chưa có dữ liệu phù hợp.</div>'}`
  paint()
}
root.addEventListener('click', async (e) => {
  const person = e.target.closest('[data-customer]')
  if (person) return customerDetail(person.dataset.customer)
  const orderLink = e.target.closest('[data-open-order]')
  if (orderLink) {
    selectTab('orders')
    const order = data.orders.find((o) => o.id === orderLink.dataset.openOrder)
    search = $('#find').value = String(order.code || order.id)
    table()
    return
  }
  const copy = e.target.closest('[data-copy-recipients]')
  if (copy) {
    const order = data.orders.find((o) => o.id === copy.dataset.copyRecipients)
    const emails = orderBatch.manual(order).flatMap((line) => line.recipients)
    try {
      await navigator.clipboard.writeText(emails.join('\n'))
      notify('Đã sao chép ' + emails.length + ' email nhận hàng.')
    } catch {
      notify('Trình duyệt chưa cho phép sao chép. Hãy chọn email trong đơn.')
    }
    return
  }
  const thread = e.target.closest('[data-reply]')
  if (thread) return reply(data.orders.find((o) => o.id === thread.dataset.reply))
  const edit = e.target.closest('[data-product]')
  if (edit) return editProduct(data.products.find((p) => p.id === Number(edit.dataset.product)))
  const lock = e.target.closest('[data-lock]')
  if (lock) {
    const p = data.products.find((item) => item.id === Number(lock.dataset.lock))
    lock.disabled = true
    try {
      await api('admin/products/' + p.id, { ...p, locked: !p.locked })
      await dashboard()
      notify((p.locked ? 'Đã mở khóa ' : 'Đã khóa ') + p.name + '.')
    } catch (err) {
      if (err.status === 401) auth()
      showError(err)
    } finally {
      lock.disabled = false
    }
    return
  }
  const b = e.target.closest('[data-check],[data-complete]')
  if (!b) return
  const id = b.dataset.complete
  let body = {}
  if (id) {
    const order = data.orders.find((o) => o.id === id)
    const lines = orderBatch
      .manual(order)
      .filter(({ item }) => !b.hasAttribute('data-product-id') || item.id === Number(b.dataset.productId))
    if (
      !lines.length ||
      !confirm(
        'Xác nhận đã giao đủ các mục sau trong đơn #' +
          order.code +
          ' (kể cả phần tặng)?\n' +
          lines
            .map(
              ({ item, recipients }) =>
                item.name + ' · ' + planTerm.label(item) + ' × ' + item.q + ' · ' + recipients.join(', '),
            )
            .join('\n'),
      )
    )
      return
    body = { products: lines.map(({ item }) => item.id) }
  }
  b.disabled = true
  try {
    const result = await api(
      id ? 'admin/orders/' + id + '/complete' : 'admin/payments/' + b.dataset.check + '/check',
      body,
    )
    await dashboard()
    notify(
      !id
        ? 'Đã kiểm tra với payOS.'
        : result.partial
          ? 'Đã duyệt gói đã chọn. Đơn vẫn còn sản phẩm chờ giao.'
          : 'Đã hoàn tất đơn hàng.',
    )
  } catch (err) {
    if (err.status === 401) auth()
    showError(err)
  } finally {
    b.disabled = false
  }
})
$('#logout').onclick = async () => {
  await api('admin/logout', {})
  register = false
  tab = 'products'
  search = selection = ''
  page = 0
  auth()
}
const editor = $('#editor')
editor.onclose = () => {
  if (editor.open) return
  const toast = $('#toast')
  if (toast) document.body.append(toast)
  editor.replaceChildren()
}
function edit(title, content, label, submit) {
  editor.innerHTML = `<div class="row"><h2 id="editorTitle">${title}</h2>
    <button class="close" aria-label="Đóng">${icon('x')}</button></div>
    <form autocomplete="off">${content}<small role="alert" class="error"></small>
    <div class="save-row"><button type="button" class="outline">Hủy</button>
    <button class="primary" type="submit">${icon('check')} ${label}</button></div></form>`
  const form = editor.querySelector('form')
  const buttons = editor.querySelectorAll('button')
  for (const button of editor.querySelectorAll('.close,.save-row .outline'))
    button.onclick = () => editor.close()
  form.onsubmit = async (e) => {
    e.preventDefault()
    const action = e.submitter?.value
    if (
      action === 'confirm' &&
      !confirm(
        'Đăng ký webhook cho cấu hình đã lưu? Thao tác này có thể thay thế webhook hiện tại của kênh payOS.',
      )
    )
      return
    const error = form.querySelector('.error')
    error.textContent = ''
    for (const b of buttons) b.disabled = true
    try {
      const message = await submit(Object.fromEntries(new FormData(form)), action)
      editor.close()
      await dashboard()
      notify(message)
    } catch (err) {
      if (err.status === 401) {
        editor.close()
        auth()
        return
      }
      error.textContent = err.status ? err.message : 'Chưa thể lưu thay đổi. Hãy thử lại.'
    } finally {
      for (const b of buttons) b.disabled = false
    }
  }
  paint()
  editor.showModal()
  editor.scrollTop = 0
}
function editSeller() {
  const field = (key, label, max, type = 'text') =>
    `<label>${label}<input type="${type}" name="${key}" maxlength="${max}" value="${escapeText(data.storefront[key])}"></label>`
  edit(
    'Thông tin người bán',
    `
    <div class="hint">Thông tin này sẽ công khai ở chân trang và <a class="legal-link" href="/chinh-sach" target="_blank" rel="noopener">trang chính sách</a>. Chỉ nhập thông tin kinh doanh dùng để công bố.</div>
    ${field('name', 'Tên pháp lý của người bán', 160)}
    ${field('registration', 'Số đăng ký kinh doanh hoặc mã số thuế', 140)}
    ${field('address', 'Địa chỉ liên hệ', 250)}
    ${field('phone', 'Điện thoại', 25, 'tel')}
    ${field('email', 'Email hỗ trợ', 254, 'email')}
    ${field('hours', 'Giờ hỗ trợ', 100)}
    <small>Đối chiếu hồ sơ, kiểm tra quyền phân phối và hoàn thành nghĩa vụ thông báo thương mại điện tử trước khi bán. Lưu thông tin tại đây không thay thế thủ tục với cơ quan có thẩm quyền.</small>`,
    'Lưu và công khai',
    async (values) => {
      await api('admin/storefront', values)
      return 'Đã cập nhật thông tin người bán.'
    },
  )
}
function reply(order) {
  edit(
    'Hỗ trợ đơn #' + escapeText(order.code || order.id.slice(0, 8)),
    `<small class="break">${escapeText(order.email)}</small>
    ${chatHistory(order, 'shop')}
    <label class="switch"><input type="checkbox" name="resolve">Đánh dấu đã xử lý sau khi gửi</label>`,
    'Gửi phản hồi',
    async ({ text, resolve }) => {
      await api('admin/orders/' + order.id + '/support', { text, resolve: resolve === 'on' })
      return 'Đã gửi trả lời vào đơn hàng.'
    },
  )
  bindConversation(order, 'shop')
}
function gemFields(p) {
  return `<div class="hint gem-editor">
    <b>Bảng giá Ngọc Duolingo</b>
    <small>Giá và thưởng của số lượng tự nhập được tính đều giữa hai mốc gần nhất. Mỗi lần nạp trừ một lượt trong kho.</small>
    ${p.gemTiers
      .map(
        (tier, i) => `<b>${gemRules.bases[i].toLocaleString('vi-VN')} ngọc</b>
      <div class="field-pair">
        ${adminField('Giá (đ)', 'gemPrice' + i, tier.price, 'number', 'min="2000" max="100000000" required')}
        ${adminField('Ngọc tặng', 'gemBonus' + i, tier.bonus, 'number', 'min="0" max="100000" required')}
      </div>`,
      )
      .join('')}
    <small>Mốc sau phải có giá và ngọc tặng bằng hoặc cao hơn mốc trước.</small>
  </div>`
}
function editProduct(p) {
  const option = (value, text, current) =>
    `<option value="${escapeText(value)}" ${current === value ? 'selected' : ''}>${escapeText(text)}</option>`
  edit(
    p ? 'Chỉnh sửa sản phẩm' : 'Thêm sản phẩm',
    `
    <label>Tên sản phẩm<input name="name" required maxlength="80" placeholder="Ví dụ: Figma Professional" value="${escapeText(p?.name || '')}"></label>
    <div class="field-pair">
      <label>Danh mục<select name="category">${data.categories.map((c) => option(c, c, p?.category)).join('')}</select></label>
      <label>Biểu tượng<select name="logo">${Object.entries(data.logos)
        .map(([k, v]) => option(k, v, p?.logo))
        .join('')}</select></label>
      ${
        p?.gemTiers
          ? ''
          : `<label>Giá bán (đ)<input type="number" required min="2000" max="100000000" name="price" placeholder="99000" value="${p?.price || ''}"></label>
      <label>Giá gốc (đ)<input type="number" min="2000" max="100000000" name="old" placeholder="Không bắt buộc" value="${p?.old > p?.price ? p.old : ''}"></label>`
      }
    </div>
    ${
      p?.gemTiers
        ? gemFields(p)
        : `<div class="hint term-editor" role="group" aria-labelledby="termHeading">
      <div class="row"><b id="termHeading">Thời hạn</b><strong id="termPreview" aria-live="polite"></strong></div>
      <div class="field-pair">
        <label>Tháng<input type="number" inputmode="numeric" name="months" min="0" max="${planTerm.maxMonths}" step="1" placeholder="0" value="${p?.months ?? 1}" aria-describedby="termHelp"></label>
        <label>Ngày<input type="number" inputmode="numeric" name="days" min="0" max="${planTerm.maxDays}" step="1" placeholder="0" value="${p?.days ?? 0}" aria-describedby="termHelp"></label>
      </div>
      <small id="termHelp">Gói chỉ tính theo ngày thì để trống ô tháng hoặc nhập 0.</small>
    </div>`
    }
    <label id="manualStock">${p?.gemTiers ? 'Số lượt nạp có sẵn' : 'Số lượng có sẵn'}<input type="number" required name="stock" inputmode="numeric" min="0" max="1000000" step="1" value="${p?.stock ?? 0}"></label>
    ${productExtra(p)}
    <label ${p?.gemTiers ? 'hidden' : ''}>Cách giao gói Pro<select name="delivery">
      ${option('manual', 'Nâng cấp thủ công theo email', p?.delivery || 'manual')}
      ${option('auto', 'Giao tự động từ kho', p?.delivery)}
    </select></label>
    <div id="automaticStock" class="hint" hidden>
      <label>Nhập thêm vào kho<textarea rows="4" name="units" spellcheck="false" autocapitalize="none" autocorrect="off" placeholder="Mỗi dòng một mã kích hoạt, link mời hoặc tài khoản được phép phân phối"></textarea></label>
      <small id="batchCount" aria-live="polite"></small>
      ${p && data.role === 'owner' ? '<small>Đã mua thử? Dán lại dòng cũ và bấm Lưu thay đổi để kiểm tra đơn trước khi nhập lại.</small>' : ''}
      <small>Mỗi lần nhập tối đa 50 dòng, mỗi dòng 1.500 ký tự. Khách nhận một dòng cho mỗi gói sau khi trả tiền. Nội dung được mã hóa và không hiện lại ở trang quản trị.</small>
    </div>
    <div id="manualNote" class="hint">${p?.gemTiers ? 'Khách nhập email Duolingo. Nạp đủ tổng ngọc ghi trên đơn rồi bấm Đã giao đủ.' : 'Khách nhập email nhận gói. Bạn nâng cấp tại nhà cung cấp rồi xác nhận trong Đơn hàng.'}${p?.delivery === 'auto' ? ' Hàng chưa giao vẫn được giữ riêng khi bạn chuyển cách giao.' : ''}</div>
    <div class="stock-hint" id="manualHint"><small>Đang giữ ${p?.reserved || 0} cho đơn chờ thanh toán. Nhập 0 để báo hết hàng.</small>
      <button id="soldOut" type="button">Đặt hết hàng</button></div>
    <div class="field-pair flags">
      <label class="switch"><input type="checkbox" name="active" ${p?.active !== false ? 'checked' : ''}>Hiện trên cửa hàng</label>
      <label class="switch"><input type="checkbox" name="locked" ${p?.locked ? 'checked' : ''}>Khóa mua hàng</label>
    </div>
    <details class="admin-fold"><summary>Hình ảnh & video · ${data.media?.[p?.id]?.count || 0} ảnh</summary>
    <label>Thay bộ ảnh sản phẩm<input type="file" id="productPhotos" accept="image/jpeg,image/png,image/webp" multiple></label>
    <small>Tối đa 3 ảnh, mỗi ảnh dưới 8 MB. Bỏ trống để giữ ảnh đã lưu.</small>
    <div id="photoPreviews"></div>
    ${data.media?.[p?.id]?.count ? '<label class="switch"><input type="checkbox" id="clearPhotos">Xóa bộ ảnh cũ</label>' : ''}
    <label>Liên kết video<input name="video" type="url" maxlength="1200" placeholder="https://.../video.mp4" value="${escapeText(data.media?.[p?.id]?.video || '')}"></label>
    <small>Dùng liên kết HTTPS trực tiếp đến MP4 hoặc WebM. Khi bỏ trống, trang hiển thị video hướng dẫn mua hàng. Chỉ sử dụng nội dung bạn có quyền phân phối.</small>
    </details>
    <label>Mô tả ngắn<textarea name="desc" required maxlength="1000" rows="3" placeholder="Quyền lợi và điều kiện sử dụng">${escapeText(p?.desc || '')}</textarea></label>
    ${specEditorMarkup()}
    <label>Điều kiện cấp phép và sử dụng<textarea name="license" rows="3" maxlength="800" placeholder="Nguồn cấp, đối tượng, khu vực, giới hạn thiết bị và hướng dẫn kích hoạt">${escapeText(p?.license || '')}</textarea></label>
    <label id="leadLabel">Thời gian giao dự kiến<input name="lead" maxlength="100" value="${escapeText(p?.lead || '')}" placeholder="Nhập thời gian bạn có thể thực hiện"></label>
    <div class="hint">Chỉ bán sản phẩm có quyền phân phối. Không đưa mã kích hoạt hoặc mật khẩu vào các trường công khai. <a class="legal-link" target="_blank" rel="noopener" href="/chinh-sach#ban-quyen">Xem điều khoản bản quyền</a></div>
    <small>Để trống giá gốc nếu không giảm giá. Các đơn đã tạo giữ nguyên giá khi đặt.</small>`,
    p ? 'Lưu thay đổi' : 'Thêm sản phẩm',
    async (f) => {
      const spec = readSpec()
      if (!f.desc.trim() && !form.elements.desc.required) f.desc = 'Xem thông tin chi tiết bên dưới.'
      const files = Array.from($('#productPhotos').files)
      if (files.length > 3) throw Object.assign(Error('Chọn tối đa 3 ảnh.'), { status: 400 })
      const images = files.length
        ? await Promise.all(files.map((file) => resizeUpload(file, 1080)))
        : $('#clearPhotos')?.checked
          ? []
          : undefined
      await saveStock('admin/products' + (p ? '/' + p.id : ''), {
        ...f,
        media: { images, video: f.video.trim(), spec },
        ...extraValues(f),
        ...(p?.gemTiers
          ? {
              gemTiers: gemRules.bases.map((_, i) => ({
                price: +f['gemPrice' + i],
                bonus: +f['gemBonus' + i],
              })),
            }
          : { price: +f.price, old: f.old ? +f.old : null, months: +f.months, days: +f.days }),
        stock: f.delivery === 'auto' ? 0 : +f.stock,
        units: f.delivery === 'auto' ? f.units : undefined,
        active: f.active === 'on',
        locked: f.locked === 'on',
        version: p?.version,
      })
      return p ? 'Đã cập nhật sản phẩm.' : 'Đã thêm sản phẩm.'
    },
  )
  const form = editor.querySelector('form')
  const readSpec = bindSpecEditor(form, p, data.media?.[p?.id]?.specKind)
  $('#productPhotos').onchange = async (e) => {
    const node = $('#photoPreviews')
    const files = Array.from(e.target.files)
    if (files.length > 3) {
      node.textContent = 'Chỉ chọn tối đa 3 ảnh.'
      return
    }
    const images = await Promise.all(files.map((file) => resizeUpload(file, 140)))
    node.innerHTML = images
      .map((src) => `<img class="preview-img" width="74" alt="Ảnh sản phẩm" src="${src}">`)
      .join('')
  }
  const { delivery, stock, units, months, days } = form.elements
  function updateTerm() {
    const term = { months: +months.value, days: +days.value }
    const valid = planTerm.valid(term) && !months.validity.badInput && !days.validity.badInput
    const message = term.months === 0 && term.days === 0 ? 'Tối thiểu 1 ngày' : 'Kiểm tra lại thời hạn'
    days.setCustomValidity(valid ? '' : message)
    $('#termPreview').textContent = valid ? planTerm.label(term) : message
  }
  if (!p?.gemTiers) {
    days.oninput = months.oninput = updateTerm
    updateTerm()
  }
  if (p?.delivery === 'auto') stock.value = 0
  function updateBatch() {
    const count = units.value.split(/\r?\n/).filter((v) => v.trim()).length
    $('#batchCount').textContent =
      `${p?.delivery === 'auto' ? 'Có sẵn ' + p.stock + ' · Đang giữ ' + p.reserved + ' · ' : ''}Thêm ${count} dòng`
  }
  function chooseDelivery() {
    const auto = delivery.value === 'auto'
    $('#manualStock').hidden = $('#manualHint').hidden = $('#manualNote').hidden = auto
    $('#automaticStock').hidden = !auto
    $('#leadLabel').hidden = auto
    units.disabled = !auto
    stock.disabled = auto
    updateBatch()
  }
  delivery.onchange = chooseDelivery
  units.oninput = updateBatch
  chooseDelivery()
  $('#soldOut').onclick = () => {
    const stock = editor.querySelector('[name=stock]')
    stock.value = 0
    stock.focus()
  }
}
function editGateway() {
  const s = data.settings
  const hint = s.demo
    ? 'Bản thử công khai không nhận thanh toán. Chỉ nhập khóa giả để thử giao diện.'
    : s.missing?.length
      ? 'Kiểm tra các biến sau trong Environment trên Render và triển khai lại. ' + s.missing.join(', ')
      : s.fromEnv
        ? 'Ba khóa payOS do máy chủ quản lý. Để đổi khóa trên Render, mở Environment và cập nhật cả ba biến của cùng kênh.'
        : s.writable
          ? 'Nhập khóa tại đây hoặc trong Environment trên Render. Bộ ba khóa trên Render được ưu tiên.'
          : 'Cần đặt PROMART_CONFIG_KEY trên máy chủ để lưu cấu hình.'
  const key = (
    name,
    title,
  ) => `<label>${title}<input type="password" autocomplete="new-password" spellcheck="false"
    name="${name}" minlength="8" maxlength="512" ${s.hasKeys ? '' : 'required'} placeholder="${s.hasKeys ? 'Đã lưu · Để trống để giữ nguyên' : s.demo ? 'Chỉ nhập dữ liệu giả' : 'Nhập ' + title}"></label>`
  edit(
    'Cấu hình API payOS',
    `
    <div class="hint">${escapeText(hint)}</div>
    <label>Địa chỉ website<input type="url" name="origin" value="${escapeText(s.origin || location.origin)}" required placeholder="https://shop.example.com"></label>
    ${s.fromEnv ? '' : key('PAYOS_CLIENT_ID', 'Client ID') + key('PAYOS_API_KEY', 'API Key') + key('PAYOS_CHECKSUM_KEY', 'Checksum Key')}
    <label class="switch"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''} ${s.demo || s.missing?.length ? 'disabled' : ''}>Nhận chuyển khoản và nạp ví</label>
    ${s.webhook ? `<small class="break">Webhook · ${escapeText(s.webhook)}</small>` : ''}
    <label>Mật khẩu quản trị<input name="password" type="password" required autocomplete="current-password" placeholder="Nhập lại để xác nhận"></label>
    ${!s.demo && s.hasKeys ? '<button type="submit" class="outline" value="confirm">Đăng ký webhook đã lưu với payOS</button>' : ''}
    ${s.updated ? `<small>Cập nhật lần cuối · ${dateText(s.updated)}</small>` : ''}`,
    'Lưu cấu hình',
    async (f, action) => {
      if (action === 'confirm') {
        await api('admin/payos/confirm', { password: f.password })
        return 'payOS đã xác nhận webhook.'
      }
      await api('admin/payos', { ...f, enabled: f.enabled === 'on' })
      return 'Đã lưu cấu hình payOS.'
    },
  )
  if (s.missing?.length) editor.querySelector('.primary').disabled = true
}
dashboard()

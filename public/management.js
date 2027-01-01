const localTime = (t) =>
  t ? new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
const asTime = (v) => (v ? new Date(v).getTime() : null)
const adminField = (label, name, value = '', type = 'text', options = '') =>
  `<label>${label}<input name="${name}" type="${type}" value="${escapeText(value ?? '')}" ${options}></label>`
const checkField = (label, name, value) =>
  `<label class="switch"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}>${label}</label>`
const productExtra = (p) => `
 <div class="field-pair">
 ${adminField('Giá vốn mỗi gói (đ)', 'cost', p?.cost, 'number', 'min="0" max="100000000" placeholder="Chưa nhập"')}
 <label ${p?.gemTiers ? 'hidden' : ''}>Thuộc nhóm thời hạn<select name="family"><option value="">Sản phẩm gốc</option>${data.products
   .filter((x) => !x.gemTiers && x.id !== p?.id && x.family == null)
   .map(
     (x) =>
       `<option value="${x.id}" ${p?.family === x.id ? 'selected' : ''}>${escapeText(x.name)} · ${planTerm.label(x)}</option>`,
   )
   .join('')}</select></label></div>
 <small ${p?.gemTiers ? 'hidden' : ''}>Để thêm một thời hạn, tạo sản phẩm mới và chọn sản phẩm gốc. Mỗi thời hạn có giá và kho riêng.</small>
 <details class="admin-fold" ${p?.gemTiers ? 'hidden' : ''} ${p?.sale_price ? 'open' : ''}><summary>Flash Sale theo giờ</summary>
 ${adminField('Giá ưu đãi (đ)', 'sale_price', p?.sale_price, 'number', 'min="2000"')}
 ${adminField('Bắt đầu', 'sale_start', localTime(p?.sale_start), 'datetime-local')}
 ${adminField('Kết thúc', 'sale_end', localTime(p?.sale_end), 'datetime-local')}
 <small>Theo giờ máy của bạn. Xóa giá ưu đãi để dừng chương trình.</small></details>
 <div class="hint"><b>Nguồn cấp và quyền phân phối</b>
 ${supplierField(p?.supplier)}
 ${adminField('Nguồn hoặc số hợp đồng (nội bộ)', 'source', p?.source, 'text', 'maxlength="400"')}
 <label>Trạng thái<select name="rights">${Object.entries({
   ...(p && (!p.rights || p.rights === 'legacy') ? { legacy: 'Chưa rà soát · giữ trạng thái cũ' } : {}),
   pending: 'Chờ xác minh · ngừng bán',
   approved: 'Đã kiểm tra quyền phân phối',
   blocked: 'Dừng phân phối',
 })
   .map(([key, label]) => `<option value="${key}" ${key === p?.rights ? 'selected' : ''}>${label}</option>`)
   .join('')}</select></label>
 ${adminField('Dừng bán khi hết quyền (nếu có)', 'valid_to', localTime(p?.valid_to), 'datetime-local')}
 ${data.role === 'catalog' ? '<b>Nhân viên kho tạo sản phẩm hoặc sửa nguồn, tên, thời hạn và giấy phép sẽ chuyển gói sang Chờ xác minh.</b>' : ''}
 <small>Chỉ xác nhận khi có chứng từ. Cần nhập nguồn cấp và điều kiện cấp phép. Không đưa mật khẩu vào đây.</small></div>`
function extraValues(f) {
  return {
    ...(f.supplier !== undefined ? { supplier: f.supplier || null } : {}),
    family: f.family === '' ? null : +f.family,
    cost: f.cost === '' ? null : +f.cost,
    sale_price: f.sale_price ? +f.sale_price : null,
    sale_start: asTime(f.sale_start),
    sale_end: asTime(f.sale_end),
    valid_to: asTime(f.valid_to),
  }
}
function adminModal(title, html) {
  editor.innerHTML = `<div class="row"><h2 id="editorTitle">${title}</h2><button class="close" aria-label="Đóng">${icon('x')}</button></div><section class="admin-tools">${html}</section>`
  editor.querySelector('.close').onclick = () => editor.close()
  if (!editor.open) editor.showModal()
  editor.scrollTop = 0
  paint()
}
function reports() {
  adminModal(
    'Doanh thu & lợi nhuận',
    `<button class="outline" id="reportProducts">${icon('chart-no-axes-combined')} Thống kê sản phẩm theo ngày</button><label>Nhóm theo <select id="period"><option value="10">Ngày</option><option value="7">Tháng</option><option value="4">Năm</option></select></label><div id="graph"></div>
 <small>Chỉ tính đơn đã thanh toán theo giờ Việt Nam. Lãi gộp là tiền thu sau giảm giá trừ giá vốn lúc đặt. Đơn thiếu giá vốn nằm ngoài phần tính lãi. Chưa trừ thuế, phí và chi phí vận hành.</small>`,
  )
  function draw() {
    const length = +$('#period').value
    const rows = Map.groupBy(
      data.orders.filter((o) => o.status === 'paid'),
      (o) => new Date((o.paidAt || o.created) + 7 * 3600000).toISOString().slice(0, length),
    )
    const groups = Array.from(rows, ([date, orders]) => ({
      date,
      amount: orders.reduce((n, o) => n + o.total, 0),
      profit: orders.reduce((n, o) => (o.cost == null ? n : n + o.total - o.cost), 0),
      missing: orders.filter((o) => o.cost == null).length,
      count: orders.length,
    })).sort((a, b) => b.date.localeCompare(a.date))
    const max = Math.max(1, ...groups.map((g) => g.amount))
    $('#graph').innerHTML =
      groups
        .map(
          (g) =>
            `<div class="plan-row"><div class="row"><b>${g.date}</b><b>${money(g.amount)}</b></div><div class="bar-track"><div style="width:${(100 * g.amount) / max}%"></div></div><small>${g.count} đơn · Lãi gộp ${g.count === g.missing ? 'chưa rõ' : money(g.profit)}${g.missing ? ' · Thiếu giá vốn ' + g.missing + ' đơn' : ''}</small></div>`,
        )
        .join('') || '<p>Chưa có đơn đã thanh toán.</p>'
  }
  $('#reportProducts').onclick = () => productReport()
  $('#period').onchange = draw
  draw()
}
function vouchers() {
  adminModal(
    'Mã giảm giá',
    `<button class="primary" id="createCode">Tạo voucher</button>${data.vouchers.map((v, i) => `<button class="outline line-button" data-edit-code="${i}"><span>${escapeText(v.id)} · ${v.kind === 'percent' ? v.amount.toLocaleString('vi-VN') + '%' : money(v.amount)}<small>${v.welcome ? 'Khách mới · ' : ''}${v.used}/${v.capacity} lượt · ${v.enabled ? 'Đến ' + dateText(v.ends) : 'Đã tắt'}</small></span>${icon('pencil')}</button>`).join('')}`,
  )
  $('#createCode').onclick = () => editVoucher()
  for (const b of editor.querySelectorAll('[data-edit-code]'))
    b.onclick = () => editVoucher(data.vouchers[+b.dataset.editCode])
}
function editVoucher(v) {
  edit(
    v ? 'Sửa voucher' : 'Tạo voucher',
    `
 ${adminField('Mã giảm giá', 'id', v?.id, 'text', 'required maxlength="24" ' + (v ? 'readonly' : ''))}
 <label>Kiểu giảm<select name="kind"><option value="percent">Phần trăm</option><option value="fixed" ${v?.kind === 'fixed' ? 'selected' : ''}>Số tiền (đ)</option></select></label>
 <label><span id="valueTitle">Mức giảm (%)</span><input type="text" name="amount" required inputmode="decimal" maxlength="20" autocomplete="off" value="${v?.amount?.toLocaleString('vi-VN') || ''}" aria-describedby="voucherHelp"></label>
 <small id="voucherHelp"></small>
 <div class="voucher-presets">${[5, 10, 20, 30, 50, 100].map((rate) => `<button type="button" class="outline" data-rate="${rate}">${rate}%</button>`).join('')}</div>
 <div class="hint voucher-example"><label>Thử với giá trị đơn (đ)<input id="sampleSubtotal" type="number" min="1" step="1" inputmode="numeric" value="${Math.max(3000, v?.minimum || 0)}"></label><span id="voucherPreview" role="status"></span></div>
 ${adminField('Đơn tối thiểu (đ)', 'minimum', v?.minimum ?? 0, 'number', 'required min="0"')}
 ${adminField('Tổng lượt dùng', 'capacity', v?.capacity ?? 1, 'number', 'required min="1"')}
 ${adminField('Bắt đầu', 'starts', localTime(v?.starts || Date.now()), 'datetime-local', 'required')}
 ${adminField('Kết thúc', 'ends', localTime(v?.ends || Date.now() + 7 * 86400000), 'datetime-local', 'required')}
 ${v ? (v.welcome ? '<b>Quà mở tài khoản</b>' : '') : checkField('Tự tặng cho khách mới đăng ký', 'welcome', false)}
 <small>Quà chào mừng áp dụng một lần mỗi tài khoản đăng ký trong thời gian chạy, kể cả qua Google. Không đổi được nhóm nhận sau khi tạo.</small>
 ${checkField('Cho phép áp dụng', 'enabled', v ? v.enabled : true)}
 <small>Đơn chờ thanh toán giữ một lượt. Mỗi đơn dùng một mã, áp dụng sau Flash Sale. Chia sẻ mã qua banner hoặc trực tiếp với khách.</small>`,
    'Lưu voucher',
    async (f) => {
      await api('admin/vouchers', {
        ...f,
        minimum: +f.minimum,
        capacity: +f.capacity,
        starts: asTime(f.starts),
        ends: asTime(f.ends),
        welcome: v ? !!v.welcome : !!f.welcome,
        enabled: f.enabled === 'on',
      })
      return 'Đã lưu voucher.'
    },
  )
  const form = editor.querySelector('form')
  const { kind, amount, minimum } = form.elements
  const preview = $('#voucherPreview'),
    sample = $('#sampleSubtotal')
  function refresh() {
    amount.setCustomValidity('')
    preview.textContent = ''
    for (const b of form.querySelectorAll('[data-rate]')) b.setAttribute('aria-pressed', 'false')
    if (!amount.value.trim()) return
    let value
    try {
      value = voucherRules.parse(kind.value, amount.value)
    } catch (e) {
      amount.setCustomValidity(e.message)
      preview.textContent = e.message
      return
    }
    if (kind.value === 'percent')
      form.querySelector('[data-rate="' + value + '"]')?.setAttribute('aria-pressed', 'true')
    if (!sample.value) return
    if (+sample.value < +minimum.value) {
      preview.textContent = 'Chưa đạt mức tối thiểu ' + money(+minimum.value) + '.'
      return
    }
    try {
      const result = voucherRules.calculate(kind.value, value, +sample.value)
      preview.textContent =
        'Giảm ' +
        money(result.discount) +
        ' · Khách trả ' +
        money(result.amount) +
        (result.amount === 0 ? ' (miễn phí)' : '') +
        (kind.value === 'percent' && value === 100
          ? ' · Áp dụng cho toàn bộ giỏ hàng, kể cả nhiều sản phẩm.'
          : '')
    } catch (e) {
      preview.textContent = e.message
    }
  }
  function selectType() {
    const pct = kind.value === 'percent'
    $('#valueTitle').textContent = pct ? 'Mức giảm (%)' : 'Số tiền giảm (đ)'
    $('#voucherHelp').textContent = pct
      ? 'Nhập 20, 20% hoặc 12,5%. Giảm 100% cho phép nhận gói miễn phí.'
      : 'Nhập số đồng, ví dụ 10000 hoặc 10.000đ.'
    amount.placeholder = pct ? 'Ví dụ 20%' : 'Ví dụ 10000'
    amount.inputMode = pct ? 'decimal' : 'numeric'
    form.querySelector('.voucher-presets').hidden = !pct
    refresh()
  }
  for (const b of form.querySelectorAll('[data-rate]'))
    b.onclick = () => {
      amount.value = b.dataset.rate + '%'
      refresh()
    }
  kind.onchange = () => {
    amount.value = ''
    selectType()
    amount.focus()
  }
  amount.oninput = minimum.oninput = sample.oninput = refresh
  selectType()
}
function designEditor() {
  const d = data.design
  const picture = (label, name, src) =>
    `<label>${label}<input type="file" name="${name}" accept="image/jpeg,image/png,image/webp"></label>${src ? `<img class="preview-img" alt="" src="${src}">${checkField('Xóa ảnh hiện tại', 'erase' + name, false)}` : ''}`
  edit(
    'Giao diện & liên hệ',
    `
 ${adminField('Tên cửa hàng', 'title', d.title, 'text', 'required maxlength="30"')}
 ${picture('Logo', 'logo', d.logo)}
 ${adminField('Màu chủ đạo', 'color', d.color, 'color')}
 ${adminField('Số Zalo (chỉ nhập số)', 'zalo', d.zalo, 'tel')}
 ${adminField('Tên hoặc ID Messenger sau m.me/', 'messenger', d.messenger)}
 ${adminField('Cảnh báo khi tồn kho còn tối đa', 'warning', d.warning, 'number', 'min="0" required')}
 <b>Banner tự động</b><small>Tối đa 5 banner. Xóa tiêu đề để bỏ banner. Để trống tất cả để dùng bộ ảnh mặc định. Ảnh nên có tỉ lệ 3:2, dưới 8 MB.</small>
 ${Array.from({ length: 5 }, (_, i) => {
   const b = d.banners[i]
   return `<details class="admin-fold"><summary>Banner ${i + 1} · ${escapeText(b?.title || 'Thêm ảnh')}</summary>
 ${adminField('Tiêu đề', 'title' + i, b?.title, 'text', 'maxlength="54"')}
 ${adminField('Nội dung', 'text' + i, b?.text, 'text', 'maxlength="100"')}
 ${picture('Ảnh minh họa', 'photo' + i, b?.photo)}
 <label>Khi nhấn nút<select name="target${i}">${[['catalog', 'Danh mục'], ['guide', 'Hướng dẫn'], ...data.products.map((p) => [String(p.id), p.name + ' ' + planTerm.label(p)])].map(([id, title]) => `<option value="${id}" ${b?.target === id ? 'selected' : ''}>${escapeText(title)}</option>`).join('')}</select></label></details>`
 }).join('')}`,
    'Lưu giao diện',
    async (f) => {
      const file = async (key, old, size) =>
        f[key]?.size ? resizeUpload(f[key], size) : f['erase' + key] ? '' : old || ''
      const banners = []
      for (let i = 0; i < 5; i++)
        if (f['title' + i].trim())
          banners.push({
            title: f['title' + i],
            text: f['text' + i],
            target: f['target' + i],
            photo: await file('photo' + i, d.banners[i]?.photo, 900),
          })
      await api('admin/design', {
        title: f.title,
        color: f.color,
        zalo: f.zalo,
        messenger: f.messenger,
        warning: +f.warning,
        banners,
        logo: await file('logo', d.logo, 180),
      })
      return 'Đã lưu. Tải lại cửa hàng để xem thay đổi.'
    },
  )
}
function customerDetail(email) {
  const u = data.customers.find((c) => c.email === email)
  const txs = data.transactions.filter((t) => t.email === email)
  const orders = data.orders.filter((o) => o.email === email)
  adminModal(
    'Chi tiết khách hàng',
    `<b>${escapeText(u.name || u.email)}</b><small>${escapeText(u.email)} · ${u.verified ? 'Đã xác minh' : 'Chưa xác minh'}</small>
 <p>Số dư ${money(u.balance)} · ${orders.length} đơn</p>
 <button class="outline" id="blockUser">${u.blocked ? 'Mở khóa' : 'Khóa tài khoản'}</button>
 ${txs
   .map(
     (t) =>
       `<div class="plan-row"><b>#${t.code} · ${money(t.amount)}</b><small>${dateText(t.created)} · ${escapeText(states[t.status])}</small><p>${escapeText(
         orders
           .find((o) => o.id === t.orderId)
           ?.items.map((p) => p.name + ' × ' + p.q)
           .join(', ') || 'Nạp tiền',
       )}</p></div>`,
   )
   .join('')}`,
  )
  $('#blockUser').onclick = async () => {
    if (!confirm((u.blocked ? 'Mở khóa ' : 'Khóa và đăng xuất ') + email + '?')) return
    await api('admin/block', { email, blocked: !u.blocked })
    editor.close()
    await dashboard()
  }
}
function claims() {
  const status = { open: 'Chờ xử lý', working: 'Đang xử lý', closed: 'Đã đóng' }
  adminModal(
    'Quản lý bảo hành',
    data.cases
      .sort((a, b) => b.updated - a.updated)
      .map(
        (c, i) =>
          `<button class="line-button outline" data-claim="${i}"><span>#${data.orders.find((o) => o.id === (c.order_id || c.id))?.code} · ${status[c.state]} · ${escapeText(c.product_name || 'Cả đơn')}<small>${escapeText(c.email)} · ${dateText(c.updated)}</small>${escapeText(c.issue)}</span>${icon('reply')}</button>`,
      )
      .join('') || '<p>Chưa có yêu cầu.</p>',
  )
  for (const b of editor.querySelectorAll('[data-claim]'))
    b.onclick = () => {
      const c = data.cases[+b.dataset.claim]
      if (c.state === 'closed')
        return adminModal(
          'Yêu cầu đã đóng',
          `<b>${escapeText(c.product_name || 'Cả đơn')}</b><p>${escapeText(c.issue)}</p><p>${escapeText(c.reply)}</p>`,
        )
      edit(
        'Phản hồi bảo hành',
        `<p>${escapeText(c.issue)}</p><small>${escapeText(c.reply)}</small><label>Trạng thái<select name="state"><option value="working">Đang xử lý</option><option value="closed">Đã đóng</option></select></label><label>Phản hồi<textarea name="reply" maxlength="1200" required></textarea></label>`,
        'Gửi phản hồi',
        async (f) => {
          await api('admin/warranty', { id: c.id, ...f })
          return 'Đã phản hồi trong đơn.'
        },
      )
    }
}
const passwordField = () =>
  adminField(
    'Mật khẩu quản trị của bạn',
    'current',
    '',
    'password',
    'required autocomplete="current-password"',
  )
function staff() {
  adminModal(
    'Phân quyền nhân viên',
    `<button id="newStaff" class="primary">Thêm nhân viên</button><small>Nhân viên kho quản lý sản phẩm và giá. Hỗ trợ xem đơn, xác nhận nâng cấp, xử lý tin nhắn và bảo hành. Chỉ chủ cửa hàng quản lý thanh toán, khách hàng và cấu hình.</small>${data.staff.map((s, i) => `<button data-staff="${i}" class="line-button outline"><span>${escapeText(s.email)}<small>${s.role === 'support' ? 'Hỗ trợ' : s.role === 'catalog' ? 'Kho' : 'Đã khóa'} · 2FA ${s.mfa ? 'bật' : 'tắt'}</small></span>${icon('pencil')}</button>`).join('')}`,
  )
  function form(s) {
    edit(
      'Phân quyền',
      `${adminField('Email nhân viên', 'email', s?.email, 'email', 'required ' + (s ? 'readonly' : ''))}
  ${s ? '' : adminField('Mật khẩu nhân viên', 'password', '', 'password', 'required minlength="16" maxlength="128" autocomplete="new-password"')}
  <label>Vai trò<select name="role">${[
    ['support', 'Hỗ trợ'],
    ['catalog', 'Quản lý kho'],
    ['disabled', 'Khóa'],
  ]
    .map(([key, title]) => `<option value="${key}" ${s?.role === key ? 'selected' : ''}>${title}</option>`)
    .join('')}</select></label>
  ${passwordField()}`,
      'Lưu quyền',
      async (f) => {
        await api('admin/staff', f)
        return 'Đã cập nhật quyền.'
      },
    )
  }
  $('#newStaff').onclick = () => form()
  for (const b of editor.querySelectorAll('[data-staff]'))
    b.onclick = () => form(data.staff[+b.dataset.staff])
}
function factorSetup() {
  adminModal(
    'Xác thực hai lớp',
    `<form id="setup"><p>${data.mfa ? 'Đang bật. Cần mật khẩu và mã mới để tắt.' : 'Dùng Google Authenticator hoặc ứng dụng TOTP. Quét mã và giữ bản sao khóa ở nơi an toàn trước khi bật.'}</p>
 ${passwordField()}<div id="pair"></div>
 <label id="tokenLabel" ${data.mfa ? '' : 'hidden'}>Mã xác thực<input name="token" pattern="[0-9]{6}" maxlength="6" inputmode="numeric"></label>
 <button class="primary">${data.mfa ? 'Tắt xác thực hai lớp' : 'Tạo mã QR'}</button></form>`,
  )
  let action = data.mfa ? 'disable' : 'prepare'
  $('#setup').onsubmit = async (e) => {
    e.preventDefault()
    const f = e.target
    const result = await api('admin/factor', {
      password: f.elements.current.value,
      token: f.elements.token.value,
      action,
    })
    if (action === 'prepare') {
      action = 'enable'
      $('#pair').innerHTML =
        `<img alt="QR xác thực hai lớp" width="220" src="${result.qr}"><small>${escapeText(result.secret)}</small>`
      $('#tokenLabel').hidden = false
      f.elements.token.required = true
      f.querySelector('button').textContent = 'Xác nhận và bật'
    } else {
      editor.close()
      auth()
      notify('Đã cập nhật. Đăng nhập lại bằng mã mới nếu đã bật 2FA.')
    }
  }
}
function management() {
  const owner = data.role === 'owner'
  const tools = {
    reports: ['Báo cáo', 'chart-column', reports],
    suppliers: ['Nhà cung cấp', 'truck', supplierList],
    excel: ['Nhập Excel', 'sheet', importSheet],
    campaigns: ['Thưởng nạp ví', 'gift', campaignList],
    site: ['Bố cục, SEO & bảo trì', 'panels-top-left', siteEditor],
    health: ['Hệ thống', 'activity', systemHealth],
    vouchers: ['Voucher', 'ticket-percent', vouchers],
    design: ['Giao diện', 'palette', designEditor],
    claims: ['Bảo hành · ' + data.cases.filter((c) => c.state !== 'closed').length, 'shield-check', claims],
    staff: ['Nhân viên', 'users', staff],
    audit: [
      'Nhật ký',
      'history',
      () =>
        adminModal(
          'Nhật ký quản trị',
          data.log
            .map(
              (r) =>
                `<div class="plan-row"><b>${escapeText(r.action)}</b><small>${dateText(r.created)} · ${escapeText(r.actor)}</small></div>`,
            )
            .join('') || '<p>Chưa có hoạt động.</p>',
        ),
    ],
    factor: ['2FA · ' + (data.mfa ? 'Bật' : 'Tắt'), 'key-round', factorSetup],
    systems: ['Kết nối', 'cloud', () => connectionPanel()],
  }
  const allowed = owner ? Object.keys(tabs) : data.role === 'catalog' ? ['products'] : ['orders', 'support']
  if (!allowed.includes(tab)) {
    tab = allowed[0]
    selection = ''
    search = ''
  }
  for (const b of root.querySelectorAll('[data-tab],[data-target]'))
    b.hidden = !allowed.includes(b.dataset.tab || b.dataset.target)
  for (const b of root.querySelectorAll('.gateway,#profile,#incomplete')) b.hidden = !owner
  const availableTools = Object.entries(tools).filter(
    ([k]) => owner || k === 'factor' || (k === 'claims' && data.role === 'support'),
  )
  const warning = data.log.find(
    (r) => r.action.startsWith('Đăng nhập từ thiết bị khác') && r.created > Date.now() - 86400000,
  )
  const low = data.products.filter((p) => p.active && p.stock <= data.design.warning)
  const unverified = data.products.filter(
    (p) => p.active && (!p.rights || p.rights === 'legacy' || p.blocked),
  )
  $('.panel').insertAdjacentHTML(
    'beforebegin',
    `<div class="management">${availableTools.map(([id, [label, symbol]]) => `<button class="outline" data-tool="${id}">${icon(symbol)}${label}</button>`).join('')}</div>
 ${warning ? `<button class="warning" data-tool="audit">${icon('shield-alert')}Có đăng nhập từ thiết bị khác trong 24 giờ qua. Xem nhật ký</button>` : ''}
 ${low.length ? `<button class="warning" id="lowStock">${icon('package-x')}${low.length} sản phẩm còn tối đa ${data.design.warning} gói</button>` : ''}
 ${unverified.length ? `<button class="warning" id="checkRights">${icon('shield-alert')}${unverified.length} sản phẩm cần rà soát quyền phân phối</button>` : ''}`,
  )
  for (const b of root.querySelectorAll('[data-tool]')) b.onclick = tools[b.dataset.tool][2]
  if ($('#lowStock')) $('#lowStock').onclick = () => selectTab('products', 'Cảnh báo kho')
  if ($('#checkRights')) $('#checkRights').onclick = () => selectTab('products', 'Rà soát quyền')
}

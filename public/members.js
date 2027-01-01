const day = 86400000
function memberships(purchases) {
  const rows = []
  for (const o of purchases.filter((o) => o.status === 'paid')) {
    for (const item of o.items) {
      if (item.gemOrder) continue
      const start = item.delivery === 'auto' ? o.paidAt : item.deliveredAt || o.completed
      const end = start ? planTerm.endAt(start, item) : null
      const days = end ? Math.ceil((end - timetable()) / day) : null
      rows.push({ o, item, start, end, days, soon: end && days > 0 && days <= 3 })
    }
  }
  return rows.sort((a, b) => Number(!!b.soon) - Number(!!a.soon) || (b.start || 0) - (a.start || 0))
}
function membershipSummary(spending) {
  const points = Math.floor(spending / 10000)
  const tier = points >= 300 ? 'Kim cương' : points >= 100 ? 'Vàng' : points >= 30 ? 'Bạc' : 'Thành viên'
  const soon = memberships(personalData.purchases).filter((p) => p.soon)
  const unread = inboxItems(personalData).filter((n) => n.at > personalData.member.seen).length
  return `<div class="club"><div>${icon('award')}<div><b>${tier} · ${points.toLocaleString('vi-VN')} điểm</b><small>10.000đ đã mua = 1 điểm xếp hạng</small></div></div><a href="#thong-bao">${icon('bell')}${unread ? unread + ' mới' : 'Thông báo'}</a></div>
 ${soon.length ? `<a class="expiring" href="#goi-pro">${icon('clock')}Có ${soon.length} gói sắp hết hạn trong 3 ngày tới. Xem ngay</a>` : ''}`
}
function myPlans({ purchases }) {
  const rows = memberships(purchases)
  const group = (row) => (!row.end ? 'waiting' : row.days <= 0 ? 'expired' : row.soon ? 'soon' : 'active')
  const groups = {
    '': 'Tất cả',
    active: 'Đang dùng',
    soon: 'Sắp hết hạn',
    waiting: 'Chờ giao',
    expired: 'Hết hạn',
  }
  return (
    pageHeading(
      'Gói của tôi',
      'Thời hạn ước tính từ lúc giao hàng. Ngày kích hoạt thực tế do nhà cung cấp xác nhận.',
    ) +
    `<div class="account-box"><div class="plan-filters">${Object.entries(groups)
      .map(([key, title]) => {
        const count = rows.filter((r) => !key || group(r) === key).length
        return count
          ? `<button class="outline" aria-pressed="${!key}" data-plan-filter="${key}">${title} · ${count}</button>`
          : ''
      })
      .join('')}</div>${
      rows
        .map(({ o, item, start, end, days, soon }) => {
          const availableNow = shop.products.find(
            (p) =>
              p.id === item.id &&
              planTerm.same(p, item) &&
              p.name === item.name &&
              p.delivery === item.delivery,
          )
          return `<div class="plan-row" data-plan-status="${group({ end, days, soon })}"><div class="row"><b>${escapeText(item.name)} × ${item.q}</b>${badge(soon ? 'pending' : days > 0 ? 'paid' : '', end ? (days > 0 ? 'Còn ' + days + ' ngày' : 'Đã hết hạn') : o.state === 'Hoàn tất' ? 'Chưa rõ ngày giao' : 'Chờ nâng cấp')}</div>
 <small>Đơn #${o.code} · ${planTerm.label(item)}${end ? ' · Từ ' + dateText(start) + ' đến ' + dateText(end) : ''}</small>
 ${end ? `<progress class="plan-meter" aria-label="Thời hạn còn lại" value="${Math.max(0, Math.min(end - start, end - timetable()))}" max="${end - start}"></progress>` : ''}
 <div class="order-actions"><button data-do="receive" data-id="${escapeText(o.id)}">${icon('package')}Nhận gói</button>
 <button data-do="warranty" data-id="${o.id}:${item.id}">${icon('shield-check')}Bảo hành</button>
 ${end && available(availableNow) >= item.q ? `<button data-do="renew" data-id="${o.id}:${item.id}">${icon('refresh-cw')}Gia hạn</button>` : '<a href="/#catalog">Xem gói khác</a>'}</div></div>`
        })
        .join('') || placeholder('calendar', 'Chưa có gói', 'Các gói đã thanh toán sẽ xuất hiện tại đây.')
    }</div>
 <small>Gia hạn mở đơn mới cùng thời hạn để bạn kiểm tra giá và xác nhận. Gói mã tự động được cấp mã mới. Không tự động trừ tiền hay cộng dồn hạn.</small>`
  )
}
function renewPlan(value) {
  const [id, pid] = value.split(':')
  const item = personalData.purchases.find((o) => o.id === id)?.items.find((p) => p.id === +pid)
  if (!item) return
  const product = shop.products.find((p) => p.id === item.id)
  if (!product || !planTerm.same(product, item))
    return notify('Thời hạn đã thay đổi. Hãy chọn lại gói phù hợp.')
  checkoutVoucher = ''
  deliveryEmails = { [pid]: item.recipients || [] }
  checkout({ [pid]: item.q }, false, true)
}
function inboxItems({ purchases, member, purse }) {
  const items = member.alerts.map((a) => ({
    title: a.message.includes('đã có hàng trở lại') ? 'Báo có hàng' : 'Tài khoản',
    body: a.message,
    at: a.created,
    tab: a.message.includes('đã có hàng trở lại') ? 'thong-bao' : 'bao-mat',
  }))
  for (const o of purchases) {
    if (o.status === 'paid')
      items.push({
        title: 'Đã thanh toán đơn #' + o.code,
        body: o.items.map((p) => p.name + ' · ' + planTerm.label(p)).join(', ') + ' · ' + money(o.total),
        at: o.paidAt || o.created,
        tab: 'don-hang',
      })
    for (const item of o.items.filter((p) => p.deliveredAt && p.deliveredAt !== o.completed))
      items.push({
        title: 'Đã giao ' + item.name + ' · #' + o.code,
        body: 'Xem chi tiết các sản phẩm trong đơn hàng.',
        at: item.deliveredAt,
        tab: 'don-hang',
      })
    if (o.completed && o.completed !== o.paidAt)
      items.push({
        title: 'Đã giao đơn #' + o.code,
        body: o.items.some((p) => p.gemOrder)
          ? 'Kiểm tra số ngọc trong tài khoản Duolingo.'
          : 'Kiểm tra trạng thái nhận gói.',
        at: o.completed,
        tab: o.items.some((p) => p.gemOrder) ? 'don-hang' : 'goi-pro',
      })
    for (const msg of o.messages.filter((m) => m.author === 'shop'))
      items.push({
        title: 'Phản hồi đơn #' + o.code,
        body: messagePreview(msg),
        at: msg.created,
        tab: 'ho-tro',
      })
  }
  for (const p of purse.history.filter((p) => p.status === 'paid' && !p.orderId))
    items.push({
      title: 'Nạp tiền thành công',
      body:
        '+' +
        money(p.amount + (p.bonus || 0)) +
        (p.bonus ? ' (gồm thưởng ' + money(p.bonus) + ')' : '') +
        ' · #' +
        p.code,
      at: p.paidAt || p.created,
      tab: 'giao-dich',
    })
  for (const p of memberships(purchases).filter((p) => p.soon))
    items.push({
      title: 'Sắp hết hạn · ' + p.item.name,
      body: 'Còn ' + p.days + ' ngày. Hạn dự kiến ' + dateText(p.end),
      at: Math.max(p.start, p.end - day * 3),
      tab: 'goi-pro',
    })
  return items.sort((a, b) => b.at - a.at)
}
function inbox(data) {
  const items = inboxItems(data)
  return (
    pageHeading('Thông báo', 'Cập nhật thanh toán, giao hàng, thời hạn và bảo mật.') +
    notificationSettings(data) +
    `<div class="account-box"><button class="outline" data-do="markSeen">Đánh dấu đã đọc</button>
 ${items.map((n) => `<a class="news" href="#${n.tab}"><b>${escapeText(n.title)} ${n.at > data.member.seen ? badge('paid', 'Mới') : ''}</b><small>${dateText(n.at)}</small><p>${escapeText(n.body)}</p></a>`).join('') || '<p>Chưa có thông báo.</p>'}</div>`
  )
}
async function readAlerts() {
  const { seen } = await api('member/seen', {})
  personalData.member.seen = seen
  renderPersonal()
}
function benefitView(data) {
  const spending = data.purchases.filter((o) => o.status === 'paid').reduce((sum, o) => sum + o.total, 0)
  return (
    pageHeading('Thành viên VIP', 'Tích điểm theo tổng giá trị đơn đã thanh toán sau giảm giá.') +
    membershipSummary(spending) +
    `<div class="account-box"><h2>Các hạng thành viên</h2>${[
      ['Thành viên', 0],
      ['Bạc', 30],
      ['Vàng', 100],
      ['Kim cương', 300],
    ]
      .map(
        ([title, value]) =>
          `<div class="row plan-row"><b>${title}</b><span>${value} điểm · ${money(value * 10000)}</span></div>`,
      )
      .join('')}<p>Điểm dùng để xếp hạng, không quy đổi thành tiền. Nạp ví không cộng điểm.</p></div>`
  )
}
const caseTitle = (c) => ({ open: 'Đã tiếp nhận', working: 'Đang xử lý', closed: 'Đã đóng' })[c.state]
function warranties({ member, purchases }) {
  const cases = member.cases.slice().sort((a, b) => b.updated - a.updated)
  const products = new Map(cases.map((c) => [c.product ?? 'all', c.product_name || 'Cả đơn']))
  return (
    pageHeading('Lịch sử bảo hành', 'Theo dõi từng yêu cầu và phản hồi theo sản phẩm.') +
    `<div class="account-box">
 ${cases.length ? `<label>Lọc sản phẩm<select id="caseProduct"><option value="">Tất cả sản phẩm</option>${[...products].map(([id, name]) => `<option value="${id}">${escapeText(name)}</option>`).join('')}</select></label>` : ''}
 ${
   cases
     .map((c) => {
       const order = purchases.find((o) => o.id === (c.order_id || c.id))
       const messages = order?.messages.filter((m) => m.ticket === c.id && m.author === 'shop') || []
       return `<div class="plan-row" data-ticket="${c.product ?? 'all'}"><div class="row"><b>${escapeText(c.product_name || 'Cả đơn')} · #${order?.code || ''}</b>${badge(c.state === 'closed' ? 'paid' : 'pending', caseTitle(c))}</div>
   <small>${dateText(c.created)} · Yêu cầu</small><p>${escapeText(c.issue)}</p>
   ${messages.map((m) => `<small>${dateText(m.created)} · ${caseTitle({ state: m.stage })}</small><p>${escapeText(m.text)}</p>`).join('') || (c.reply ? `<p>${escapeText(c.reply)}</p>` : '')}
   <div class="order-actions"><button data-thread="${escapeText(c.order_id || c.id)}">Trao đổi</button>${c.state === 'closed' ? `<button data-do="warranty" data-id="${c.order_id || c.id}:${c.product ?? ''}">Gửi yêu cầu mới</button>` : ''}</div></div>`
     })
     .join('') || '<p>Chưa có yêu cầu.</p>'
 }
 <a class="primary" href="#goi-pro">Chọn gói cần bảo hành</a></div>`
  )
}
async function warrantyForm(value) {
  const [id, pid] = value.split(':')
  const [member, orders] = await Promise.all([api('member'), api('orders')])
  const order = orders.find((o) => o.id === id)
  if (!order) return notify('Không tìm thấy đơn hàng.')
  const open = member.cases.filter((c) => (c.order_id || c.id) === id && c.state !== 'closed')
  const items = order.items.filter((p) => !open.some((c) => c.product == null || c.product === p.id))
  const selected = pid !== undefined && pid !== ''
  const active = selected && open.find((c) => c.product == null || c.product === +pid)
  show(
    'Yêu cầu bảo hành',
    `
 ${open.map((c) => `<b>${escapeText(c.product_name || 'Cả đơn')} · ${caseTitle(c)}</b><p>${escapeText(c.issue)}</p><p>${escapeText(c.reply)}</p>`).join('')}
 ${
   items.length && !active
     ? `<form id="claim"><label>Gói cần bảo hành<select name="product">${items.map((p) => `<option value="${p.id}" ${selected && p.id === +pid ? 'selected' : ''}>${escapeText(p.name)} · ${planTerm.label(p)}</option>`).join('')}</select></label>
 <label>Mô tả vấn đề<textarea name="issue" maxlength="1200" rows="5" required></textarea></label><small>Không gửi mật khẩu, OTP hay mã kích hoạt.</small><button class="primary">Gửi yêu cầu</button></form>`
     : ''
 }
 <a class="outline" href="/tai-khoan#bao-hanh" id="caseChat">Xem lịch sử bảo hành</a>`,
  )
  $('#caseChat').onclick = () => modal.close()
  if ($('#claim'))
    $('#claim').onsubmit = async (e) => {
      e.preventDefault()
      const form = e.target
      const b = form.querySelector('button')
      b.disabled = true
      try {
        await api('warranty', { id, product: +form.elements.product.value, issue: form.elements.issue.value })
        show('Đã gửi yêu cầu', '<p>Bạn có thể theo dõi phản hồi trong mục Bảo hành và Hỗ trợ.</p>')
      } finally {
        b.disabled = false
      }
    }
}
async function reviewOrder(id) {
  const [list, member] = await Promise.all([api('orders'), api('member')])
  const order = list.find((o) => o.id === id)
  if (!order) return
  show(
    'Đánh giá sản phẩm',
    `<form id="rating"><label>Gói đã mua<select name="product">${order.items.map((p) => `<option value="${p.id}">${escapeText(p.name)} · ${planTerm.label(p)}</option>`).join('')}</select></label>
 <div class="stars">${[1, 2, 3, 4, 5].map((i) => `<button type="button" aria-label="${i} sao" data-star="${i}">★</button>`).join('')}</div>
 <label>Nhận xét công khai<textarea rows="4" maxlength="400" name="note"></textarea></label><small>Mỗi tài khoản có một đánh giá cho mỗi gói. Không chia sẻ thông tin cá nhân.</small><button class="primary">Lưu đánh giá</button></form>`,
  )
  const form = $('#rating')
  let stars
  const set = (value) => {
    stars = value
    for (const b of form.querySelectorAll('[data-star]'))
      b.setAttribute('aria-pressed', +b.dataset.star <= value)
  }
  form.onchange = (e) => {
    if (e.target === form.elements.product) select()
  }
  function select() {
    const old = member.reviews.find((r) => r.product === +form.elements.product.value)
    set(old?.stars || 0)
    form.elements.note.value = old?.note || ''
  }
  select()
  $('.stars').onclick = (e) => {
    if (e.target.dataset.star) set(+e.target.dataset.star)
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (!stars) return notify('Hãy chọn số sao.')
    await api('reviews', { product: +form.elements.product.value, stars, note: form.elements.note.value })
    await loadShop()
    show('Đã lưu đánh giá', '<p>Cảm ơn bạn đã chia sẻ trải nghiệm.</p>')
  }
}
function loginDevices({ member }) {
  return `<div class="account-box devices"><h2>Đăng nhập & xác minh</h2>
 ${member.verified ? badge('paid', 'Email đã xác minh') : shop.connections.mail ? '<button class="outline" data-do="verify">Xác minh email bằng OTP</button>' : '<small>Cửa hàng chưa cấu hình OTP qua email.</small>'}
 ${member.google ? badge('paid', 'Đã liên kết Google') : shop.connections.google ? '<button class="outline" data-do="google">Liên kết Google</button>' : ''}
 <h2>Thiết bị đang đăng nhập</h2>
 ${member.sessions.map((s) => `<div class="row"><div><b>${escapeText(s.device || 'Trình duyệt')}</b><small>Hết phiên ${dateText(s.expires)}</small></div>${s.current ? badge('paid', 'Hiện tại') : `<button class="outline" data-do="revoke" data-id="${s.id}">Đăng xuất</button>`}</div>`).join('')}
 ${member.sessions.length > 1 ? '<button class="outline" data-do="revoke" data-id="others">Đăng xuất các thiết bị khác</button>' : ''}</div>`
}
async function revokeDevice(id) {
  await api('member/revoke', { id })
  await refreshPersonal()
  notify('Đã thu hồi phiên.')
}
function photoControls() {
  return `<div class="account-box"><label>Ảnh đại diện<input type="file" accept="image/jpeg,image/png,image/webp" id="photo"></label><small>Ảnh JPG, PNG hoặc WebP tối đa 8 MB. Chọn ảnh để tải lên.</small>${personalData.member.photo ? '<button class="outline" id="erasePhoto">Xóa ảnh</button>' : ''}</div>`
}
function bindPhoto() {
  async function upload(file) {
    const photo = await resizeUpload(file, 240)
    const result = await api('photo', { photo })
    personalData.member.photo = result.photo
    renderPersonal()
    notify('Đã cập nhật ảnh đại diện.')
  }
  $('#photo').onchange = (e) => {
    if (e.target.files.length) upload(e.target.files[0]).catch(showError)
  }
  if ($('#erasePhoto')) $('#erasePhoto').onclick = () => upload().catch(showError)
}

function threadBadge(messages) {
  const last = messages.at(-1)
  if (!last) return badge('', 'Chưa có tin nhắn')
  if (last.resolved) return badge('paid', 'Đã xử lý')
  return last.author === 'shop' ? badge('paid', 'Đã trả lời') : badge('pending', 'Chờ trả lời')
}
function threadMessages(messages, viewer) {
  return (
    messages
      .map(
        (m) =>
          `<div class="${m.author === viewer ? 'mine' : ''}"><small>${m.author === 'shop' ? 'Cửa hàng' : 'Khách hàng'} · ${dateText(m.created)}${m.resolved ? ' · Đã xử lý' : ''}</small>${escapeText(m.text)}</div>`,
      )
      .join('') || '<small>Chưa có tin nhắn cho đơn này.</small>'
  )
}
const supportPresets = {
  buyer: [
    ['Thanh toán', 'Mình cần hỗ trợ kiểm tra thanh toán của đơn này.'],
    ['Chưa nhận hàng', 'Mình chưa nhận được sản phẩm. Shop kiểm tra giúp mình nhé.'],
    ['Lỗi sử dụng', 'Mình gặp lỗi khi sử dụng sản phẩm. Chi tiết lỗi là '],
  ],
  shop: [
    ['Tiếp nhận', 'Shop đã nhận được yêu cầu và sẽ kiểm tra đơn hàng cho bạn.'],
    [
      'Hỏi thêm',
      'Bạn cho shop biết tên sản phẩm, thời điểm xảy ra lỗi và thông báo lỗi nhé. Vui lòng không gửi mật khẩu hoặc OTP.',
    ],
    [
      'Hướng dẫn nhận',
      'Bạn mở Tài khoản → Đơn hàng và chọn nút nhận hàng hoặc xem trạng thái giao hàng trong đơn này nhé.',
    ],
    ['Bảo hành', 'Bạn mở Đơn hàng → Bảo hành, chọn đúng sản phẩm rồi mô tả lỗi để shop theo dõi nhé.'],
  ],
}
function chatHistory(order, viewer) {
  return `<div class="order-context">
    <b>${order.items.map((p) => escapeText(p.name) + ' × ' + p.q + deliveryProgress(order, p)).join(' · ')}</b>
    <small>${money(order.total)} · ${escapeText(orderState(order))}</small>
    </div>
    <div class="row conversation-heading"><span id="threadState">${threadBadge(order.messages)}</span>
      <button type="button" id="syncThread">${icon('refresh-cw')} Làm mới</button></div>
    <div class="thread" role="log" aria-label="Trao đổi về đơn hàng">${threadMessages(order.messages, viewer)}</div>
    <div class="reply-presets" aria-label="Mẫu tin nhắn">
      ${supportPresets[viewer].map(([label], index) => `<button class="outline" type="button" data-preset="${index}">${escapeText(label)}</button>`).join('')}
    </div>
    <label>Nội dung<textarea name="text" maxlength="1200" rows="3" required placeholder="Chọn mẫu hoặc nhập nội dung"></textarea></label>
    <small>Không gửi mật khẩu, mã kích hoạt, OTP hay thông tin thẻ.</small>`
}
function bindConversation(order, viewer) {
  const thread = $('.thread'),
    form = thread.closest('form'),
    refresh = form.querySelector('#syncThread')
  const field = form.elements.text
  const path = (viewer === 'shop' ? 'admin/' : '') + 'orders/' + order.id + '/support'
  thread.scrollTop = thread.scrollHeight
  for (const button of form.querySelectorAll('[data-preset]'))
    button.onclick = () => {
      const text = supportPresets[viewer][Number(button.dataset.preset)][1]
      const draft = [field.value.trim(), text].filter(Boolean).join('\n')
      if (draft.length > field.maxLength) return notify('Nội dung tối đa 1.200 ký tự.')
      field.value = draft
      field.focus()
      field.setSelectionRange(draft.length, draft.length)
    }
  let sequence = 0
  async function sync(manual = false) {
    const current = ++sequence
    try {
      const messages = await api(path)
      if (!thread.isConnected || current !== sequence) return
      if (messages.length !== order.messages.length) {
        const following = thread.scrollTop + thread.clientHeight >= thread.scrollHeight - 32
        order.messages = messages
        form.querySelector('#threadState').innerHTML = threadBadge(messages)
        thread.innerHTML = threadMessages(messages, viewer)
        if (following || manual) thread.scrollTop = thread.scrollHeight
      } else if (manual) notify('Đã cập nhật hội thoại.')
    } catch (error) {
      if (thread.isConnected && manual) showError(error)
    }
  }
  refresh.onclick = () => sync(true)
  async function poll() {
    if (!thread.isConnected || !thread.closest('dialog[open]')) return
    if (!document.hidden) await sync()
    if (thread.isConnected) setTimeout(poll, 15000)
  }
  poll()
  return sync
}

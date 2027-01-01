function threadBadge(messages) {
  const last = messages.at(-1)
  if (!last) return badge('', 'Chưa có tin nhắn')
  if (last.resolved) return badge('paid', 'Đã xử lý')
  return last.author === 'shop' ? badge('paid', 'Đã trả lời') : badge('pending', 'Chờ trả lời')
}
function messagePreview(message) {
  return [message.images?.length ? '[' + message.images.length + ' ảnh]' : '', message.text]
    .filter(Boolean)
    .join(' ')
}
function conversationPath(id, viewer) {
  return (viewer === 'shop' ? 'admin/' : '') + 'orders/' + encodeURIComponent(id) + '/support'
}
function threadMessages(order, viewer, from = 0) {
  const base = '/api/' + conversationPath(order.id, viewer) + '/images/'
  return (
    order.messages
      .slice(from)
      .map((m) => {
        const images = m.images
          ?.map(
            (id, i) => `<button type="button" data-expand-image aria-label="Xem ảnh ${i + 1}">
          <img src="${base + encodeURIComponent(id)}" alt="Ảnh hỗ trợ ${i + 1}" loading="lazy">
        </button>`,
          )
          .join('')
        return `<div class="${m.author === viewer ? 'mine' : ''}"><small>${m.author === 'shop' ? 'Cửa hàng' : 'Khách hàng'} · ${dateText(m.created)}${m.resolved ? ' · Đã xử lý' : ''}</small>${escapeText(m.text)}${images ? '<span class="thread-images">' + images + '</span>' : ''}</div>`
      })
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
    <div class="thread" role="log" aria-label="Trao đổi về đơn hàng">${threadMessages(order, viewer)}</div>
    <div class="reply-presets" aria-label="Mẫu tin nhắn">
      ${supportPresets[viewer].map(([label], index) => `<button class="outline" type="button" data-preset="${index}">${escapeText(label)}</button>`).join('')}
    </div>
    <label>Nội dung<textarea name="text" maxlength="1200" rows="3" required placeholder="Chọn mẫu hoặc nhập nội dung"></textarea></label>
    <div class="support-attachments">
      <input type="file" hidden id="supportFiles" accept="image/png,image/jpeg,image/webp" multiple>
      <div class="attachment-tools">
        <button type="button" class="outline" id="chooseImage">${icon('image-plus')} Chọn ảnh</button>
        <button type="button" class="outline" id="pasteImage">${icon('clipboard-paste')} Dán ảnh</button>
      </div>
      <span class="attachment-preview"></span>
      <small id="imageHint" role="status"></small>
      <small>JPG, PNG, WebP · Tối đa 3 ảnh, mỗi ảnh đến 8 MB. Có thể dán ảnh vào ô nội dung.</small>
      <small>Ảnh được lưu cùng đơn để cửa hàng hỗ trợ. Hãy che mật khẩu, OTP, mã kích hoạt và thông tin thẻ.</small>
    </div>`
}
function bindConversation(order, viewer) {
  const thread = $('.thread'),
    form = thread.closest('form'),
    refresh = form.querySelector('#syncThread')
  const field = form.elements.text
  const path = conversationPath(order.id, viewer)
  const send = bindAttachments(form, path)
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
        const previous = order.messages.length
        const appended =
          previous > 0 &&
          messages.length > previous &&
          JSON.stringify(messages.slice(0, previous)) === JSON.stringify(order.messages)
        order.messages = messages
        form.querySelector('#threadState').innerHTML = threadBadge(messages)
        // Keep already loaded private images when new messages arrive.
        if (appended) thread.insertAdjacentHTML('beforeend', threadMessages(order, viewer, previous))
        else thread.innerHTML = threadMessages(order, viewer)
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
  return { sync, send }
}

function viewSupportImage(source) {
  const viewer = document.createElement('dialog')
  viewer.className = 'image-viewer'
  viewer.setAttribute('aria-label', 'Xem ảnh hỗ trợ')
  viewer.innerHTML = `<div class="row"><button type="button" class="outline">Phóng to</button><button type="button" class="close" aria-label="Đóng ảnh">${icon('x')}</button></div>
    <div class="image-frame"><img alt="Ảnh đính kèm trong hội thoại"></div>`
  const image = viewer.querySelector('img')
  const zoom = viewer.querySelector('.outline')
  image.src = source
  zoom.onclick = image.onclick = () => {
    zoom.textContent = viewer.classList.toggle('zoomed') ? 'Thu nhỏ' : 'Phóng to'
  }
  viewer.querySelector('.close').onclick = () => viewer.close()
  viewer.onclose = () => viewer.remove()
  document.body.append(viewer)
  paint()
  viewer.showModal()
}

function bindAttachments(form, path) {
  const files = form.querySelector('#supportFiles')
  const choose = form.querySelector('#chooseImage')
  const paste = form.querySelector('#pasteImage')
  const submit = form.querySelector('[type="submit"]')
  const preview = form.querySelector('.attachment-preview')
  const hint = form.querySelector('#imageHint')
  const field = form.elements.text
  const images = []
  let busy = false
  function render() {
    field.required = !images.length
    preview.innerHTML = images
      .map(
        (src, i) => `
      <span><button type="button" data-expand-image aria-label="Xem trước ảnh ${i + 1}"><img alt="Ảnh đã chọn ${i + 1}" src="${src}"></button>
      <button type="button" data-remove-image="${i}" aria-label="Bỏ ảnh ${i + 1}">${icon('x')}</button></span>`,
      )
      .join('')
    hint.textContent = images.length ? images.length + '/3 ảnh · Chưa gửi' : ''
    paint()
  }
  form.addEventListener('click', (event) => {
    const expand = event.target.closest('[data-expand-image]')
    if (expand) viewSupportImage(expand.querySelector('img').src)
    const remove = event.target.closest('[data-remove-image]')
    if (!busy && remove) {
      images.splice(Number(remove.dataset.removeImage), 1)
      render()
    }
  })
  async function attach(read) {
    if (busy) return
    busy = true
    submit.disabled = choose.disabled = paste.disabled = true
    hint.textContent = 'Đang chuẩn bị ảnh…'
    try {
      const incoming = await read()
      if (!incoming.length) throw Error('Không tìm thấy ảnh. Hãy sao chép ảnh rồi dán lại.')
      if (images.length + incoming.length > 3) throw Error('Chỉ chọn tối đa 3 ảnh trong mỗi tin nhắn.')
      const prepared = []
      for (const file of incoming) {
        let source = await resizeUpload(file, 1600)
        if (source.length > 1500000) source = await resizeUpload(file, 1024)
        if (source.length > 1500000) throw Error('Ảnh vẫn quá lớn. Hãy cắt bớt vùng không cần thiết.')
        prepared.push(source)
      }
      images.push(...prepared)
      render()
    } catch (error) {
      hint.textContent =
        error.name === 'Error' ? error.message : 'Không đọc được ảnh. Hãy thử ảnh JPG, PNG hoặc WebP khác.'
    } finally {
      busy = false
      submit.disabled = choose.disabled = paste.disabled = false
    }
  }
  choose.onclick = () => files.click()
  files.onchange = () => {
    const incoming = [...files.files]
    files.value = ''
    if (incoming.length) attach(() => incoming)
  }
  form.onpaste = (event) => {
    const clipboard = event.clipboardData
    if (!clipboard) return
    const contents = clipboard.files?.length
      ? [...clipboard.files]
      : [...(clipboard.items || [])].map((item) => item.getAsFile())
    const incoming = contents.filter((f) => f?.type.startsWith('image/'))
    if (!incoming.length) return
    event.preventDefault()
    attach(() => incoming)
  }
  paste.onclick = () =>
    attach(async () => {
      try {
        const incoming = []
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((type) => ['image/png', 'image/jpeg', 'image/webp'].includes(type))
          if (type) incoming.push(await item.getType(type))
        }
        return incoming
      } catch {
        field.focus()
        throw Error('Dán vào ô nội dung bằng Ctrl+V, ⌘V hoặc nhấn giữ rồi chọn Dán trên điện thoại.')
      }
    })
  return async (text, resolve = false) => {
    if (busy) throw Object.assign(Error('Hãy chờ xử lý ảnh xong.'), { status: 400 })
    busy = true
    choose.disabled = paste.disabled = true
    try {
      await api(path, { text, resolve, images })
      images.length = 0
      render()
    } finally {
      busy = false
      choose.disabled = paste.disabled = false
    }
  }
}

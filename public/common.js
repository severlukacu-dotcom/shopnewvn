const $ = (selector) => document.querySelector(selector)
const icon = (name) => '<i data-lucide="' + name + '"></i>'
const paint = () => lucide.createIcons()
const money = (value) => value.toLocaleString('vi-VN') + 'đ'
const dateText = (value) =>
  new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
const escapeText = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c],
  )
const states = {
  creating: 'Đang tạo',
  pending: 'Chờ thanh toán',
  paid: 'Đã thanh toán',
  cancelled: 'Đã hủy',
  expired: 'Đã hết hạn',
  failed: 'Không thành công',
  review: 'Cần đối soát',
}
function badge(status, text) {
  return `<span class="status ${status || ''}">${escapeText(text || states[status])}</span>`
}
async function api(path, data) {
  const response = await fetch(
    '/api/' + path,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {},
  )
  const body = await response.json()
  if (!response.ok) {
    const err = new Error(body.error || 'Không thể thực hiện yêu cầu.')
    err.status = response.status
    if (body.reimport) err.reimport = body.reimport
    throw err
  }
  return body
}
let toastTimer
function notify(message) {
  const box = $('#toast') || document.createElement('div')
  box.id = 'toast'
  box.setAttribute('role', 'status')
  const modal = $('dialog[open]')
  ;(modal || document.body).append(box)
  box.textContent = message
  box.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (box.hidden = true), 4800)
}
function showError(error) {
  notify(error.status ? error.message : 'Chưa kết nối được máy chủ. Hãy kiểm tra lịch sử trước khi thử lại.')
}
window.addEventListener('unhandledrejection', (event) => showError(event.reason))
function authForm(register, admin = false) {
  const min = admin ? 12 : 8
  return `<form id="authForm">
    ${
      admin && register
        ? `<label>Mã tạo tài khoản<input name="invite" required autocomplete="off" placeholder="Mã một lần do chủ cửa hàng cấp"></label>
    <small>Chủ cửa hàng chạy <code>npm run admin:setup</code> trên máy chủ để lấy mã có hiệu lực 30 phút.</small>`
        : ''
    }
    <label>Email<input required type="email" name="email" maxlength="254" autocomplete="username" placeholder="ban@example.com"></label>
    <label>Mật khẩu<div class="password"><input required type="password" name="password" minlength="${min}" maxlength="128" placeholder="Tối thiểu ${min} ký tự" autocomplete="${register ? 'new' : 'current'}-password"><button type="button" data-do="reveal" aria-label="Hiện hoặc ẩn mật khẩu">${icon('eye')}</button></div></label>
    ${register ? '<label>Nhập lại mật khẩu<input type="password" name="repeat" required autocomplete="new-password" placeholder="Xác nhận mật khẩu"></label>' : ''}
    ${admin && !register ? '<label>Mã 2FA nếu đã bật<input name="factor" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" placeholder="Mã từ ứng dụng xác thực"></label>' : ''}
    ${register && !admin ? agreementBox('điều khoản sử dụng') : ''}
    <small role="alert" class="error"></small>
    <button class="primary">${register ? 'Tạo tài khoản' : 'Đăng nhập'} ${icon('arrow-right')}</button>
  </form>`
}
function bindAuth(register, admin, success, terms) {
  const form = $('#authForm')
  const toggle = form.querySelector('[data-do=reveal]')
  const pwd = form.elements.password
  toggle.onclick = () => {
    pwd.type = pwd.type === 'password' ? 'text' : 'password'
    toggle.innerHTML = icon(pwd.type === 'password' ? 'eye' : 'eye-off')
    paint()
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const { email, password, repeat, invite } = Object.fromEntries(new FormData(form))
    const error = form.querySelector('.error')
    const button = form.querySelector('.primary')
    if (register && password !== repeat) {
      error.textContent = 'Mật khẩu nhập lại chưa khớp.'
      return
    }
    button.disabled = true
    error.textContent = ''
    try {
      await api(admin ? 'admin/auth' : 'auth', {
        email,
        password,
        register,
        invite,
        factor: form.elements.factor?.value,
        terms: form.elements.agree?.checked ? terms : undefined,
      })
      await success()
    } catch (err) {
      error.textContent = err.status ? err.message : 'Không kết nối được. Hãy thử lại.'
    } finally {
      button.disabled = false
    }
  }
}

function normalizeSearch(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('đ', 'd')
    .trim()
}
function agreementBox(title = 'điều khoản giao dịch') {
  return `<label class="agree"><input type="checkbox" name="agree" required>
    <span>Tôi đồng ý với <a target="_blank" rel="noopener" href="/chinh-sach">${title}</a> và
    <a target="_blank" rel="noopener" href="/chinh-sach#bao-mat">chính sách bảo vệ dữ liệu</a>.</span></label>`
}
function chatHistory(order, viewer) {
  return `<div class="thread">${order.messages.map((m) => `<div class="${m.author === viewer ? 'mine' : ''}"><small>${m.author === 'shop' ? 'ProMart' : 'Khách hàng'} · ${dateText(m.created)}</small>${escapeText(m.text)}</div>`).join('')}</div>
  <label>Nội dung<textarea name="text" maxlength="1200" rows="3" required placeholder="Nhập nội dung liên quan đến đơn hàng"></textarea></label>
  <small>Không gửi mật khẩu, mã kích hoạt, OTP hay thông tin thẻ.</small>`
}
function downloadFile(name, text, type = 'text/plain') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type: type + ';charset=utf-8' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}

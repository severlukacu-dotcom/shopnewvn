function otpFields(purpose, hide = false) {
  if (!shop.connections.mail) return ''
  return `<div class="otp-entry" ${hide ? 'hidden' : ''}><label>Mã OTP trong email<input type="text" name="otp" inputmode="numeric" autocomplete="one-time-code" placeholder="6 chữ số" maxlength="6" pattern="[0-9]{6}" ${hide ? '' : 'required'}></label>
 <button type="button" class="outline" data-do="sendCode" data-id="${purpose}">Gửi OTP</button></div>`
}
async function sendCode(purpose) {
  await api('otp/request', { purpose })
  notify('Kiểm tra email. OTP có hiệu lực 10 phút. Chờ 60 giây trước khi gửi lại.')
}
function passkeyPanel({ member }) {
  return `<div class="account-box pref"><h2>Passkey</h2><small>Mở khóa bằng Face ID, vân tay hoặc mã khóa thiết bị. Dữ liệu sinh trắc học ở lại trên thiết bị của bạn.</small>
 ${member.keys.map((k) => `<div class="row"><span>${escapeText(k.device)}<small>Đã thêm ${dateText(k.created)}${k.last_used ? ' · Đăng nhập gần nhất ' + dateText(k.last_used) : ''}</small></span><button class="outline" data-do="manageKey" data-id="${escapeText(k.id)}">Xóa</button></div>`).join('')}
 ${!shop.connections.mail ? '<small>Cần email OTP để quản lý Passkey.</small>' : window.PublicKeyCredential ? '<button class="primary" data-do="manageKey">' + icon('fingerprint') + 'Thêm Passkey</button>' : '<small>Hãy mở bằng trình duyệt hỗ trợ Passkey qua HTTPS.</small>'}</div>`
}
function manageKey(id) {
  const remove = !!id
  show(
    remove ? 'Xóa Passkey' : 'Thêm Passkey',
    `<form id="keyManager"><p>${remove ? 'Khóa này sẽ không đăng nhập được vào ProMart nữa.' : 'Thiết bị sẽ yêu cầu xác nhận sau khi bạn nhập OTP.'}</p><small>${escapeText(shop.email)}</small>${otpFields(remove ? 'removeKey' : 'enroll')}<small class="error" role="alert"></small><button type="submit" class="primary">${remove ? 'Xác nhận xóa' : 'Tạo Passkey'}</button></form>`,
  )
  const form = $('#keyManager')
  form.onsubmit = async (e) => {
    e.preventDefault()
    const submit = form.querySelector('[type=submit]')
    submit.disabled = true
    try {
      const otp = form.elements.otp?.value
      if (remove) await api('passkeys/remove', { id, otp })
      else {
        const optionsJSON = await api('passkeys/register', { otp })
        const response = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON })
        await api('passkeys/save', { response })
      }
      modal.close()
      notify(remove ? 'Đã xóa Passkey.' : 'Đã thêm Passkey. Bạn có thể dùng khi đăng nhập.')
    } catch (err) {
      form.querySelector('.error').textContent = err.status
        ? err.message
        : 'Chưa tạo được Passkey. Kiểm tra khóa màn hình rồi thử lại với OTP mới.'
    } finally {
      submit.disabled = false
    }
  }
}
async function keyLogin() {
  try {
    const optionsJSON = await api('passkeys/login', {})
    const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON })
    await api('passkeys/verify', { response })
  } catch (err) {
    return notify(
      err.status ? err.message : 'Chưa xác thực được Passkey. Thử lại hoặc đăng nhập bằng mật khẩu.',
    )
  }
  sessionEvents?.postMessage('login')
  await loadShop()
  if (authNext) await authNext()
  else modal.close()
}
function notificationSettings({ member }) {
  const supported =
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  return `<div class="account-box pref"><h2>Thông báo trên thiết bị này</h2><small>Nhận tin khi xác nhận thanh toán, nâng cấp gói, phản hồi bảo hành, có hàng hoặc đăng nhập từ thiết bị khác. Chỉ nhận khi phiên còn hiệu lực.</small>
 ${supported ? '<button class="outline" id="pushToggle" data-do="changePush" disabled>Đang kiểm tra…</button>' : ''}
 <small>${supported ? '' : 'Trình duyệt chưa hỗ trợ. '}Trên iPhone từ iOS 16.4, dùng Safari → Chia sẻ → Thêm vào Màn hình chính. Mở shop từ biểu tượng vừa thêm rồi bật thông báo.</small>
 <h2>Email báo có hàng</h2>
 ${member.watches.map((id) => `<div class="row"><span>${escapeText(shop.products.find((p) => p.id === id)?.name || 'Gói #' + id)}</span><button class="outline" data-do="unwatch" data-id="${id}">Hủy</button></div>`).join('') || '<small>Mở một gói hết hàng để đăng ký nhận email một lần.</small>'}</div>`
}
async function checkPush() {
  const button = $('#pushToggle')
  if (!button) return
  try {
    const worker = await navigator.serviceWorker.register('/notifications-sw.js')
    await navigator.serviceWorker.ready
    const subscription = await worker.pushManager.getSubscription()
    const active = subscription && (await api('push', { subscription, action: 'status' })).active
    button.dataset.id = active ? 'off' : 'on'
    button.textContent = active ? 'Tắt thông báo' : 'Bật thông báo'
    button.disabled = false
  } catch {
    button.textContent = 'Không thể bật trên trình duyệt này'
  }
}
async function changePush(action) {
  try {
    if (action === 'on' && (await Notification.requestPermission()) !== 'granted')
      return notify('Cho phép thông báo trong cài đặt thiết bị để tiếp tục.')
    const worker = await navigator.serviceWorker.ready
    let subscription = await worker.pushManager.getSubscription()
    if (action === 'on') {
      const { key } = await api('push/key')
      const bytes = Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
        c.charCodeAt(0),
      )
      if (
        subscription &&
        new Uint8Array(subscription.options.applicationServerKey).toString() !== bytes.toString()
      ) {
        await subscription.unsubscribe()
        subscription = null
      }
      subscription ||= await worker.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: bytes,
      })
      await api('push', { subscription, action })
    } else if (subscription) {
      await api('push', { subscription, action })
      await subscription.unsubscribe()
    }
    await checkPush()
    notify(action === 'on' ? 'Đã bật thông báo trên thiết bị.' : 'Đã tắt thông báo.')
  } catch (e) {
    notify(e.status ? e.message : 'Chưa cập nhật được thông báo. Kiểm tra quyền của trình duyệt.')
  }
}
function balanceHistory(entries, purchases) {
  const byId = new Map(purchases.map((o) => [o.id, o.items.map((p) => p.name).join(', ')]))
  return `<div class="account-box"><div class="row block-title"><h2>Biến động số dư</h2><select aria-label="Lọc biến động" id="entryFilter"><option value="">Tất cả</option><option value="in">Tiền vào</option><option value="out">Tiền ra</option></select></div>
 <small>Chỉ gồm khoản đã cộng hoặc trừ vào ví.</small>
 ${entries
   .map(
     (
       e,
     ) => `<button class="ledger-row movement" data-do="payment" data-id="${e.code}" data-flow="${e.delta > 0 ? 'in' : 'out'}">
 <span><span>${e.orderId ? escapeText(byId.get(e.orderId) || 'Mua hàng') : 'Nạp ví qua payOS'}<small>#${e.code} · ${dateText(e.created)}</small>
 ${e.bonus ? `<small>Gốc ${money(e.delta - e.bonus)} · Thưởng ${money(e.bonus)} ${escapeText(e.campaign || '')}</small>` : ''}
 <small>Trước ${money(e.before)} → Sau ${money(e.after)}</small></span></span>
 <b>${e.delta > 0 ? '+' : '−'}${money(Math.abs(e.delta))}</b></button>`,
   )
   .join('')}<p id="emptyEntries" ${entries.length ? 'hidden' : ''}>Chưa có biến động số dư.</p></div>`
}
function customerControls() {
  checkPush()
  if ($('#entryFilter'))
    $('#entryFilter').onchange = (e) => {
      let count = 0
      for (const b of personal.querySelectorAll('[data-flow]')) {
        b.hidden = !!e.target.value && b.dataset.flow !== e.target.value
        if (!b.hidden) count++
      }
      $('#emptyEntries').hidden = !!count
    }
  const filters = personal.querySelectorAll('[data-plan-filter]')
  for (const b of filters)
    b.onclick = () => {
      for (const node of filters) node.setAttribute('aria-pressed', String(node === b))
      for (const row of personal.querySelectorAll('[data-plan-status]'))
        row.hidden = !!b.dataset.planFilter && row.dataset.planStatus !== b.dataset.planFilter
    }
  if ($('#caseProduct'))
    $('#caseProduct').onchange = (e) => {
      for (const row of personal.querySelectorAll('[data-ticket]'))
        row.hidden = !!e.target.value && row.dataset.ticket !== e.target.value
    }
}

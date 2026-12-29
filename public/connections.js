const providerLink = (url, label) =>
  `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}${icon('external-link')}</a>`
function connectionPanel(result = '') {
  const { providers: p, connections: c, backup: s } = data
  const action = (id, text) => `<button type="button" class="outline" data-connect="${id}">${text}</button>`
  const outcome = {
    google: c.google ? 'Google đã xác nhận ứng dụng. Bạn có thể kết nối Gmail bên dưới.' : '',
    gmail: p.mailType === 'gmail' ? 'Gmail đã nhận yêu cầu gửi thử. Hãy kiểm tra hộp thư.' : '',
    error: 'Google chưa xác nhận. Kiểm tra khóa, địa chỉ chuyển hướng và tài khoản thử nghiệm.',
    expired: 'Phiên thiết lập đã hết hạn hoặc cấu hình đã thay đổi. Hãy thực hiện lại.',
    cancel: 'Bạn đã hủy hoặc chưa cấp quyền cho ứng dụng.',
    account: 'Hãy chọn Gmail hoặc Google Workspace có email đã xác minh.',
    scope: 'Chưa được phép gửi Gmail. Cấp quyền gửi thư và cho phép truy cập ngoại tuyến.',
    delivery: 'Gmail chưa gửi được thư thử. Kiểm tra Gmail API và quyền gửi của tài khoản.',
  }[result]
  const label = (ok, managed) =>
    badge(
      ok ? 'paid' : 'pending',
      ok ? (managed ? 'Từ Render' : 'Đã kết nối') : managed ? 'Thiếu biến Render' : 'Chưa kết nối',
    )
  adminModal(
    'Kết nối dịch vụ',
    `
 ${outcome ? `<div class="hint" role="status">${escapeText(outcome)}</div>` : ''}
 ${p.writable ? '' : '<small>Đặt PROMART_CONFIG_KEY trên máy chủ trước khi dùng biểu mẫu.</small>'}
 <div class="integration">
 <div class="row"><b>Đăng nhập Google</b>${label(c.google, p.managedGoogle)}</div>
 <small>Khách chỉ chia sẻ email và mã định danh Google. Quyền gửi thư của cửa hàng được cấp riêng.</small>
 ${p.managedGoogle ? '<small>Quản lý GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trên Render.</small>' : p.writable ? action('google', c.google ? 'Thay khóa Google' : 'Kết nối Google') + (c.google ? action('removeGoogle', 'Ngắt Google') : '') : ''}
 </div>
 <div class="integration">
 <div class="row"><b>Email OTP</b>${label(c.mail, p.managedMail)}</div>
 <small>${c.mail ? escapeText(p.sender) + ' · ' + (p.mailType === 'gmail' ? 'Gmail' : 'Resend') : 'Chọn Gmail hoặc Resend để gửi mã xác minh, đặt lại mật khẩu và biên nhận.'}</small>
 ${
   p.managedMail
     ? '<small>Quản lý RESEND_API_KEY và MAIL_FROM trên Render.</small>'
     : p.writable
       ? (c.google
           ? action('gmail', p.mailType === 'gmail' ? 'Kết nối lại Gmail' : 'Gửi bằng Gmail')
           : '<small>Kết nối Google trước để dùng Gmail mà không cần tên miền riêng.</small>') +
         action('resend', 'Gửi bằng Resend') +
         (c.mail ? action('removeMail', 'Ngắt gửi email') : '')
       : ''
 }
 </div>
 <details class="admin-fold"><summary>Sao lưu MongoDB · ${s.error ? 'Có lỗi' : s.enabled ? 'Đã bật' : 'Chưa bật'}</summary><small>${s.last ? 'Gần nhất ' + dateText(s.last) : 'Chưa có bản ghi gần nhất'}. ${s.external ? 'Đã đặt URI dự phòng.' : 'Lưu cùng cụm. Đặt BACKUP_MONGODB_URI để tách cụm.'} Tối đa 3 bản mã hóa khi dịch vụ hoạt động.</small></details>`,
  )
  for (const b of editor.querySelectorAll('[data-connect]'))
    b.onclick = () => configureProvider(b.dataset.connect)
}
function configureProvider(action) {
  const p = data.providers
  const { title, button, html } = {
    google: {
      title: 'Đăng nhập Google',
      button: 'Xác nhận với Google',
      html: `
 <ol class="connect-steps">
 <li>Mở ${providerLink('https://console.cloud.google.com/auth/clients', 'Google Auth Platform')}, chọn dự án và hoàn thành thông tin ứng dụng nếu được yêu cầu.</li>
 <li>Chọn <b>Create Client → Web application</b>. Thêm địa chỉ sau vào <b>Authorized redirect URIs</b>.
 <code id="callbackUri">${escapeText(p.callback || 'Máy chủ chưa có URL HTTPS')}</code>
 <button class="outline" id="copyUri" type="button">${icon('copy')}Sao chép địa chỉ</button></li>
 <li>Tạo ứng dụng và tải tệp JSON. Khi ở chế độ Testing, thêm email của bạn vào Test users.</li>
 </ol>
 <label>Nhập từ tệp JSON của Google<input type="file" id="clientFile" accept=".json,application/json"></label>
 <small>Trình duyệt đọc tệp và chỉ gửi Client ID cùng Client Secret cho cửa hàng khi bạn xác nhận. Bạn cũng có thể nhập thủ công.</small>
 ${adminField('Client ID', 'clientId', '', 'text', 'required maxlength="250" autocomplete="off" spellcheck="false"')}
 ${adminField('Client Secret', 'secret', '', 'password', 'required maxlength="256" autocomplete="new-password"')}
 <small>Chỉ lưu khóa sau khi Google xác nhận. Nếu thay Client ID, hãy kết nối lại Gmail.</small>`,
    },
    gmail: {
      title: 'Gửi OTP bằng Gmail',
      button: 'Kết nối Gmail và gửi thử',
      html: `
 <p>Bật ${providerLink('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Gmail API')} trong cùng dự án Google. Chọn hộp thư của cửa hàng và cho phép gửi thư.</p>
 <small>ProMart xin quyền gửi Gmail và lưu quyền truy cập ngoại tuyến để gửi OTP, biên nhận và cảnh báo. Không yêu cầu quyền đọc hộp thư.</small>
 <small>Một thư thử sẽ được gửi tới chính tài khoản Gmail bạn chọn trước khi lưu. Với ứng dụng Google đang ở chế độ thử nghiệm, quyền gửi thường hết hạn sau 7 ngày.</small>`,
    },
    resend: {
      title: 'Gửi OTP bằng Resend',
      button: 'Gửi thử và lưu',
      html: `
 <small>Xác minh ${providerLink('https://resend.com/domains', 'tên miền gửi')} và tạo ${providerLink('https://resend.com/api-keys', 'khóa Resend')} có quyền gửi.</small>
 ${adminField('Khóa API Resend', 'key', '', 'password', 'required autocomplete="new-password"')}
 ${adminField('Địa chỉ gửi đã xác minh', 'from', '', 'email', 'required')}
 ${adminField('Địa chỉ của bạn để nhận thư thử', 'recipient', '', 'email', 'required')}
 <small>Cấu hình được lưu khi Resend chấp nhận yêu cầu gửi thử.</small>`,
    },
    removeMail: {
      title: 'Ngắt email',
      button: 'Ngắt gửi email',
      html: '<p>OTP, đặt lại mật khẩu và email xác nhận sẽ tạm dừng. Bạn có thể kết nối lại sau. Để thu hồi quyền tại Google, mở <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">kết nối tài khoản</a>.</p>',
    },
    removeGoogle: {
      title: 'Ngắt Google',
      button: 'Ngắt Google',
      html: '<p>Khách dùng Google sẽ mất cách đăng nhập này. Nếu đang gửi qua Gmail, chức năng gửi email cũng sẽ dừng. Hãy bảo đảm khách có cách đăng nhập khác.</p>',
    },
  }[action]
  adminModal(
    title,
    `<form id="providerForm" autocomplete="off">${html}
 ${passwordField()}${data.mfa ? adminField('Mã 2FA mới', 'factor', '', 'text', 'required pattern="[0-9]{6}" inputmode="numeric" maxlength="6" autocomplete="one-time-code"') : ''}
 <small class="error" role="alert"></small>
 <div class="save-row"><button type="button" class="outline" id="backProviders">Quay lại</button><button type="submit" class="primary">${button}</button></div>
 </form>`,
  )
  const form = $('#providerForm'),
    error = form.querySelector('.error')
  $('#backProviders').onclick = () => connectionPanel()
  if (action === 'google') {
    $('#copyUri').onclick = async () => {
      try {
        await navigator.clipboard.writeText(p.callback)
        notify('Đã sao chép địa chỉ chuyển hướng.')
      } catch {
        notify('Hãy chọn và sao chép địa chỉ phía trên.')
      }
    }
    $('#clientFile').onchange = async (e) => {
      const file = e.target.files[0]
      if (!file) return
      form.elements.clientId.value = form.elements.secret.value = ''
      try {
        if (file.size > 65536) throw Error()
        const { web } = JSON.parse(await file.text())
        if (!web?.client_id || !web.client_secret) throw Error()
        if (!Array.isArray(web.redirect_uris) || !web.redirect_uris.includes(p.callback)) {
          error.textContent =
            'Thiếu địa chỉ chuyển hướng của cửa hàng. Thêm đúng địa chỉ ở bước 2 và tải lại JSON.'
          return
        }
        form.elements.clientId.value = web.client_id
        form.elements.secret.value = web.client_secret
        error.textContent = ''
        notify('Đã nhập hai trường. Nhập mật khẩu quản trị để tiếp tục.')
      } catch {
        error.textContent = 'Chọn tệp JSON OAuth loại Web application có Client Secret.'
      }
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const button = form.querySelector('[type=submit]')
    button.disabled = true
    error.textContent = ''
    const { current, ...fields } = Object.fromEntries(new FormData(form))
    try {
      const result = await api('admin/connections', { action, password: current, ...fields })
      form.reset()
      if (result.url) {
        location.assign(result.url)
        return
      }
      editor.close()
      await dashboard()
      if (data?.role === 'owner') {
        connectionPanel()
        notify(action === 'resend' ? 'Resend đã nhận yêu cầu gửi thử.' : 'Đã ngắt kết nối tại cửa hàng.')
      }
    } catch (err) {
      error.textContent = err.status ? err.message : 'Chưa kết nối được. Hãy thử lại.'
    } finally {
      button.disabled = false
    }
  }
}

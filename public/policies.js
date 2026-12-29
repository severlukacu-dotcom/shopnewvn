paint()
$('#print').onclick = () => window.print()
api('storefront')
  .then((s) => {
    const rows = [
      ['Người bán', s.name],
      ['Số đăng ký / MST', s.registration],
      ['Địa chỉ', s.address],
      ['Điện thoại', s.phone],
      ['Email hỗ trợ', s.email],
      ['Giờ hỗ trợ', s.hours],
    ]
    $('#seller').innerHTML =
      rows
        .filter(([k, v]) => v)
        .map(([k, v]) => `<dt>${k}</dt><dd>${escapeText(v)}</dd>`)
        .join('') +
      (s.name && s.registration && s.address && s.phone && s.email
        ? ''
        : '<dt>Thông báo</dt><dd>Thông tin người bán chưa đầy đủ. Hãy xác minh trước khi giao dịch. Với đơn đã đặt, chọn Đơn hàng của tôi → Hỗ trợ.</dd>')
    const active = document.getElementById(location.hash.slice(1))
    if (active) active.scrollIntoView()
  })
  .catch(() => {
    $('#seller').textContent = 'Chưa tải được thông tin người bán. Vui lòng tải lại trang.'
  })

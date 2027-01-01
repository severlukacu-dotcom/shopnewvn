function productReport(initial = 'today') {
  adminModal(
    'Thống kê sản phẩm',
    `<div id="salesPanel">
      <div class="sales-controls">
        <div class="day-options">
          <button data-sales-day="today">Hôm nay</button>
          <button data-sales-day="yesterday">Hôm qua</button>
        </div>
        <input type="date" id="salesDate" aria-label="Ngày thanh toán">
        <button class="outline" id="salesReload" aria-label="Làm mới báo cáo">${icon('refresh-cw')}</button>
        <button class="outline" id="salesExport" disabled>${icon('download')}Xuất CSV</button>
      </div>
      <small>Ngày thanh toán theo giờ Việt Nam · Chỉ tính đơn đã thanh toán, không gồm nạp ví.</small>
      <div id="salesResult" aria-live="polite"></div>
      <details class="admin-fold"><summary>Cách tính doanh thu và lãi gộp</summary>
        <small>Số gói tính theo số lượng mua, kể cả đơn đang chờ giao. Mỗi lần nạp ngọc tính là một gói. Các thời hạn cùng sản phẩm được cộng chung.</small>
        <small>Doanh thu là số tiền sau giảm giá. Voucher được chia theo giá trị từng sản phẩm sau Flash Sale. Lãi gộp bằng doanh thu trừ giá vốn lúc đặt, chưa trừ phí và thuế.</small>
        <small>Đơn cũ có thể chỉ lưu tổng giá vốn. Nếu không thể tách chính xác, từng sản phẩm sẽ hiện dấu —. Nhập giá vốn trong mục Sản phẩm để tính lãi cho các đơn tiếp theo.</small>
      </details>
    </div>`,
  )
  const input = $('#salesDate')
  const result = $('#salesResult')
  const download = $('#salesExport')
  const buttons = editor.querySelectorAll('[data-sales-day]')
  let current = initial
  let request = 0
  async function load(value) {
    current = value || 'today'
    const date = selectedDay(current)
    const version = ++request
    input.value = date
    input.max = selectedDay('today')
    for (const b of buttons) b.setAttribute('aria-pressed', String(selectedDay(b.dataset.salesDay) === date))
    download.disabled = true
    download.onclick = null
    result.textContent = 'Đang tải báo cáo…'
    try {
      const report = await api('admin/sales?date=' + encodeURIComponent(date))
      if (version !== request || !result.isConnected || !editor.open) return
      result.innerHTML = salesSummary(report)
      if (!report.products.length) return
      const sort = $('#salesSort')
      const rows = $('#salesRows')
      const draw = () => {
        const sorted = [...report.products].sort(
          (a, b) => (b[sort.value] ?? -Infinity) - (a[sort.value] ?? -Infinity),
        )
        rows.innerHTML = sorted.map((product) => productRow(product, report.totals.quantity)).join('')
        download.onclick = () => exportSales(report, sorted)
      }
      sort.onchange = draw
      draw()
      download.disabled = false
    } catch (e) {
      if (version !== request || !result.isConnected) return
      if (e.status === 401) {
        editor.close()
        auth()
        return
      }
      result.textContent = e.status ? e.message : 'Không tải được báo cáo. Bấm làm mới để thử lại.'
    }
  }
  for (const b of buttons) b.onclick = () => load(b.dataset.salesDay)
  input.onchange = () => load(input.value)
  $('#salesReload').onclick = () => load(current)
  load(initial)
}

function profitClass(n) {
  return n < 0 ? 'loss' : n > 0 ? 'gain' : ''
}

function salesSummary({ date, totals: t, products }) {
  const metric = (label, value, css = '') =>
    `<div><small>${label}</small><strong class="${css}">${value}</strong></div>`
  return `<div class="sales-metrics">
    ${metric('Gói đã bán', t.quantity)}
    ${metric('Đơn hàng', t.orders)}
    ${metric('Doanh thu', money(t.revenue))}
    ${metric('Lãi gộp', t.missing ? 'Thiếu giá vốn' : money(t.profit), profitClass(t.profit))}
  </div>
  ${
    !products.length
      ? `<div class="sales-empty">Chưa có đơn thanh toán ngày ${date.split('-').reverse().join('/')}.</div>`
      : `
    <div class="sales-controls">
      <strong>${products.length} sản phẩm · ${date.split('-').reverse().join('/')}</strong>
      <select id="salesSort" aria-label="Sắp xếp sản phẩm">
        <option value="quantity">Bán nhiều nhất</option>
        <option value="revenue">Doanh thu cao nhất</option>
        <option value="profit">Lãi cao nhất</option>
      </select>
    </div>
    ${products.some((p) => p.missing || p.variants.some((v) => v.missing)) ? `<small class="sales-note">${t.missing ? t.missing + ' đơn thiếu giá vốn. ' : ''}Dấu — nghĩa là chưa đủ dữ liệu tính giá vốn hoặc lãi cho mục này.</small>` : ''}
    <div class="sales-grid sales-head"><span>Sản phẩm</span><span>Gói bán</span><span>Doanh thu</span><span>Giá vốn</span><span>Lãi gộp</span></div>
    <div id="salesRows"></div>`
  }`
}

function productRow(product, total) {
  const { variants } = product
  const line = (row, label, extra = '') => `<div class="sales-grid">
    <div><b>${escapeText(row.name)}</b><small>${escapeText(label)} · ${row.orders} đơn</small>${extra}</div>
    <b data-field="Gói bán">${row.quantity}</b>
    <span data-field="Doanh thu">${money(row.revenue)}</span>
    <span data-field="Giá vốn">${row.missing ? '—' : money(row.cost)}</span>
    <b data-field="Lãi gộp" class="${profitClass(row.profit)}">${row.missing ? '—' : money(row.profit)}</b>
  </div>`
  const bar = `<div class="bar-track"><div style="width:${(product.quantity / total) * 100}%"></div></div>`
  const main = line(product, variants.length > 1 ? variants.length + ' gói khác nhau' : variants[0].term, bar)
  return `<article class="sales-product">${main}${
    variants.length > 1
      ? `<details><summary>Chi tiết từng gói</summary>${variants.map((v) => line(v, v.term)).join('')}</details>`
      : ''
  }</article>`
}

function exportSales({ date, totals }, products) {
  const values = (row) => [
    row.quantity,
    row.orders,
    row.revenue,
    row.cost ?? '',
    row.profit ?? '',
    row.missing,
  ]
  exportCsv('ProMart-san-pham-' + date + '.csv', [
    [
      'Ngày thanh toán (VN)',
      'Mã sản phẩm',
      'Sản phẩm',
      'Gói',
      'Số gói',
      'Số đơn',
      'Doanh thu (đ)',
      'Giá vốn (đ)',
      'Lãi gộp (đ)',
      'Đơn thiếu giá vốn',
    ],
    ...products.flatMap((p) => p.variants.map((v) => [date, v.id, v.name, v.term, ...values(v)])),
    [date, '', 'Tổng ngày', '', ...values(totals)],
  ])
}

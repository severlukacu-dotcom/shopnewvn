let livePeriod = 7
function livePanel() {
  if (data.role !== 'owner') return
  $('.metrics').insertAdjacentHTML(
    'beforebegin',
    `
 <section class="insights" aria-label="Số liệu trực tiếp">
 <div class="insights-head"><h3><span class="live-dot"></span>Hiệu quả bán hàng</h3><small id="syncNote">Đang cập nhật…</small>
 <button id="showSales">${icon('chart-no-axes-combined')}Thống kê sản phẩm</button>
 <select id="livePeriod" aria-label="Khoảng thời gian báo cáo"><option value="1">Hôm nay</option><option value="7">7 ngày qua</option><option value="30">30 ngày qua</option></select></div>
 <div id="liveContent"></div>
 <details><summary>Cách tính số liệu</summary><small>Giờ Việt Nam. Đang xem là số trình duyệt có trang hiển thị trong 60 giây gần đây. Lượt truy cập tính một lần mỗi trình duyệt mỗi ngày, từ khi bật thống kê. Tỷ lệ chuyển đổi là số lượt có đơn đã trả tiền chia số lượt truy cập. Không tính người tắt theo dõi. Doanh thu theo ngày thanh toán, không gồm nạp ví. Lãi gộp chỉ tính đơn đủ giá vốn, chưa trừ thưởng nạp, thuế và phí.</small></details>
 </section>
 ${data.site.maintenance ? '<button id="reopen" class="warning">Đang bảo trì · Mở lại cửa hàng</button>' : ''}`,
  )
  $('#showSales').onclick = () => productReport()
  if ($('#reopen')) $('#reopen').onclick = siteEditor
  $('#livePeriod').value = livePeriod
  $('#livePeriod').onchange = (e) => {
    livePeriod = +e.target.value
    refreshLive()
  }
  refreshLive()
}
async function refreshLive() {
  const panel = $('#liveContent'),
    stamp = $('#syncNote'),
    period = livePeriod
  if (!panel || document.hidden) return
  try {
    const { now, online, buckets, totals: t } = await api('admin/live?days=' + period)
    if (!panel.isConnected || period !== livePeriod) return
    const ratio = t.visits
      ? ((t.converted / t.visits) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '%'
      : '—'
    const kpi = (heading, value, sub) =>
      `<div><small>${heading}</small><strong>${value}</strong><small>${sub}</small></div>`
    const max = Math.max(1, ...buckets.map((a) => a.revenue))
    const label = (b) =>
      new Date(b.date).toLocaleDateString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: '2-digit',
      })
    const bar = (b, i) =>
      `<button type="button" data-bucket="${i}" title="${label(b)} · ${money(b.revenue)}" aria-label="Doanh thu ${label(b)} · ${money(b.revenue)}"><i style="height:${(100 * b.revenue) / max}%"></i></button>`
    panel.innerHTML = `<div class="live-stats">
   ${kpi('Đang xem', online, t.visits + ' lượt truy cập')}
   ${kpi('Doanh thu', money(t.revenue), t.orders + ' đơn đã trả')}
   ${kpi('Lãi gộp', t.missing && t.missing === t.orders ? 'Chưa rõ' : money(t.profit), (t.missing ? t.missing + ' đơn thiếu giá vốn · ' : '') + 'Đã thưởng nạp ' + money(t.bonus))}
   ${kpi('Chuyển đổi', ratio, t.converted + ' / ' + t.visits + ' lượt')}
  </div>
  <div class="live-chart"><div class="live-bars">${buckets.map(bar).join('')}</div><div class="row"><small>${label(buckets[0])}</small><b id="bucketSummary"></b><small>${period !== 1 ? 'Hôm nay' : ''}</small></div></div>`
    const showDay = (b) =>
      ($('#bucketSummary').textContent =
        label(b) + ' · ' + money(b.revenue) + ' · ' + b.orders + ' đơn · ' + b.visits + ' lượt')
    for (const el of panel.querySelectorAll('[data-bucket]'))
      el.onclick = el.onfocus = el.onmouseenter = () => showDay(buckets[el.dataset.bucket])
    showDay(buckets.at(-1))
    stamp.textContent = 'Cập nhật ' + new Date(now).toLocaleTimeString('vi-VN') + ' · mỗi 15 giây'
  } catch (e) {
    if (!panel.isConnected) return
    if (e.status === 401) {
      editor.close()
      auth()
      return
    }
    stamp.textContent = 'Chưa cập nhật được · đang thử lại'
  }
}
setInterval(refreshLive, 15000)
document.addEventListener('visibilitychange', refreshLive)

async function systemHealth() {
  adminModal(
    'Tình trạng hệ thống',
    `<div id="checks" role="status">Đang kiểm tra kết nối…</div>
 <small>Chỉ đọc trạng thái. Không tạo giao dịch, gửi email hay thay đổi dữ liệu thanh toán.</small>
 <button class="outline" id="probe" disabled>${icon('refresh-cw')}Kiểm tra lại</button>`,
  )
  const target = $('#checks'),
    button = $('#probe')
  try {
    const { time, items } = await api('admin/health')
    target.innerHTML =
      items
        .map(
          (x) =>
            `<div class="plan-row"><div class="row"><b>${escapeText(x.label)} · ${x.ms} ms</b>${badge(x.state === 'ok' ? 'paid' : x.state === 'idle' ? 'pending' : 'failed', x.state === 'ok' ? 'Phản hồi tốt' : x.state === 'idle' ? 'Chưa kiểm tra' : 'Cần kiểm tra')}</div><small>${escapeText(x.note)}</small></div>`,
        )
        .join('') + `<small>Kiểm tra lúc ${dateText(time)}</small>`
  } catch (e) {
    target.textContent =
      e.status === 429 ? e.message : 'Không thể lấy kết quả. Kiểm tra kết nối và phiên quản trị.'
  }
  button.disabled = false
  button.onclick = systemHealth
}
function campaignList() {
  adminModal(
    'Khuyến mãi nạp ví',
    `<button id="addCampaign" class="primary">${icon('plus')}Tạo chương trình</button><small>Nếu trùng lịch, khách nhận mức thưởng cao nhất. QR đã tạo giữ nguyên mức thưởng. Chỉ cộng khi payOS xác nhận.</small>
 ${data.campaigns.map((c, i) => `<button class="outline line-button" data-campaign="${i}"><span>${escapeText(c.name)} · +${c.percent}%<small>Từ ${money(c.minimum)} · Tối đa ${money(c.cap)} / lần</small><small>${!c.enabled ? 'Đã tắt' : c.ends <= Date.now() ? 'Đã kết thúc' : c.starts > Date.now() ? 'Sắp diễn ra' : 'Đang chạy'} · ${dateText(c.starts)} – ${dateText(c.ends)}</small></span>${icon('pencil')}</button>`).join('')}`,
  )
  $('#addCampaign').onclick = () => campaignEditor()
  for (const b of editor.querySelectorAll('[data-campaign]'))
    b.onclick = () => campaignEditor(data.campaigns[b.dataset.campaign])
}
function campaignEditor(c = {}) {
  edit(
    'Chương trình nạp ví',
    `
 ${adminField('Tên chương trình', 'name', c.name, 'text', 'required maxlength="60"')}
 ${adminField('Nạp tối thiểu (đ)', 'minimum', c.minimum, 'number', 'min="10000" max="10000000" required')}
 <div class="field-pair">${adminField('Thưởng (%)', 'percent', c.percent, 'number', 'required min="1" max="100"')}
 ${adminField('Tối đa mỗi lần (đ)', 'cap', c.cap, 'number', 'min="1" max="10000000" required')}</div>
 ${adminField('Bắt đầu', 'starts', localTime(c.starts || Date.now()), 'datetime-local', 'required')}
 ${adminField('Kết thúc', 'ends', localTime(c.ends || Date.now() + 604800000), 'datetime-local', 'required')}
 ${checkField('Kích hoạt theo lịch', 'enabled', c.enabled)}
 <small>Theo giờ trên thiết bị. Thưởng áp dụng cho mỗi lần nạp đủ điều kiện, không giới hạn số lần trong chương trình.</small>`,
    'Lưu chương trình',
    async (f) => {
      await api('admin/campaigns', {
        id: c.id,
        name: f.name,
        minimum: +f.minimum,
        percent: +f.percent,
        cap: +f.cap,
        starts: asTime(f.starts),
        ends: asTime(f.ends),
        enabled: !!f.enabled,
      })
      return 'Đã lưu khuyến mãi nạp ví.'
    },
  )
}
function siteEditor() {
  const s = data.site
  const labels = {
    hero: 'Banner',
    catalog: 'Sản phẩm',
    recent: 'Đã xem gần đây',
    shortcuts: 'Truy cập nhanh',
  }
  edit(
    'Bố cục, SEO & bảo trì',
    `
 <b>Thứ tự trên trang chủ</b>
 <div id="blocks">${s.sections.map((name) => `<div class="layout-item" data-block="${name}"><label class="switch"><input type="checkbox" ${name === 'catalog' ? 'disabled' : ''} ${s.hidden.includes(name) ? '' : 'checked'}>${labels[name]}</label><button type="button" aria-label="Đưa ${labels[name]} lên" data-move="-1">${icon('arrow-up')}</button><button type="button" aria-label="Đưa ${labels[name]} xuống" data-move="1">${icon('arrow-down')}</button></div>`).join('')}</div>
 <label>Số cột sản phẩm trên máy tính<select name="columns">${[2, 3, 4].map((n) => `<option ${n === s.columns ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
 <small>Bỏ dấu tích để ẩn một mục. Mục sản phẩm luôn hiển thị.</small>
 ${adminField('Tiêu đề trang chủ', 'title', s.title, 'text', 'required maxlength="100"')}
 <label>Mô tả tìm kiếm và chia sẻ<textarea name="description" rows="3" required maxlength="300">${escapeText(s.description)}</textarea></label>
 <label>Ảnh chia sẻ · 1200 × 630 px<input type="file" name="image" accept="image/png,image/jpeg,image/webp"></label>
 <div class="seo-preview"><img id="socialPreview" src="/chia-se.jpg?v=${s.updated}" alt="Xem trước ảnh chia sẻ"><div><small>${escapeText(location.host)}</small><b id="previewTitle"></b><small id="previewText"></small></div></div>
 ${s.share ? checkField('Dùng lại ảnh mặc định', 'clear', false) : ''}
 <div class="hint">${checkField('Bật chế độ bảo trì', 'maintenance', s.maintenance)}
 <small>Đóng trang bán hàng, dừng đơn và nạp ví mới. Tài khoản, hỗ trợ, giao dịch đã tạo và Admin vẫn hoạt động.</small></div>
 <label>Lời nhắn khi bảo trì<textarea name="message" rows="2" required maxlength="400">${escapeText(s.message)}</textarea></label>`,
    'Lưu cấu hình',
    async (f) => {
      let image
      try {
        image = f.image?.size ? await resizeUpload(f.image, 1600) : f.clear ? '' : undefined
      } catch {
        throw Object.assign(new Error('Chọn ảnh PNG, JPG hoặc WebP dưới 8 MB.'), { status: 400 })
      }
      const sections = [],
        hidden = []
      for (const el of editor.querySelectorAll('[data-block]')) {
        sections.push(el.dataset.block)
        if (!el.querySelector('input').checked) hidden.push(el.dataset.block)
      }
      await api('admin/site', {
        ...s,
        title: f.title,
        description: f.description,
        message: f.message,
        shareImage: image,
        sections,
        hidden,
        columns: +f.columns,
        maintenance: !!f.maintenance,
      })
      return f.maintenance ? 'Cửa hàng đang bảo trì.' : 'Đã lưu trang chủ.'
    },
  )
  const form = editor.querySelector('form')
  const preview = () => {
    $('#previewTitle').textContent = form.elements.title.value
    $('#previewText').textContent = form.elements.description.value
  }
  form.oninput = preview
  preview()
  form.elements.image.onchange = async (e) => {
    const img = $('#socialPreview')
    try {
      img.src = (await resizeUpload(e.target.files[0], 1200)) || img.src
    } catch (err) {
      showError(err)
    }
  }
  for (const b of editor.querySelectorAll('[data-move]'))
    b.onclick = () => {
      const row = b.parentNode
      if (b.dataset.move === '1') row.nextElementSibling?.after(row)
      else row.previousElementSibling?.before(row)
    }
}

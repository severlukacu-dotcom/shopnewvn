function supplierField(id = '') {
  if (data.role !== 'owner') return ''
  return `<label>Nhà cung cấp<select name="supplier"><option value="">Chưa liên kết</option>${data.suppliers
    .filter((v) => v.active || id === v.id)
    .map(
      (v) =>
        `<option value="${v.id}" ${v.id === id ? 'selected' : ''}>${escapeText(v.name)}${v.active ? '' : ' · Ngừng nhập'}</option>`,
    )
    .join('')}</select></label>`
}
function supplierName(id) {
  return data.suppliers.find((v) => v.id === id)?.name || 'Chưa liên kết'
}
function supplierList() {
  adminModal(
    'Nguồn hàng',
    `<button class="primary" id="newSupplier">${icon('plus')} Thêm nhà cung cấp</button>
 <button id="stockHistory" class="outline">${icon('history')}Lịch sử nhập và giá vốn</button>
 <small>Chọn nhà cung cấp khi sửa sản phẩm hoặc nhập Excel. Ngừng nhập vẫn giữ hồ sơ và lịch sử.</small>
 ${data.suppliers
   .map((s, i) => {
     const items = data.products.filter((x) => x.supplier === s.id)
     return `<div class="plan-row"><div class="row"><b>${escapeText(s.name)}</b><button class="outline" data-vendor="${i}">Sửa</button></div>
 <small>${s.active ? 'Đang hợp tác' : 'Ngừng nhập'} · ${escapeText(s.contact)}</small><p>${escapeText(s.note)}</p>
 ${items.map((p) => `<button class="line-button" data-sku="${p.id}">${escapeText(p.name)} · ${planTerm.label(p)} · ${p.cost == null ? 'Thiếu vốn' : money(p.cost)}${icon('chevron-right')}</button>`).join('') || '<small>Chưa gắn sản phẩm.</small>'}</div>`
   })
   .join('')}`,
  )
  $('#newSupplier').onclick = () => supplierEditor()
  $('#stockHistory').onclick = async () => {
    const rows = await api('admin/purchases')
    adminModal(
      'Lịch sử nhập và giá vốn',
      `<small>250 lần nhập hoặc thay đổi giá vốn, nguồn cấp gần nhất từ khi bật theo dõi. Giá vốn mới áp dụng cho đơn tạo sau khi lưu.</small>${
        rows
          .map((r) => {
            const item = data.products.find((x) => x.id === r.product)
            return `<div class="plan-row"><b>#${r.product} · ${escapeText(item?.name || 'Sản phẩm')}</b><p>${escapeText(supplierName(r.supplier))} · ${r.quantity ? '+' + r.quantity + ' gói' : 'Cập nhật'} · ${r.cost == null ? 'Chưa có giá' : money(r.cost) + '/gói'}</p><small>${dateText(r.created)} · ${escapeText(r.actor)}</small></div>`
          })
          .join('') || '<p>Chưa có dữ liệu.</p>'
      }`,
    )
  }
  for (const b of editor.querySelectorAll('[data-vendor]'))
    b.onclick = () => supplierEditor(data.suppliers[b.dataset.vendor])
  for (const b of editor.querySelectorAll('[data-sku]'))
    b.onclick = () => editProduct(data.products.find((p) => p.id === +b.dataset.sku))
}
function supplierEditor(v = {}) {
  edit(
    v.id ? 'Sửa nhà cung cấp' : 'Thêm nhà cung cấp',
    `
 ${adminField('Tên nhà cung cấp', 'name', v.name, 'text', 'maxlength="80" required')}
 ${adminField('Liên hệ', 'contact', v.contact, 'text', 'maxlength="180"')}
 <label>Ghi chú nội bộ<textarea name="note" maxlength="500">${escapeText(v.note || '')}</textarea></label>
 ${checkField('Cho phép nhập hàng', 'active', v.active ?? true)}`,
    'Lưu hồ sơ',
    async (f) => {
      await api('admin/suppliers', { ...f, id: v.id, version: v.version, active: !!f.active })
      return 'Đã lưu nhà cung cấp.'
    },
  )
}
const excelHeaders = [
  'ID',
  'Tên sản phẩm',
  'Danh mục',
  'Tháng',
  'Giá bán',
  'Giá nhập',
  'Số lượng',
  'Mô tả',
  'Nguồn cấp',
  'Giấy phép',
  'Biểu tượng',
  'Mã giao',
]
function confirmRestock(entries) {
  const dialog = document.createElement('dialog')
  dialog.id = 'reimportDialog'
  dialog.setAttribute('aria-labelledby', 'reimportTitle')
  const products = new Map(data.products.map((p) => [p.id, p]))
  const list = entries
    .map(({ product, line, sheetRow, code }) => {
      const p = products.get(product)
      const label = p ? p.name + ' · ' + planTerm.label(p) : 'Sản phẩm #' + product
      const where = (sheetRow ? 'Hàng Excel ' + sheetRow + ' · ' : '') + 'Dòng mã ' + line
      return `<li><b>${escapeText(label)}</b><span>${escapeText(where)} · Đơn #${escapeText(code)}</span></li>`
    })
    .join('')
  dialog.innerHTML = `<section>
    <h2 id="reimportTitle">Nhập lại hàng đã giao?</h2>
    <p>Kiểm tra ${entries.length} dòng đã giao trước khi lưu cả lô.</p>
    <ul tabindex="0" aria-label="Các dòng đã giao">${list}</ul>
    <p class="restock-warning"><strong>Đơn cũ vẫn xem được nội dung đã nhận.</strong> Chỉ nhập lại hàng mua thử hoặc mã được phép dùng nhiều lần. Không nhập lại mã đã kích hoạt hoặc tài khoản riêng của khách.</p>
    <label class="switch"><input type="checkbox" id="allowReimport">Tôi đã kiểm tra và có thể giao lại các dòng này.</label>
    <div class="save-row"><button class="outline" id="cancelReimport" autofocus>Quay lại</button>
      <button class="primary" id="confirmReimport" disabled>Nhập lại ${entries.length} dòng</button></div>
  </section>`
  document.body.append(dialog)
  const check = $('#allowReimport'),
    confirm = $('#confirmReimport')
  check.onchange = () => (confirm.disabled = !check.checked)
  confirm.onclick = () => {
    if (check.checked) dialog.close('yes')
  }
  $('#cancelReimport').onclick = () => dialog.close()
  return new Promise((resolve) => {
    dialog.onclose = () => {
      dialog.remove()
      resolve(dialog.returnValue === 'yes')
    }
    dialog.showModal()
  })
}

async function saveStock(path, payload) {
  const form = editor.querySelector('form, #commitExcel')
  try {
    return await api(path, payload)
  } catch (err) {
    if (err.status !== 409 || !err.reimport?.token || !editor.open || !editor.contains(form)) throw err
    if (!(await confirmRestock(err.reimport.entries)) || !editor.open || !editor.contains(form))
      throw Object.assign(Error('Đã hủy nhập lại. Chưa lưu thay đổi.'), { status: 409 })
    return api(path, { ...payload, reimportToken: err.reimport.token })
  }
}

function importSheet() {
  adminModal(
    'Nhập kho từ Excel',
    `
 <a class="outline" download href="/ProMart-nhap-kho.xlsx">${icon('download')}Tải mẫu Excel</a>
 <small>Tối đa 100 dòng ở trang tính đầu, định dạng .xlsx dưới 1 MB. Để tạo gói chỉ theo ngày, điền cột Ngày và để trống cột Tháng. Vẫn dùng được mẫu cũ. Không nhập công thức. Sản phẩm mới được ẩn, chờ duyệt quyền phân phối.</small>
 <details class="admin-fold"><summary>Cộng kho sản phẩm có sẵn</summary><small>Chỉ nhập ID, số lượng, giá nhập mới (nếu đổi) và mã giao cho kho tự động. Mỗi mã một dòng trong cùng ô. Nếu có mã đã giao, chủ shop cần xác nhận trước khi nhập lại. Nếu bỏ qua nhà cung cấp, kho cũ giữ nguyên nguồn. Giá nhập là giá vốn cho mỗi gói, áp dụng cho đơn mới.</small>
 ${data.products.map((p) => `<small>#${p.id} · ${escapeText(p.name)} · ${planTerm.label(p)} · Còn ${p.stock}</small>`).join('')}</details>
 ${supplierField()}
 <label>Chọn tệp Excel<input type="file" id="xlsx" accept=".xlsx"></label>
 <div id="importInfo" aria-live="polite"></div><small role="alert" class="error"></small>
 <button class="primary" id="commitExcel" disabled>Nhập kho</button>`,
  )
  let rows = [],
    batch
  const file = $('#xlsx'),
    output = $('#importInfo'),
    button = $('#commitExcel'),
    warn = editor.querySelector('.error'),
    source = editor.querySelector('[name=supplier]')
  file.onchange = async () => {
    rows = []
    button.disabled = true
    warn.textContent = output.textContent = ''
    const selected = file.files[0]
    if (!selected) return
    file.disabled = true
    try {
      if (selected.size > 1024 * 1024 || !selected.name.toLowerCase().endsWith('.xlsx'))
        throw Error('Chọn đúng tệp .xlsx dưới 1 MB.')
      let sheets
      try {
        sheets = await readXlsxFile(selected, { worker: false })
      } catch {
        throw Error('Không đọc được Excel. Hãy lưu lại theo mẫu .xlsx, không đặt mật khẩu.')
      }
      const [header, ...body] = sheets[0]?.data || sheets[0]?.rows || sheets
      if (
        !Array.isArray(header) ||
        !excelHeaders.every((h, i) => header[i] === h) ||
        (header[12] != null && header[12] !== 'Ngày')
      )
        throw Error('Giữ nguyên tên và thứ tự các cột theo tệp mẫu.')
      if (!body.length || body.length > 100) throw Error('Cần 1–100 dòng dữ liệu.')
      const table = []
      for (const [index, cells] of body.entries()) {
        if (cells.every((v) => v == null || v === '')) continue
        const [id, name, category, months, price, cost, quantity, desc, src, license, logo, units, days] =
          cells
        const p = id == null ? null : data.products.find((p) => p.id === id)
        const invalid = (msg) => {
          throw Error('Dòng ' + (index + 2) + ' · ' + msg)
        }
        if (id != null && !p) invalid('Không tìm thấy ID sản phẩm.')
        if (!Number.isInteger(quantity) || quantity < (p ? 1 : 0) || quantity > 1000000)
          invalid('Số lượng không hợp lệ.')
        if (days != null && header[12] !== 'Ngày') invalid('Cột M cần có tiêu đề Ngày.')
        const term = { months: months ?? 0, days: days ?? 0 }
        if (p && [name, category, months, days, price, desc, src, license, logo].some((v) => v != null))
          invalid('Cộng kho chỉ điền ID, số lượng, giá nhập và mã giao nếu có.')
        if (
          !p &&
          (!name ||
            !desc ||
            !data.categories.includes(category) ||
            !Number.isInteger(price) ||
            price < 2000 ||
            !planTerm.valid(term))
        )
          invalid('Kiểm tra tên, danh mục, thời hạn, mô tả và giá bán.')
        if (cost != null && (!Number.isInteger(cost) || cost < 0))
          invalid('Giá nhập phải là số nguyên không âm.')
        if (units != null && typeof units !== 'string') invalid('Định dạng cột mã giao là văn bản.')
        const count = units?.split(/\r?\n/).filter((s) => s.trim()).length || 0
        if ((p && (p.delivery === 'auto') !== !!count) || (count && count !== quantity))
          invalid('Kiểm tra số lượng và mã giao.')
        rows.push({
          sheetRow: index + 2,
          id,
          name,
          category,
          ...(p ? {} : term),
          price,
          cost,
          quantity,
          desc,
          source: src,
          license,
          logo,
          units: units || '',
          version: p?.version,
        })
        table.push(
          `<div class="plan-row"><b>${p ? 'Cộng kho #' + id : 'Tạo mới'} · ${escapeText(p?.name || name)} · ${planTerm.label(p || term)}</b><small>+${quantity} gói · ${cost == null ? 'Không đổi giá vốn' : money(cost) + '/gói'} · ${count ? 'Tự động' : 'Thủ công'}</small></div>`,
        )
      }
      if (!rows.length) throw Error('Chưa có dòng sản phẩm.')
      if (new Blob([JSON.stringify(rows)]).size > 2000000)
        throw Error('Dữ liệu sau khi đọc quá lớn, hãy chia lô nhỏ hơn.')
      batch = crypto.randomUUID()
      output.innerHTML = '<b>Xem trước ' + rows.length + ' dòng</b>' + table.join('')
      button.disabled = false
      button.textContent = 'Xác nhận nhập ' + rows.length + ' dòng'
    } catch (err) {
      warn.textContent = err.message
    } finally {
      file.disabled = false
    }
  }
  button.onclick = async () => {
    button.disabled = file.disabled = source.disabled = true
    warn.textContent = ''
    try {
      await saveStock('admin/import', {
        batch,
        rows: rows.map((r) => ({ ...r, supplier: source.value || null })),
      })
      editor.close()
      await dashboard()
      notify('Đã nhập ' + rows.length + ' dòng sản phẩm.')
    } catch (err) {
      warn.textContent = err.status ? err.message : 'Mất kết nối. Tải lại kho để kiểm tra trước khi thử lại.'
    } finally {
      button.disabled = file.disabled = source.disabled = false
    }
  }
}

function specEditorMarkup() {
  return `<div class="spec-panel">
    <div class="row"><b>${icon('file-up')} Mô tả từ tệp</b><button type="button" class="outline" id="newSpec">Tạo bảng</button></div>
    <label class="spec-file">${icon('upload')}<span>Chọn tệp mô tả<small>TXT, CSV, TSV, Excel (.xlsx) hoặc PDF</small></span>
    <input type="file" id="specFile" accept=".txt,.csv,.tsv,.xlsx,.pdf" aria-label="Chọn tệp mô tả"></label>
    <small>TXT có thể là đoạn văn hoặc bảng dùng dấu |. Excel, CSV và TSV gồm hai cột Tính năng và Mô tả. Tối đa 60 dòng, 1 MB. PDF tối đa 5 trang, 8 MB. Tải mẫu <a href="/Mau-tinh-nang.xlsx" download>Excel</a> · <a href="/Mau-tinh-nang.txt" download>TXT</a></small>
    <small id="specStatus" role="status"></small>
    <div id="specTools" hidden><button type="button" class="outline" id="editSpec">Sửa nội dung</button><button type="button" class="outline" id="removeSpec">Gỡ mô tả</button></div>
    <div id="specFields" hidden></div>
    <div id="specPreview" hidden></div>
    <small>Nội dung được công khai sau khi lưu. Không tải lên mật khẩu, mã kích hoạt hoặc thông tin riêng tư.</small>
  </div>`
}
function specRows(rows) {
  const pairs = rows
    .map((row) => Array.from(row, (cell) => String(cell ?? '').trim()))
    .filter((row) => row.some(Boolean))
  const header = pairs[0]?.map(normalizeSearch)
  if (
    ['tinh nang', 'chuc nang', 'feature'].includes(header?.[0]) &&
    ['mo ta', 'chi tiet', 'description'].includes(header[1]) &&
    header.length === 2
  )
    pairs.shift()
  if (!pairs.length || pairs.length > 60) throw Error('Cần từ 1 đến 60 dòng tính năng.')
  for (const [index, row] of pairs.entries()) {
    if (row.length !== 2 || !row[0] || !row[1])
      throw Error('Dòng dữ liệu ' + (index + 1) + ' cần đủ hai cột Tính năng và Mô tả.')
    if (row[0].length > 150 || row[1].length > 2000)
      throw Error(
        'Dòng dữ liệu ' + (index + 1) + ' vượt giới hạn 150 ký tự cho tên hoặc 2.000 ký tự cho mô tả.',
      )
  }
  return { kind: 'table', rows: pairs }
}
async function specPDF(file, progress) {
  const pdfjs = await import('/pdf/pdf.min.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf/pdf.worker.min.mjs'
  const job = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWasm: false,
    useSystemFonts: true,
    wasmUrl: '/pdf/wasm/',
    cMapUrl: '/pdf/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdf/standard_fonts/',
    enableXfa: false,
    stopAtErrors: true,
    maxImageSize: 16000000,
    canvasMaxAreaInBytes: 32000000,
  })
  const pages = []
  let bytes = 0
  try {
    const pdf = await job.promise
    if (!pdf.numPages || pdf.numPages > 5) throw Error('Chọn PDF từ 1 đến 5 trang.')
    for (let i = 1; i <= pdf.numPages; i++) {
      progress('Đang xử lý trang ' + i + ' / ' + pdf.numPages + '…')
      const page = await pdf.getPage(i)
      const { width, height } = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 1800 / Math.max(width, height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({
        canvas,
        viewport,
        annotationMode: pdfjs.AnnotationMode.DISABLE,
        background: '#ffffff',
      }).promise
      let source = canvas.toDataURL('image/webp', 0.93)
      if (!source.startsWith('data:image/webp;') || source.length > 1400000)
        source = canvas.toDataURL('image/jpeg', 0.85)
      canvas.width = canvas.height = 1
      page.cleanup()
      bytes += source.length
      if (source.length > 1500000 || bytes > 3000000)
        throw Error('PDF có nhiều hình ảnh. Hãy giảm dung lượng hoặc tách trang.')
      pages.push(source)
    }
    return { kind: 'pages', pages }
  } finally {
    await job.destroy()
  }
}
async function parseSpecFile(file, progress) {
  const type = file.name.split('.').at(-1).toLowerCase()
  if (!file.size) throw Error('Tệp trống.')
  if (type === 'pdf') {
    if (file.size > 8 * 1024 * 1024) throw Error('Chọn PDF không quá 8 MB.')
    try {
      return await specPDF(file, progress)
    } catch (e) {
      if (e.message?.startsWith('Chọn PDF') || e.message?.startsWith('PDF có')) throw e
      throw Error('Không đọc được PDF. Kiểm tra tệp, bỏ mật khẩu và dùng trình duyệt mới.')
    }
  }
  if (file.size > 1024 * 1024) throw Error('Tệp văn bản hoặc Excel tối đa 1 MB.')
  if (type === 'xlsx') {
    let sheets
    try {
      sheets = await readXlsxFile(file, { worker: false })
    } catch {
      throw Error('Không đọc được tệp Excel. Hãy dùng mẫu .xlsx và bỏ mật khẩu.')
    }
    return specRows(sheets[0]?.data || sheets[0]?.rows || sheets)
  }
  if (!['txt', 'csv', 'tsv'].includes(type)) throw Error('Hỗ trợ TXT, CSV, TSV, XLSX và PDF.')
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true })
      .decode(await file.arrayBuffer())
      .replace(/\r\n?/g, '\n')
      .trim()
  } catch {
    throw Error('Lưu tệp với bảng mã UTF-8 rồi thử lại.')
  }
  if (!text || text.includes('\0')) throw Error('Không tìm thấy nội dung văn bản hợp lệ.')
  const lines = text.split('\n').filter((line) => line.trim())
  const delimiter =
    type === 'tsv'
      ? '\t'
      : type === 'csv'
        ? ''
        : ['\t', '|'].find((d) => lines.every((line) => line.includes(d)))
  if (delimiter === undefined) {
    if (text.length > 30000) throw Error('Mô tả không được quá 30.000 ký tự.')
    return { kind: 'text', text }
  }
  const parsed = Papa.parse(text, {
    preview: 62,
    delimiter,
    delimitersToGuess: [',', ';', '\t', '|'],
    skipEmptyLines: 'greedy',
  })
  if (parsed.errors.length) throw Error('Không đọc được bảng. Kiểm tra dấu phân cách và dấu ngoặc kép.')
  return specRows(parsed.data)
}
function bindSpecEditor(form, p, kind) {
  const get = (id) => form.querySelector('#' + id)
  const status = get('specStatus'),
    input = get('specFile'),
    fields = get('specFields'),
    preview = get('specPreview')
  const edit = get('editSpec'),
    create = get('newSpec'),
    remove = get('removeSpec')
  const save = form.querySelector('[type=submit]'),
    summary = form.elements.desc
  let value,
    editing = false,
    busy = false,
    original
  function note(message, error = false) {
    status.textContent = message
    status.classList.toggle('error-text', error)
  }
  function update(next, message) {
    value = next
    editing = false
    fields.hidden = true
    fields.replaceChildren()
    edit.textContent = 'Sửa nội dung'
    edit.hidden = next?.kind === 'pages'
    get('specTools').hidden = !next
    summary.required = !next
    note(message)
    showSpec(preview, next)
  }
  function row(pair) {
    const item = document.createElement('div')
    item.className = 'spec-edit-row'
    item.innerHTML =
      '<label>Tính năng<input maxlength="150" required></label><label>Mô tả<textarea rows="3" required maxlength="2000"></textarea></label><button type="button" aria-label="Xóa dòng">×</button>'
    item.querySelector('input').value = pair[0]
    item.querySelector('textarea').value = pair[1]
    item.querySelector('button').onclick = () => {
      if (fields.querySelectorAll('.spec-edit-row').length === 1)
        return note('Bấm Gỡ mô tả để xóa toàn bộ bảng.', true)
      item.remove()
    }
    fields.insertBefore(item, fields.lastElementChild)
  }
  function read() {
    if (busy) throw Error('Vui lòng chờ đọc tệp.')
    if (!editing) return value
    if (value.kind === 'text') {
      const text = fields.querySelector('textarea').value.trim()
      if (!text) throw Error('Nhập nội dung mô tả hoặc bấm Gỡ mô tả.')
      return { kind: 'text', text }
    }
    return specRows(
      [...fields.querySelectorAll('.spec-edit-row')].map((item) => [
        item.querySelector('input').value,
        item.querySelector('textarea').value,
      ]),
    )
  }
  function start() {
    editing = true
    preview.hidden = true
    fields.hidden = false
    edit.textContent = 'Xem trước'
    note('Chỉnh nội dung rồi bấm Xem trước hoặc lưu sản phẩm.')
    if (value.kind === 'text') {
      fields.innerHTML =
        '<label>Mô tả chi tiết<textarea required rows="8" maxlength="30000"></textarea></label>'
      fields.querySelector('textarea').value = value.text
    } else {
      fields.innerHTML = '<button class="outline" type="button">Thêm dòng</button>'
      fields.lastElementChild.onclick = () => {
        if (fields.querySelectorAll('.spec-edit-row').length >= 60)
          return note('Mỗi bảng tối đa 60 dòng.', true)
        row(['', ''])
        fields.lastElementChild.previousElementSibling.querySelector('input').focus()
      }
      for (const pair of value.rows) row(pair)
    }
  }
  edit.onclick = () => {
    if (!editing) return start()
    try {
      update(read(), 'Xem trước nội dung khách sẽ thấy.')
    } catch (e) {
      note(e.message, true)
    }
  }
  create.onclick = () => {
    if (value && !confirm('Thay nội dung hiện tại bằng bảng mới?')) return
    update({ kind: 'table', rows: [['', '']] }, '')
    start()
  }
  remove.onclick = () => update(null, 'Đã gỡ khỏi bản chỉnh sửa. Lưu sản phẩm để áp dụng.')
  async function load(task, description) {
    busy = true
    for (const node of [save, input, edit, create, remove]) node.disabled = true
    note('Đang đọc nội dung…')
    try {
      const next = await task()
      if (form.isConnected)
        update(
          next,
          description + (next?.kind === 'pages' ? ' · PDF hiển thị dưới dạng ảnh, có thể phóng to.' : ''),
        )
    } catch (e) {
      note(e.message + (value ? ' Nội dung trước vẫn được giữ.' : ''), true)
    } finally {
      busy = false
      for (const node of [save, input, edit, create, remove]) node.disabled = false
    }
  }
  input.onchange = () => {
    const file = input.files[0]
    input.value = ''
    if (!file || (value && !confirm('Thay nội dung hiện tại bằng tệp mới?'))) return
    load(() => parseSpecFile(file, note), file.name)
  }
  if (kind)
    load(async () => {
      original = (await api('admin/products/' + p.id)).spec
      return original
    }, 'Mô tả đã lưu')
  return () => {
    try {
      const spec = read()
      return spec === original ? undefined : spec
    } catch (e) {
      throw Object.assign(e, { status: 400 })
    }
  }
}

// Shared, inert rendering for the Admin preview and the public product page.
function showSpec(root, spec) {
  root.replaceChildren()
  root.hidden = !spec
  if (!spec) return
  const section = document.createElement('section')
  section.className = 'spec-card'
  const heading = document.createElement('h3')
  heading.textContent = spec.kind === 'text' ? 'Mô tả chi tiết' : 'Tính năng sản phẩm'
  section.append(heading)
  root.append(section)
  function toggle(label, change) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'spec-toggle'
    let open = false
    function render() {
      b.setAttribute('aria-expanded', String(open))
      b.textContent = open ? 'Thu gọn' : label
      change(open)
    }
    b.onclick = () => {
      open = !open
      render()
      if (!open) section.scrollIntoView({ block: 'nearest' })
    }
    render()
    section.append(b)
  }
  if (spec.kind === 'table') {
    const table = document.createElement('table')
    table.innerHTML = '<thead><tr><th scope="col">Tính năng</th><th scope="col">Mô tả</th></tr></thead>'
    const body = table.createTBody()
    for (const [name, value] of spec.rows) {
      const tr = body.insertRow(),
        th = document.createElement('th')
      th.scope = 'row'
      th.textContent = name
      tr.append(th)
      tr.insertCell().textContent = value
    }
    section.append(table)
    if (body.rows.length > 4)
      toggle('Xem đủ ' + body.rows.length + ' tính năng', (open) => {
        for (const row of body.rows) row.hidden = !open && row.sectionRowIndex >= 3
      })
  } else if (spec.kind === 'text') {
    const p = document.createElement('p')
    p.textContent = spec.text
    section.append(p)
    if (spec.text.length > 450 || spec.text.split('\n').length > 8)
      toggle('Đọc toàn bộ mô tả', (open) => p.classList.toggle('spec-excerpt', !open))
  } else if (spec.kind === 'pages') {
    let page = 0
    const frame = document.createElement('div'),
      img = new Image(),
      nav = document.createElement('div')
    frame.className = 'spec-page'
    frame.tabIndex = 0
    frame.append(img)
    nav.className = 'spec-nav'
    nav.innerHTML =
      '<button type="button" aria-label="Trang trước">‹</button><span aria-live="polite"></span><button type="button" aria-label="Trang sau">›</button><button type="button" aria-pressed="false">Phóng to</button>'
    const [prev, label, next, zoom] = nav.children
    function scale(value) {
      frame.classList.toggle('magnify', value)
      zoom.setAttribute('aria-pressed', String(value))
      zoom.textContent = value ? 'Thu nhỏ' : 'Phóng to'
      frame.scrollTo(0, 0)
    }
    function draw() {
      img.src = spec.pages[page]
      img.alt = 'Bảng tính năng trang ' + (page + 1)
      label.textContent = 'Trang ' + (page + 1) + ' / ' + spec.pages.length
      prev.disabled = page === 0
      next.disabled = page === spec.pages.length - 1
      prev.hidden = next.hidden = spec.pages.length === 1
      scale(false)
    }
    prev.onclick = () => {
      if (page > 0) page--
      draw()
    }
    next.onclick = () => {
      if (page + 1 < spec.pages.length) page++
      draw()
    }
    zoom.onclick = img.onclick = () => scale(!frame.classList.contains('magnify'))
    section.append(nav, frame)
    draw()
  }
}

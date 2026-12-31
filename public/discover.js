// Fuzzy match a single omitted, inserted, swapped or mistyped character.
function nearWord(a, b) {
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false
  if (a.length > b.length) return nearWord(b, a)
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length !== b.length) return a.slice(i) === b.slice(i + 1)
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  )
}
function searchScore(p, q) {
  if (!q) return 1
  const name = normalizeSearch(p.name)
  if (name.startsWith(q)) return 100
  if (name.includes(q)) return 90
  const extra = normalizeSearch(
    [p.category, p.logo, planTerm.label(p), p.desc, p.delivery === 'auto' ? 'tự động' : 'email'].join(' '),
  )
  if ((name + ' ' + extra).replace(/\s/g, '').includes(q.replace(/\s/g, ''))) return 75
  let score = 0
  const words = name.split(/[^a-z0-9]+/)
  for (const part of q.split(/\s+/)) {
    if (name.includes(part)) score += 5
    else if (extra.includes(part)) score += 2
    else if (words.some((w) => nearWord(part, w))) score++
    else return 0
  }
  return Math.min(score, 70)
}
function bindSuggestions() {
  const input = $('#query'),
    list = $('#matches')
  let cursor = -1
  const hide = () => {
    cursor = -1
    list.hidden = true
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }
  function refresh() {
    hide()
    const q = normalizeSearch(input.value)
    if (!q) return
    const options = shop.products
      .map((p) => ({ p, score: searchScore(p, q) }))
      .filter((o) => o.score)
      .sort((a, b) => b.score - a.score || b.p.sold - a.p.sold)
      .slice(0, 5)
    list.innerHTML =
      options
        .map(
          ({ p }, i) =>
            `<button type="button" id="match${i}" role="option" tabindex="-1" aria-selected="false" data-do="detail" data-id="${p.id}"><span class="mini" style="background:${palette(p).split(',')[0]}">${productIcon(p)}</span><span>${escapeText(p.name)}<small>${planTerm.label(p)} · ${stockText(p)}</small></span><b>${listedPrice(p)}</b></button>`,
        )
        .join('') || '<small>Chưa tìm thấy gói. Thử từ khóa ngắn hơn.</small>'
    input.setAttribute('aria-expanded', 'true')
    list.hidden = false
    paint()
  }
  input.oninput = () => {
    render()
    refresh()
  }
  input.onfocus = refresh
  input.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault()
      hide()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (cursor >= 0) list.children[cursor].click()
      else $('#catalog').scrollIntoView()
      hide()
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    if (list.hidden) refresh()
    const nodes = list.querySelectorAll('button')
    if (!nodes.length) return
    cursor =
      cursor < 0
        ? e.key === 'ArrowDown'
          ? 0
          : nodes.length - 1
        : (cursor + nodes.length + (e.key === 'ArrowDown' ? 1 : -1)) % nodes.length
    nodes.forEach((node, i) => node.setAttribute('aria-selected', String(i === cursor)))
    input.setAttribute('aria-activedescendant', nodes[cursor].id)
    nodes[cursor].scrollIntoView({ block: 'nearest' })
  }
  list.onmousedown = (e) => e.preventDefault()
  list.onclick = hide
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.product-search')) hide()
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') hide()
  })
}
async function loadGallery(p) {
  const gallery = $('#mediaGallery'),
    area = $('#productVideo')
  const { images, video, spec } = await api('media/' + p.id)
  if (!gallery.isConnected) return
  const panel = $('#productSpec')
  showSpec(panel, spec)
  if (spec) {
    const jump = $('#specJump')
    jump.hidden = false
    jump.textContent =
      (spec.kind === 'table' ? 'Xem ' + spec.rows.length + ' tính năng' : 'Xem mô tả chi tiết') + ' ↓'
    jump.onclick = () => {
      const expand = panel.querySelector('.spec-toggle[aria-expanded="false"]')
      if (expand) expand.click()
      panel.tabIndex = -1
      panel.focus({ preventScroll: true })
      panel.scrollIntoView({ block: 'start' })
    }
  }
  if (images.length) {
    gallery.innerHTML = `<img class="gallery-main" src="${images[0]}" alt="${escapeText(p.name)}"><div class="thumbs">${images.length > 1 ? images.map((url, i) => `<button aria-label="Ảnh ${i + 1}" aria-pressed="${i === 0}"><img src="${url}" alt=""></button>`).join('') : ''}</div>`
    for (const node of gallery.querySelectorAll('button'))
      node.onclick = () => {
        gallery.querySelector('.gallery-main').src = node.querySelector('img').src
        for (const b of gallery.querySelectorAll('button')) b.setAttribute('aria-pressed', String(node === b))
      }
  }
  area.innerHTML = `<details class="ratings"><summary>${video ? 'Video sản phẩm' : 'Video hướng dẫn mua hàng'}</summary><video controls playsinline preload="none" ${video ? '' : 'poster="/media/mua-hang.jpg"'} src="${escapeText(video || '/media/mua-hang.mp4')}">${video ? '' : '<track kind="captions" srclang="vi" label="Tiếng Việt" src="/media/mua-hang.vtt">'}</video><small hidden>Không phát được video. <a href="/huong-dan">Xem hướng dẫn mua hàng</a></small></details>`
  const player = area.querySelector('video')
  player.onerror = () => (area.querySelector('small').hidden = false)
  area.firstChild.ontoggle = () => {
    if (!area.firstChild.open) player.pause()
  }
}
async function watchProduct(id) {
  if (!shop.email) return login(() => watchProduct(id))
  const member = await api('member')
  if (!member.verified) return otpForm('verify', () => watchProduct(id))
  const enabled = !member.watches.includes(+id)
  if (!enabled && !confirm('Bạn muốn hủy email báo hàng của sản phẩm này?')) return
  await api('watch', { product: +id, enabled })
  show(
    enabled ? 'Đã đăng ký báo hàng' : 'Đã hủy theo dõi',
    `<p>${enabled ? 'Shop sẽ gửi một email tới ' + escapeText(shop.email) + ' khi gói có thể mua trở lại.' : 'Bạn sẽ không nhận email cho gói này.'}</p><a class="outline" href="/tai-khoan#thong-bao">Quản lý thông báo</a>`,
  )
}

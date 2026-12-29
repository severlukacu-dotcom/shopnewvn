// One random identifier per browser and Vietnam calendar day. Never attach account data.
function visitKey() {
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl || !crypto.randomUUID) return
  try {
    const day = Math.floor((Date.now() + (shop.offset || 0) + 25200000) / 86400000)
    const [saved, key] = (localStorage.getItem('pmVisit') || '').split('/')
    if (+saved === day && key) return key
    const id = crypto.randomUUID()
    localStorage.setItem('pmVisit', day + '/' + id)
    return id
  } catch {
    return
  }
}
function startVisits() {
  const pulse = () => {
    if (document.hidden || shop.maintenance) return
    const visit = visitKey()
    if (visit) api('visit', { visit }).catch(() => {})
  }
  pulse()
  setInterval(pulse, 25000)
  document.addEventListener('visibilitychange', pulse)
}
function storeLayout() {
  const node = $('#store')
  if (!node.dataset.sections) return
  const sections = {
    hero: $('.hero'),
    catalog: $('#catalog'),
    shortcuts: $('.shortcuts'),
    recent: $('.recent'),
  }
  const hidden = node.dataset.off.split(',')
  for (const name of node.dataset.sections.split(',')) {
    const target = sections[name]
    target.classList.toggle('layout-off', hidden.includes(name))
    node.append(target)
  }
}
function giftText(g) {
  return (
    'Mã ' +
    g.id +
    ' giảm ' +
    (g.kind === 'percent' ? g.amount.toLocaleString('vi-VN') + '%' : money(g.amount)) +
    (g.minimum ? ' cho đơn từ ' + money(g.minimum) : '')
  )
}
function showBenefits() {
  const g = shop.gift
  const promos = shop.programs || []
  $('#benefits').innerHTML =
    (g
      ? `<div><span>${icon('gift')}<b>Quà mở tài khoản</b></span><span>${escapeText(giftText(g))} · Đến ${dateText(g.ends)}</span></div>`
      : '') +
    (promos.length
      ? `<button data-do="topup">${icon('wallet')} Thưởng nạp đến ${Math.max(...promos.map((p) => p.percent))}% ${icon('arrow-right')}</button>`
      : '')
  $('#benefits').hidden = !g && !promos.length
  paint()
}
function previewBonus(amount) {
  $('#bonusPreview').textContent = ''
  const now = Date.now() + shop.offset
  const offers = (shop.programs || []).filter((p) => now >= p.starts && now < p.ends)
  let bonus = 0
  if (!offers.length) return 0
  const lines = offers.map((p) => {
    if (Number.isSafeInteger(amount) && amount >= p.minimum && amount <= 10000000)
      bonus = Math.max(bonus, Math.min(p.cap, Math.floor((amount * p.percent) / 100)))
    return `<small>${escapeText(p.name)} · +${p.percent}% từ ${money(p.minimum)}, tối đa ${money(p.cap)} mỗi lần. Đến ${dateText(p.ends)}.</small>`
  })
  $('#bonusPreview').innerHTML =
    `<div class="promo-card"><b>${bonus ? 'Thưởng ' + money(bonus) + ' · Ví nhận ' + money(amount + bonus) : 'Ưu đãi nạp ví'}</b>${lines.join('')}<small>Áp dụng một mức có lợi nhất khi tạo QR.</small></div>`
  return bonus
}

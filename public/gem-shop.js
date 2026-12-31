// An owner may have reopened sales while this tab was in the background.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.querySelector('dialog[open] #refreshGems')?.click()
})

function gemPicker(p, previousValue) {
  const format = (n) => n.toLocaleString('vi-VN')
  const presets = gemRules.bases
    .map(
      (n, i) => `<button type="button" data-gems="${n}" aria-pressed="false">
    <b>${format(n)}</b><strong>+${format(p.gemTiers[i].bonus)}</strong><span>${money(p.gemTiers[i].price)}</span>
  </button>`,
    )
    .join('')
  const canBuy = available(p) > 0
  show(
    escapeText(p.name),
    `
    <div class="gem-shop">
      <div id="mediaGallery"><div class="gem-banner"><img alt="" src="/gem.svg"><div><b>Nạp ngọc</b><span>Duolingo</span></div></div></div>
      <p>${escapeText(p.desc)}</p><button id="specJump" type="button" hidden></button>
      <div class="gem-options" role="group" aria-label="Chọn gói ngọc">${presets}</div>
      <label for="gemBase">Số ngọc muốn mua</label>
      <div class="gem-input"><input id="gemBase" type="text" inputmode="numeric" autocomplete="off" aria-describedby="gemHelp" maxlength="7"><span>ngọc</span></div>
      <small id="gemHelp">Từ 40.000 đến 100.000 ngọc, chưa tính ngọc tặng.</small>
      <div class="gem-summary" aria-live="polite" aria-atomic="true">
        <div><span>Ngọc tặng</span><b id="gemBonus"></b></div>
        <div><span>Tổng nhận</span><b id="gemTotal"></b></div>
        <div><span>Giá gói</span><b id="gemPrice"></b></div>
      </div>
      ${
        canBuy
          ? `<div class="gem-buttons"><button id="gemBuy" class="primary">${icon('zap')} Mua ngay</button><button id="gemAdd" class="outline">${icon('shopping-cart')} ${cart[p.id] ? 'Cập nhật giỏ' : 'Thêm vào giỏ'}</button></div>`
          : `<div class="gem-off">${icon('clock')}${p.locked ? 'Tạm ngừng nhận đơn' : 'Đã hết lượt nạp'}</div>
             <button id="refreshGems" class="outline">${icon('refresh-cw')} Kiểm tra lại tình trạng bán</button>`
      }
      ${!canBuy && !p.locked && shop.connections.mail ? `<button class="outline" data-do="watch" data-id="${p.id}">${icon('bell-plus')}Báo qua email khi có lượt nạp</button>` : ''}
      ${conditions(p)}
    </div>
    <a class="legal-link" href="/chinh-sach#ban-quyen" target="_blank" rel="noopener">Quyền sử dụng, đổi trả và hỗ trợ</a>
    <div id="productSpec" hidden></div><div id="productVideo"></div><details class="ratings"><summary>Đánh giá đã xác minh (${p.votes})</summary><div id="reviewList"></div></details>`,
  )
  const input = $('#gemBase')
  const options = modal.querySelectorAll('[data-gems]')
  function update() {
    const raw = input.value.trim()
    const base = /^(?:\d+|\d{1,3}[., ]\d{3})$/.test(raw) ? Number(raw.replace(/[., ]/, '')) : NaN
    const quote = gemRules.quote(p.gemTiers, base)
    for (const b of options) b.setAttribute('aria-pressed', String(Number(b.dataset.gems) === base))
    input.setAttribute('aria-invalid', String(!quote))
    $('#gemHelp').textContent = quote
      ? 'Từ 40.000 đến 100.000 ngọc, chưa tính ngọc tặng.'
      : 'Nhập số nguyên từ 40.000 đến 100.000 ngọc.'
    $('#gemBonus').textContent = quote ? '+' + format(quote.bonus) + ' ngọc' : '—'
    $('#gemTotal').textContent = quote ? format(quote.total) + ' ngọc' : '—'
    $('#gemPrice').textContent = quote ? money(quote.price) : '—'
    if (canBuy) $('#gemBuy').disabled = $('#gemAdd').disabled = !quote
    return quote
  }
  for (const b of options)
    b.onclick = () => {
      input.value = format(+b.dataset.gems)
      update()
    }
  input.oninput = update
  input.onblur = () => {
    const quote = update()
    if (quote) input.value = format(quote.base)
  }
  input.onfocus = () => input.select()
  input.value = previousValue ?? format(cart[p.id]?.gems ?? gemRules.bases[0])
  update()
  if (canBuy) {
    $('#gemBuy').onclick = () => {
      const quote = update()
      if (quote) checkout({ [p.id]: gemRules.selection(quote) }, false)
    }
    $('#gemAdd').onclick = () => {
      const quote = update()
      if (!quote) return
      cart[p.id] = gemRules.selection(quote)
      localStorage.cart = JSON.stringify(cart)
      syncHeader()
      basket()
    }
  } else {
    const refresh = $('#refreshGems')
    refresh.onclick = async (event) => {
      if (document.hidden || refresh.disabled || !modal.open || !refresh.isConnected) return
      refresh.disabled = true
      try {
        await loadShop()
        if (!modal.open || !refresh.isConnected) return
        const latest = shop.products.find((item) => item.id === p.id && item.gemTiers)
        if (!latest) {
          modal.close()
          return notify('Sản phẩm chưa mở bán.')
        }
        if (
          available(latest) ||
          latest.locked !== p.locked ||
          JSON.stringify(latest.gemTiers) !== JSON.stringify(p.gemTiers)
        ) {
          gemPicker(latest, input.value)
        } else if (event.isTrusted)
          notify(latest.locked ? 'Shop vẫn tạm ngừng nhận đơn.' : 'Chưa có lượt nạp mới.')
      } catch (error) {
        showError(error)
      } finally {
        refresh.disabled = false
      }
    }
  }
  loadGallery(p).catch(showError)
  listReviews(p).catch(showError)
}

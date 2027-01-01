function approvalDialog(waiting, day) {
  const products = new Map()
  for (const order of waiting) {
    for (const { item } of orderBatch.manual(order)) {
      if (!products.has(item.id)) products.set(item.id, { item, term: planTerm.label(item), count: 0 })
      const group = products.get(item.id)
      if (group.term !== planTerm.label(item)) group.term = 'Nhiều gói'
      group.count++
    }
  }
  adminModal(
    'Duyệt theo email',
    `
    <div class="batch-panel">
      <div class="approval-intro">${icon('mail-check')}<div><b>${waiting.length} đơn chờ giao · ${day ? day.split('-').reverse().join('/') : 'Tất cả ngày'}</b>
      <small>Áp dụng bộ lọc của danh sách đơn. Chỉ duyệt những gói đã giao đúng email.</small></div></div>
      <div class="row"><b>Chọn sản phẩm</b><button class="outline" id="batchAll"></button></div>
      <div id="batchProducts">${[...products.values()]
        .map(
          ({ item, term, count }) => `
        <label class="batch-row">
          <input type="checkbox" value="${item.id}" ${products.size === 1 ? 'checked' : ''}>
          <span><strong>${escapeText(item.name)}</strong><small>${term} · #${item.id}</small><small>${count} đơn chờ giao</small></span>
        </label>`,
        )
        .join('')}</div>
      <label>Email nhận hàng (không bắt buộc)<textarea id="batchEmails" spellcheck="false" autocapitalize="none" rows="3" maxlength="26000" placeholder="an@example.com&#10;binh@example.com"></textarea></label>
      <small>Dán tối đa 100 email từ Excel hoặc văn bản để đối chiếu. Bỏ trống để xem và chọn các gói chờ giao.</small>
      <div class="row"><button class="outline" id="batchClear">Xóa email</button><button class="primary" id="batchPreview"></button></div>
      <div id="batchResult" aria-live="polite"></div>
      <small class="error" role="alert" id="batchError"></small>
    </div>`,
  )
  const input = $('#batchEmails'),
    options = [...editor.querySelectorAll('#batchProducts input')],
    result = $('#batchResult'),
    error = $('#batchError')
  const picked = () => new Set(options.filter((b) => b.checked).map((b) => Number(b.value)))
  const reset = () => {
    result.replaceChildren()
    result.onchange = null
    error.textContent = ''
    $('#batchAll').textContent = picked().size === options.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'
    $('#batchPreview').textContent = input.value.trim() ? 'Đối chiếu' : 'Xem đơn chờ giao'
    $('#batchPreview').disabled = !picked().size
    $('#batchClear').disabled = !input.value
  }
  input.oninput = $('#batchProducts').onchange = reset
  $('#batchAll').onclick = () => {
    const all = picked().size === options.length
    for (const b of options) b.checked = !all
    reset()
  }
  $('#batchClear').onclick = () => {
    input.value = ''
    reset()
    input.focus()
  }
  reset()
  $('#batchPreview').onclick = () => {
    reset()
    const { emails, invalid, duplicates } = orderBatch.parse(input.value)
    const browse = !input.value.trim()
    if ((!browse && !emails.size) || emails.size > orderBatch.maximum) {
      error.textContent = 'Nhập từ 1 đến 100 địa chỉ email hợp lệ.'
      return
    }
    const { rows, unmatched } = orderBatch.preview(waiting, browse ? null : emails, picked())
    const groups = new Map()
    rows.forEach((row, index) => {
      if (!groups.has(row.item.id)) groups.set(row.item.id, [])
      groups.get(row.item.id).push(index)
    })
    const eligible = rows.filter((row) => row.eligible)
    result.innerHTML = `
      ${
        browse
          ? ''
          : `<div class="batch-stats">
        <span><b>${emails.size}</b>Email hợp lệ</span><span><b>${eligible.length}</b>Mục đủ email</span><span><b>${unmatched.length}</b>Không khớp</span>
      </div>`
      }
      ${duplicates || invalid ? `<small>Bỏ qua ${duplicates} email trùng và ${invalid} mục sai định dạng.</small>` : ''}
      ${unmatched.length ? `<details><summary>Không khớp sản phẩm đã chọn (${unmatched.length})</summary><small>${unmatched.map(escapeText).join('<br>')}</small></details>` : ''}
      ${rows.length ? '<small>Kiểm tra sản phẩm, số lượng và từng email. Các mục có nhiều người nhận hoặc trùng email cần được chọn riêng.</small>' : '<small>Không tìm thấy gói phù hợp.</small>'}
      ${[...groups]
        .map(
          ([id, indices]) => `
        <div class="batch-list">
          <div class="batch-heading"><strong>${escapeText(products.get(id).item.name)} · ${indices.length} đơn</strong>
            <button class="outline" data-copy-group="${id}">Sao chép email</button>
          </div>
          ${indices.map((index) => approvalRow(rows[index], index, browse)).join('')}
        </div>`,
        )
        .join('')}
      ${eligible.length ? `<div class="batch-footer"><button id="batchNone" class="outline">Bỏ chọn</button><button id="batchSubmit" class="primary"></button></div>` : ''}`
    result.scrollIntoView({ block: 'start' })
    for (const button of result.querySelectorAll('[data-copy-group]')) {
      button.onclick = async () => {
        const indices = groups.get(Number(button.dataset.copyGroup))
        const addresses = indices
          .flatMap((i) => rows[i].recipients)
          .filter((email) => browse || emails.has(email))
        try {
          await navigator.clipboard.writeText(addresses.join('\n'))
          button.textContent = 'Đã sao chép ' + addresses.length + ' email'
        } catch {
          error.textContent = 'Trình duyệt chưa cho phép sao chép. Hãy chọn email trong danh sách.'
        }
      }
    }
    if (!eligible.length) return
    const checkboxes = [...result.querySelectorAll('input:enabled')]
    const submit = $('#batchSubmit')
    const selected = () => checkboxes.filter((box) => box.checked).map((box) => rows[box.value])
    function count() {
      const chosen = selected()
      const n = chosen.length
      const orders = new Set(chosen.map((row) => row.order.id)).size
      const recipients = new Set(chosen.flatMap((row) => row.recipients)).size
      $('#batchNone').textContent = n ? 'Bỏ chọn' : 'Chọn nhanh'
      $('#batchNone').disabled = !n && !eligible.some((row) => !row.review)
      submit.textContent = 'Duyệt ' + n + ' mục · ' + orders + ' đơn'
      const tooMany = orders > orderBatch.maximum || recipients > orderBatch.maximum
      submit.disabled = !n || tooMany
      error.textContent = tooMany ? 'Chọn tối đa 100 đơn và 100 email mỗi lần.' : ''
    }
    result.onchange = count
    $('#batchNone').onclick = () => {
      const clear = selected().length > 0
      for (const box of checkboxes) box.checked = !clear && !rows[box.value].review
      count()
    }
    count()
    submit.onclick = async () => {
      const chosen = selected()
      const productsByOrder = {}
      const summary = new Map()
      for (const { order, item } of chosen) {
        productsByOrder[order.id] ??= []
        productsByOrder[order.id].push(item.id)
        const name = item.name + ' · ' + planTerm.label(item) + ' · #' + item.id
        summary.set(name, (summary.get(name) || 0) + item.q)
      }
      const ids = Object.keys(productsByOrder)
      const lines = [...summary].map(([name, q]) => name + ' × ' + q)
      if (
        !ids.length ||
        !confirm(
          'Xác nhận đã giao đủ các sản phẩm được chọn trong ' +
            ids.length +
            ' đơn, kể cả phần tặng?\n' +
            lines.join('\n') +
            '\nCác sản phẩm chưa chọn vẫn chờ giao.',
        )
      )
        return
      const controls = [...editor.querySelectorAll(':is(button, textarea, input):enabled')]
      for (const c of controls) c.disabled = true
      editor.oncancel = (e) => e.preventDefault()
      submit.textContent = 'Đang duyệt…'
      let outcome
      try {
        outcome = await api('admin/orders/complete-batch', {
          ids,
          products: productsByOrder,
          emails: [...new Set(chosen.flatMap((row) => row.recipients))],
        })
      } catch (err) {
        if (err.status === 401) {
          editor.close()
          auth()
          return
        }
        count()
        error.textContent = err.status
          ? err.message
          : 'Mất kết nối. Làm mới danh sách để kiểm tra kết quả trước khi duyệt lại.'
        return
      } finally {
        editor.oncancel = null
        for (const c of controls) c.disabled = false
      }
      const codes = outcome.skipped.map((id) => '#' + waiting.find((o) => o.id === id).code)
      adminModal(
        'Kết quả duyệt đơn',
        `
      <div class="approval-intro">${icon('circle-check')}<div><b>Hoàn tất ${outcome.completed.length} đơn · Giao một phần ${outcome.partial.length} đơn</b>
      <small>${codes.length ? 'Đã bỏ qua đơn có thay đổi hoặc thiếu email. Kiểm tra lại ' + codes.join(', ') : 'Các sản phẩm đã chọn đều được cập nhật.'}</small></div></div>
      <button class="primary" id="batchDone">Trở về đơn hàng</button>`,
      )
      $('#batchDone').onclick = () => editor.close()
      try {
        await dashboard()
      } catch {
        notify('Hãy làm mới để xem danh sách đơn mới nhất.')
      }
    }
  }
}

function approvalRow({ order, item, recipients, eligible, review, missing }, index, browse) {
  return `<label class="batch-row">
    <input type="checkbox" value="${index}" ${!eligible ? 'disabled' : review || browse ? '' : 'checked'}>
    <span><strong>#${order.code} · ${orderBatch.dateText(order.created)}</strong>
      <small>Người mua · ${escapeText(order.email)}</small>
      <b>${escapeText(item.name)} × ${item.q}</b>
      <small>${planTerm.label(item)} · Email nhận hàng</small>
      ${recipients.map((email) => `<span class="batch-email">${escapeText(email)}${missing.includes(email) ? ' (thiếu)' : ''}</span>`).join('')}
      ${missing.length ? badge('failed', 'Thiếu email nhận hàng') : !eligible ? badge('failed', 'Chưa đủ dữ liệu') : review ? badge('pending', 'Chọn riêng sau khi kiểm tra') : ''}
    </span>
  </label>`
}

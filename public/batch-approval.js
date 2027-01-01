function approvalDialog() {
  const waiting = data.orders.filter(pending)
  const products = new Map(
    waiting.flatMap((order) => orderBatch.manual(order).map(({ item }) => [item.id, item.name])),
  )
  adminModal(
    'Duyệt đơn theo email',
    `
    <div class="batch-panel">
      <div class="approval-intro">${icon('mail-check')}<div><b>${waiting.length} đơn đã thanh toán, chờ giao</b>
      <small>Chỉ duyệt sau khi đã giao đủ. Thao tác này xác nhận hoàn tất đơn và không thu thêm tiền.</small></div></div>
      <label>Sản phẩm<select id="batchProduct"><option value="">Tất cả sản phẩm giao theo email</option>
        ${[...products].map(([id, name]) => `<option value="${id}">${escapeText(name)} · #${id}</option>`).join('')}</select></label>
      <label>Email nhận hàng<textarea id="batchEmails" spellcheck="false" autocapitalize="none" rows="4" maxlength="26000" placeholder="an@example.com&#10;binh@example.com"></textarea></label>
      <small>Dán tối đa 100 email từ Excel hoặc văn bản. Tách bằng xuống dòng, dấu phẩy, chấm phẩy hoặc khoảng trắng. Dùng email nhận gói, có thể khác email mua hàng.</small>
      <div class="row"><button class="outline" id="batchClear">Xóa danh sách</button><button class="primary" id="batchPreview">${icon('list-checks')} Đối chiếu</button></div>
      <div id="batchResult" aria-live="polite"></div>
      <small class="error" role="alert" id="batchError"></small>
    </div>`,
  )
  const input = $('#batchEmails'),
    product = $('#batchProduct'),
    result = $('#batchResult'),
    error = $('#batchError')
  const reset = () => {
    result.replaceChildren()
    error.textContent = ''
  }
  input.oninput = product.onchange = reset
  $('#batchClear').onclick = () => {
    input.value = ''
    reset()
    input.focus()
  }
  $('#batchPreview').onclick = () => {
    reset()
    const { emails, invalid, duplicates } = orderBatch.parse(input.value)
    if (!emails.size || emails.size > orderBatch.maximum) {
      error.textContent = 'Nhập từ 1 đến 100 địa chỉ email hợp lệ.'
      return
    }
    const { rows, unmatched } = orderBatch.preview(waiting, emails, product.value)
    const eligible = rows.filter((row) => row.eligible)
    result.innerHTML = `
      <div class="batch-stats">
        <span><b>${emails.size}</b>Email hợp lệ</span><span><b>${eligible.length}</b>Đơn đủ email</span><span><b>${unmatched.length}</b>Không khớp</span>
      </div>
      ${duplicates || invalid ? `<small>Bỏ qua ${duplicates} email trùng và ${invalid} mục sai định dạng.</small>` : ''}
      ${unmatched.length ? `<details><summary>Không khớp đơn chờ giao (${unmatched.length})</summary><small>${unmatched.map(escapeText).join('<br>')}</small></details>` : ''}
      ${rows.length ? `<small>Đơn có nhiều lượt giao hoặc trùng email với đơn khác cần được chọn riêng. Kiểm tra sản phẩm, số lượng và từng email trước khi duyệt.</small>` : ''}
      <div class="batch-list">${rows
        .map(
          ({ order, lines, eligible, review, outside, missing }) => `
        <label class="batch-row">
          <input type="checkbox" value="${escapeText(order.id)}" ${!eligible ? 'disabled' : review ? '' : 'checked'}>
          <span><strong>#${order.code} · ${money(order.total)}</strong>
            <small>${dateText(order.created)}</small>
            ${lines
              .map(
                ({ item, recipients }) => `<b>${escapeText(item.name)} × ${item.q}</b>
            <small>${planTerm.label(item)}</small>
            ${recipients.map((email) => `<span class="batch-email">${escapeText(email)}</span>`).join('')}`,
              )
              .join('')}
            ${outside ? badge('failed', 'Có sản phẩm ngoài bộ lọc') : missing.length ? badge('failed', 'Thiếu email nhận hàng') : !eligible ? badge('failed', 'Chưa đủ dữ liệu') : review ? badge('pending', 'Chọn riêng sau khi kiểm tra') : ''}
          </span>
        </label>`,
        )
        .join('')}</div>
      ${eligible.length ? `<div class="batch-footer"><button id="batchNone" class="outline">Bỏ chọn</button><button id="batchSubmit" class="primary"></button></div>` : ''}`
    result.scrollIntoView({ block: 'start' })
    if (!eligible.length) return
    const checkboxes = [...result.querySelectorAll('input:enabled')]
    const submit = $('#batchSubmit')
    const selected = () => checkboxes.filter((box) => box.checked).map((box) => box.value)
    function count() {
      const n = selected().length
      $('#batchNone').textContent = n ? 'Bỏ chọn' : 'Chọn đơn khớp'
      $('#batchNone').disabled = !n && !eligible.some((row) => !row.review)
      submit.textContent = 'Duyệt ' + n + ' đơn'
      submit.disabled = !n || n > orderBatch.maximum
      error.textContent = n > orderBatch.maximum ? 'Chọn tối đa 100 đơn mỗi lần.' : ''
    }
    result.onchange = count
    $('#batchNone').onclick = () => {
      const clear = selected().length > 0
      for (const [index, box] of checkboxes.entries()) box.checked = !clear && !eligible[index].review
      count()
    }
    count()
    submit.onclick = async () => {
      const ids = selected()
      if (
        !ids.length ||
        !confirm(
          'Đã giao đủ tất cả sản phẩm và phần tặng cho đúng email của ' +
            ids.length +
            ' đơn đã chọn? Xác nhận sẽ chuyển các đơn này sang Hoàn tất.',
        )
      )
        return
      const controls = [...editor.querySelectorAll('button, textarea, select, input:enabled')]
      for (const c of controls) c.disabled = true
      editor.oncancel = (e) => e.preventDefault()
      submit.textContent = 'Đang duyệt…'
      let outcome
      try {
        const confirmed = new Set(
          eligible.filter((row) => ids.includes(row.order.id)).flatMap((row) => row.recipients),
        )
        outcome = await api('admin/orders/complete-batch', {
          ids,
          emails: [...emails].filter((email) => confirmed.has(email)),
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
      <div class="approval-intro">${icon('circle-check')}<div><b>Đã hoàn tất ${outcome.completed.length} / ${ids.length} đơn</b>
      <small>${codes.length ? 'Đã bỏ qua các đơn thay đổi trạng thái hoặc không đủ email. Kiểm tra lại ' + codes.join(', ') : 'Tất cả đơn đã chọn đều được cập nhật.'}</small></div></div>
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

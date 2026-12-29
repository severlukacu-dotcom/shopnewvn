// Same calculation for the Admin preview and server. Only the server selects the saved voucher.
const voucherRules = (() => {
  function parse(kind, value) {
    const text = ['number', 'string'].includes(typeof value) ? String(value).trim() : ''
    if (kind === 'percent') {
      const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(text)
      const points = m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : 0
      if (points < 1 || points >= 10000)
        throw Error('Nhập mức giảm từ 0,01% đến 99,99%, tối đa hai chữ số thập phân.')
      return points / 100
    }
    if (kind !== 'fixed') throw Error('Chọn kiểu giảm giá.')
    if (!/^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})\s*[đ₫]?$/.test(text))
      throw Error('Nhập số tiền giảm theo đồng, ví dụ 10000 hoặc 10.000đ.')
    const amount = Number(text.replace(/[^0-9]/g, ''))
    if (amount < 1 || amount > 100000000) throw Error('Tiền giảm phải từ 1đ đến 100.000.000đ.')
    return amount
  }
  function calculate(kind, value, subtotal) {
    if (!Number.isSafeInteger(subtotal) || subtotal < 1)
      throw Error('Cần chọn sản phẩm trước khi áp dụng mã.')
    const amount = parse(kind, value)
    // Integer basis points avoid rounding errors such as 28.57 * 100.
    const discount =
      kind === 'percent' ? Number((BigInt(subtotal) * BigInt(Math.round(amount * 100))) / 10000n) : amount
    if (!discount) throw Error('Mức giảm chưa đủ 1đ. Hãy tăng giá trị đơn hoặc chọn mã khác.')
    if (discount >= subtotal)
      throw Error(
        'Mã này cần đơn từ ' +
          (discount + 1).toLocaleString('vi-VN') +
          'đ để số tiền phải trả còn ít nhất 1đ.',
      )
    return { discount, amount: subtotal - discount }
  }
  return { parse, calculate }
})()
if (typeof module !== 'undefined') module.exports = voucherRules

// Product terms are calendar months plus extra days. Older orders only have months.
const planTerm = (() => {
  const maxMonths = 120
  const maxDays = 366
  function valid({ months, days }) {
    return (
      Number.isInteger(months) &&
      months >= 0 &&
      months <= maxMonths &&
      Number.isInteger(days) &&
      days >= 0 &&
      days <= maxDays &&
      months + days > 0
    )
  }
  function label({ months, days = 0, gemTiers, gemOrder }) {
    if (gemOrder)
      return (
        gemOrder.base.toLocaleString('vi-VN') +
        ' ngọc + ' +
        gemOrder.bonus.toLocaleString('vi-VN') +
        ' tặng · Tổng ' +
        gemOrder.total.toLocaleString('vi-VN') +
        ' ngọc'
      )
    if (gemTiers) return 'Nạp một lần'
    return [months && months + ' tháng', days && days + ' ngày'].filter(Boolean).join(' ')
  }
  function key({ months, days = 0, gemTiers }) {
    if (gemTiers) return 'gems'
    return days ? months + '+' + days : String(months)
  }
  function same(a, b) {
    return a.months === b.months && (a.days ?? 0) === (b.days ?? 0)
  }
  function endAt(start, { months, days = 0 }) {
    // Clamp to the last day of the target month in Vietnam before adding days.
    const offset = 7 * 3600000
    const d = new Date(start + offset)
    const date = d.getUTCDate()
    d.setUTCMonth(d.getUTCMonth() + months + 1, 0)
    d.setUTCDate(Math.min(date, d.getUTCDate()) + days)
    return d.getTime() - offset
  }
  return { maxMonths, maxDays, valid, label, key, same, endAt }
})()
if (typeof module !== 'undefined') module.exports = planTerm

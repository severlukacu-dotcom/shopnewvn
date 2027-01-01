// Bulk confirmation uses the delivery addresses saved on the paid order.
// Only older orders without explicit recipients fall back to the buyer.
const orderBatch = (() => {
  const maximum = 100
  const normalize = (email) => email.trim().toLowerCase()
  function parse(text) {
    const emails = new Set()
    let invalid = 0,
      duplicates = 0
    for (const token of text.split(/[\s,;]+/)) {
      if (!token) continue
      const email = normalize(token)
      if (email.length > 254 || !/^[^@<>]+@[^@<>]+\.[^@<>]+$/.test(email)) invalid++
      else if (emails.has(email)) duplicates++
      else emails.add(email)
    }
    return { emails, invalid, duplicates }
  }
  function manual(order) {
    if (order.state === 'Hoàn tất') return []
    return order.items
      .filter((item) => item.delivery !== 'auto' && !item.deliveredAt)
      .map((item) => ({
        item,
        recipients: (item.recipients ?? Array(item.q).fill(order.email)).map(normalize),
      }))
  }
  function covered(lines, emails) {
    return (
      lines.length > 0 &&
      lines.every(
        ({ item, recipients }) =>
          recipients.length === item.q &&
          recipients.length > 0 &&
          recipients.every((email) => emails.has(email)),
      )
    )
  }
  // Null email list means browse pending deliveries without pasting addresses.
  function preview(orders, emails, products) {
    const counts = new Map()
    const rows = []
    for (const order of orders) {
      if (order.status !== 'paid' || order.state !== 'Đã thanh toán') continue
      for (const line of manual(order)) {
        const { item, recipients } = line
        if (products && !products.has(item.id)) continue
        if (emails && !recipients.some((email) => emails.has(email))) continue
        for (const email of new Set(recipients)) counts.set(email, (counts.get(email) || 0) + 1)
        const missing = emails ? recipients.filter((email) => !emails.has(email)) : []
        rows.push({
          order,
          item,
          recipients,
          missing,
          eligible: covered([line], emails || new Set(recipients)),
        })
      }
    }
    for (const row of rows)
      row.review = row.recipients.length > 1 || row.recipients.some((email) => counts.get(email) > 1)
    return { rows, unmatched: emails ? [...emails].filter((email) => !counts.has(email)) : [] }
  }

  // Order days in Vietnam (UTC+7), regardless of the administrator's device time zone.
  const dayKey = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10)
  const dateTime = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  })
  return { maximum, parse, manual, covered, preview, dayKey, dateText: dateTime.format }
})()
if (typeof module !== 'undefined') module.exports = orderBatch

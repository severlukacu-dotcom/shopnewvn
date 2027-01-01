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
    return order.items
      .filter((item) => item.delivery !== 'auto')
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
  function preview(orders, emails, product = '') {
    const counts = new Map()
    const rows = []
    for (const order of orders) {
      if (order.status !== 'paid' || order.state !== 'Đã thanh toán') continue
      const lines = manual(order)
      const matches = product ? lines.filter((line) => String(line.item.id) === product) : lines
      if (!matches.some((line) => line.recipients.some((email) => emails.has(email)))) continue
      const recipients = lines.flatMap((line) => line.recipients)
      for (const email of new Set(matches.flatMap((line) => line.recipients)))
        counts.set(email, (counts.get(email) || 0) + 1)
      const missing = recipients.filter((email) => !emails.has(email))
      const outside = matches.length !== lines.length
      rows.push({ order, lines, recipients, missing, outside, eligible: !outside && covered(lines, emails) })
    }
    for (const row of rows)
      row.review = row.recipients.length > 1 || row.recipients.some((email) => counts.get(email) > 1)
    return { rows, unmatched: [...emails].filter((email) => !counts.has(email)) }
  }
  return { maximum, parse, manual, covered, preview }
})()
if (typeof module !== 'undefined') module.exports = orderBatch

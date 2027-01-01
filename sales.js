const planTerm = require('./public/duration')

// Allocate the paid amount in proportion to post-flash-sale line prices.
// Largest remainders preserve every đồng even when several items share a voucher.
function allocate(items, amount) {
  const weights = items.map((item) => item.price * item.q)
  const subtotal = weights.reduce((sum, price) => sum + price, 0)
  if (subtotal === amount) return weights
  const denominator = BigInt(subtotal)
  const shares = weights.map((price) => BigInt(price) * BigInt(amount))
  const amounts = shares.map((share) => Number(share / denominator))
  const left = amount - amounts.reduce((sum, n) => sum + n, 0)
  const byRemainder = shares
    .map((share, index) => ({ index, remainder: Number(share % denominator) }))
    .sort((a, b) => b.remainder - a.remainder || items[a.index].id - items[b.index].id)
  for (let i = 0; i < left; i++) amounts[byRemainder[i].index]++
  return amounts
}

function blank() {
  return { quantity: 0, orders: 0, revenue: 0, cost: 0, profit: 0, missing: 0 }
}

function add(row, quantity, revenue, cost) {
  row.quantity += quantity
  row.orders++
  row.revenue += revenue
  if (cost == null) row.missing++
  // Never present a partial cost (or a zero cost) as the cost of a whole group.
  row.cost = row.missing ? null : row.cost + cost
  row.profit = row.missing ? null : row.revenue - row.cost
}

const ranked = (rows) =>
  [...rows.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || a.id - b.id)

module.exports = function productSales(orders) {
  const totals = blank()
  const products = new Map()
  for (const order of orders) {
    const items = JSON.parse(order.items)
    const costs = order.item_costs ? JSON.parse(order.item_costs) : null
    const amounts = allocate(items, order.amount)
    const groups = new Map()
    items.forEach((item, index) => {
      const id = item.family ?? item.id
      if (!products.has(id)) products.set(id, { id, name: item.name, ...blank(), variants: new Map() })
      const product = products.get(id)
      const term = item.gemOrder ? 'Nạp ngọc' : planTerm.label(item)
      const key = item.id + '/' + term
      if (!product.variants.has(key)) {
        if (id === item.id) product.name = item.name
        product.variants.set(key, { id: item.id, name: item.name, term, ...blank() })
      }
      // Old orders recorded only the total cost. It is exact for a single line or zero cost.
      const cost = costs ? costs[item.id] : items.length === 1 || order.cost === 0 ? order.cost : null
      add(product.variants.get(key), item.q, amounts[index], cost)
      if (!groups.has(id)) groups.set(id, blank())
      add(groups.get(id), item.q, amounts[index], cost)
    })
    // Several terms of one product in a basket count as one order for that product.
    for (const [id, group] of groups) {
      add(products.get(id), group.quantity, group.revenue, groups.size === 1 ? order.cost : group.cost)
    }
    add(
      totals,
      items.reduce((sum, item) => sum + item.q, 0),
      order.amount,
      order.cost,
    )
  }
  return { totals, products: ranked(products).map((p) => ({ ...p, variants: ranked(p.variants) })) }
}

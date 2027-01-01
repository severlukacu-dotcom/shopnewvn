const test = require('node:test')
const assert = require('node:assert/strict')
const sales = require('../sales')

const a = { id: 1, name: 'YouTube', months: 1, price: 39000, q: 2 }
const b = { id: 2, name: 'Canva', months: 12, price: 99000, q: 1 }
const order = (items, amount, cost, itemCosts) => ({
  items: JSON.stringify(items),
  amount,
  cost,
  item_costs: JSON.stringify(itemCosts),
})

test('discount allocations conserve every đồng, including free orders, large prices and ties', () => {
  const items = [
    { ...a, q: 1 },
    { ...b, price: 39000 },
  ]
  for (const lines of [items, items.toReversed()]) {
    const { products } = sales([order(lines, 77999, 60000, { 1: 20000, 2: 40000 })])
    assert.equal(products.find((p) => p.id === 1).revenue, 39000)
    assert.equal(products.find((p) => p.id === 2).profit, -1001)
  }
  const free = sales([order([a, b], 0, 30000, { 1: 30000, 2: 0 })])
  assert.deepEqual(
    free.products.map((p) => p.profit),
    [-30000, 0],
  )
  assert.equal(free.totals.quantity, 3)
  const large = [
    { ...a, price: 99999999, q: 20 },
    { ...b, price: 98765432, q: 20 },
  ]
  for (const amount of [1, 2, 31500003, 3975308619]) {
    const { products } = sales([order(large, amount, 0)])
    assert.equal(
      products.reduce((s, r) => s + r.revenue, 0),
      amount,
    )
  }
})

test('legacy totals can determine one product but are not apportioned as invented costs', () => {
  const old = sales([order([a, b], 177000, 100000)])
  assert.equal(old.totals.profit, 77000)
  assert.ok(old.products.every((p) => p.profit === null && p.missing === 1))
  const one = sales([order([a], 78000, 20000)])
  assert.equal(one.products[0].profit, 58000)
  const partial = sales([order([a, b], 177000, null, { 1: 22000, 2: null }), order([b], 99000, 20000)])
  assert.equal(partial.products.find((p) => p.id === 1).profit, 56000)
  const canva = partial.products.find((p) => p.id === 2)
  assert.equal(canva.revenue, 198000)
  assert.equal(canva.profit, null)
  assert.equal(canva.missing, 1)
  assert.equal(partial.totals.profit, null)
  assert.equal(partial.totals.orders, 2)
  assert.deepEqual(sales([]).products, [])
})

test('multiple terms count once per family and order while retaining variant amounts', () => {
  const monthly = { ...a, id: 0 }
  const yearly = { ...b, family: 0, name: 'YouTube 12 tháng' }
  const { products, totals } = sales([
    order([monthly, yearly], 177000, 70000, { 0: 20000, 2: 50000 }),
    order([yearly], 99000, 40000),
  ])
  assert.equal(products.length, 1)
  assert.equal(products[0].orders, 2)
  assert.equal(products[0].quantity, 4)
  assert.equal(products[0].profit, 166000)
  assert.equal(totals.revenue, 276000)
  assert.deepEqual(
    products[0].variants.map((r) => [r.term, r.profit]),
    [
      ['12 tháng', 108000],
      ['1 tháng', 58000],
    ],
  )
})

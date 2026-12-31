// Both the preview and the server price from the shop's three published tiers.
// Interpolate in integers and round once to the nearest đồng / gem.
const gemRules = (() => {
  const bases = [40000, 60000, 100000]
  function valid(tiers) {
    return (
      Array.isArray(tiers) &&
      tiers.length === bases.length &&
      tiers.every(
        (t, i) =>
          t &&
          Number.isInteger(t.price) &&
          t.price >= 2000 &&
          t.price <= 100000000 &&
          Number.isInteger(t.bonus) &&
          t.bonus >= 0 &&
          t.bonus <= 100000 &&
          (!i || (t.price >= tiers[i - 1].price && t.bonus >= tiers[i - 1].bonus)),
      )
    )
  }
  function quote(tiers, base) {
    if (!valid(tiers) || !Number.isInteger(base) || base < bases[0] || base > bases[2]) return null
    const i = base <= bases[1] ? 0 : 1
    const interpolate = (key) =>
      tiers[i][key] +
      Math.round(((base - bases[i]) * (tiers[i + 1][key] - tiers[i][key])) / (bases[i + 1] - bases[i]))
    const bonus = interpolate('bonus')
    return { base, bonus, total: base + bonus, price: interpolate('price') }
  }
  // A gem cart entry is one top-up, irrespective of how many gems were selected.
  function line(product, entry) {
    if (!product) return null
    if (!product.gemTiers)
      return Number.isInteger(entry) && entry >= 1 && entry <= 20 ? { ...product, q: entry } : null
    const gemOrder = quote(product.gemTiers, entry?.gems)
    if (!gemOrder || entry.bonus !== gemOrder.bonus || entry.price !== gemOrder.price) return null
    const { gemTiers, ...item } = product
    return { ...item, gemOrder, q: 1, price: gemOrder.price, old: gemOrder.price }
  }
  function selection({ base, bonus, price }) {
    return { gems: base, bonus, price }
  }
  function matches(p, value) {
    const g = p.gemOrder
    return g ? g.base === value?.gems && g.bonus === value.bonus && g.price === value.price : value === p.q
  }
  return { bases, valid, quote, line, selection, matches }
})()
if (typeof module !== 'undefined') module.exports = gemRules

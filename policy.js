// Bump when changing the terms and keep the published version with its effective date.
const { ShopError } = require('./database')
const version = '2026-12-29-v7'
function agreement(data) {
  if (data.terms !== version)
    throw new ShopError(
      400,
      'Vui lòng đọc và đồng ý với điều khoản hiện hành. Tải lại trang nếu điều khoản đã thay đổi.',
    )
  return { terms: version, accepted: Date.now() }
}
module.exports = { version, agreement }

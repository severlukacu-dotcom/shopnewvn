const { payosConfig } = require('./payments')

async function confirm(gateway) {
  if (!gateway) throw new Error('Thiếu khóa payOS hoặc APP_URL không hợp lệ.')
  const url = gateway.origin + '/api/payos/webhook'
  try {
    await gateway.client.webhooks.confirm(url)
  } catch {
    throw new Error('payOS chưa xác nhận webhook. Kiểm tra cấu hình và khả năng truy cập HTTPS từ Internet.')
  }
  return url
}
if (require.main === module && process.env.PROMART_DEMO === 'true') {
  console.error('Bản thử không cho phép đăng ký webhook payOS.')
  process.exitCode = 1
} else if (require.main === module) {
  confirm(payosConfig(process.env))
    .then((url) => console.log('payOS đã xác nhận ' + url))
    .catch((err) => {
      console.error(err.message)
      process.exitCode = 1
    })
}
module.exports = confirm

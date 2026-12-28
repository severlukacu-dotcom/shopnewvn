const { randomBytes, createHash } = require('node:crypto')
const { connect } = require('./database')

async function invite(db) {
  const code = randomBytes(24).toString('hex')
  const digest = createHash('sha256').update(code).digest('hex')
  await db.transaction(async (tx) => {
    await tx.remove('admin_invite', { slot: 1 })
    await tx.insert('admin_invite', { slot: 1, digest, expires: Date.now() + 30 * 60 * 1000 })
  })
  return code
}
async function main() {
  const db = await connect()
  try {
    const code = await invite(db)
    console.log('Mở /admin → Tạo tài khoản, dùng mã một lần sau trong 30 phút. Giữ kín mã này.')
    console.log(code)
  } finally {
    await db.close()
  }
}
if (require.main === module)
  main().catch(() => {
    console.error('Không tạo được mã quản trị. Kiểm tra kết nối dữ liệu.')
    process.exitCode = 1
  })
module.exports = invite

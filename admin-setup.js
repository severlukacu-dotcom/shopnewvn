const { randomBytes, createHash } = require('node:crypto')
const { openDatabase } = require('./database')

// Running this command requires access to the shop's database on the server.
function invite(db) {
  const code = randomBytes(24).toString('hex')
  const digest = createHash('sha256').update(code).digest('hex')
  db.prepare('INSERT OR REPLACE INTO admin_invite VALUES(1,?,?)').run(digest, Date.now() + 30 * 60 * 1000)
  return code
}

if (require.main === module) {
  const db = openDatabase()
  console.log('Mở /admin → Tạo tài khoản, dùng mã một lần sau trong 30 phút. Giữ kín mã này.')
  console.log(invite(db))
  db.close()
}
module.exports = invite

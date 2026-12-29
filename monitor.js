const { limit } = require('./auth')
async function check(label, probe, failed) {
  const start = Date.now()
  let timer
  try {
    const outcome = await Promise.race([
      probe(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error()), 12000)
      }),
    ])
    return { label, ms: Date.now() - start, ...outcome }
  } catch {
    return { label, state: 'error', note: failed }
  } finally {
    clearTimeout(timer)
  }
}
function monitor(app, db, config, providers) {
  app.get('/api/admin/health', limit(6), async (req, res) => {
    const items = await Promise.all([
      check(
        db.name,
        async () => {
          await db.ping()
          return { state: 'ok', note: 'Cơ sở dữ liệu phản hồi.' }
        },
        'Không nhận được phản hồi từ cơ sở dữ liệu.',
      ),
      check(
        'payOS',
        async () => {
          await config.refresh()
          if (!config.enabled()) return { state: 'idle', note: 'Chưa bật thanh toán qua payOS.' }
          const recent = await db.latestPayos()
          if (!recent) return { state: 'idle', note: 'Đã cấu hình. Chưa có giao dịch để kiểm tra chữ ký.' }
          const q = await config.current().client.paymentRequests.get(recent.code)
          if (q.orderCode !== recent.code || q.id !== recent.link_id || q.amount !== recent.amount)
            throw Error()
          return { state: 'ok', note: 'Đã xác minh chữ ký và số tiền trên giao dịch gần nhất.' }
        },
        'Không xác minh được giao dịch. Kiểm tra khóa và kết nối payOS.',
      ),
      check(
        'Email',
        async () => {
          await providers.refresh()
          const { mailType } = providers.status()
          if (!mailType) return { state: 'idle', note: 'Chưa cấu hình Gmail hoặc Resend.' }
          if (mailType !== 'gmail')
            return {
              state: 'idle',
              label: 'Resend',
              note: 'Đã cấu hình. Không gửi thư trong lần kiểm tra này.',
            }
          await providers.checkGmail()
          return {
            state: 'ok',
            label: 'Gmail',
            note: 'Google xác nhận quyền gửi thư. Chưa kiểm tra thư đến.',
          }
        },
        'Không xác nhận được quyền gửi Gmail. Kiểm tra mạng hoặc kết nối lại Gmail.',
      ),
    ])
    res.json({ time: Date.now(), items })
  })
}
module.exports = monitor

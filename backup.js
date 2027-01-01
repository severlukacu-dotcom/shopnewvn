// Encrypted rolling snapshots, independent of Render's ephemeral disk.
// Restore into an empty staging DB only. Never copy live sessions or one-time codes.
const { MongoClient, BSON } = require('mongodb')
const { createHmac, createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')
const { promisify } = require('node:util')
const compress = promisify(require('node:zlib').gzip),
  expand = promisify(require('node:zlib').gunzip)
const tables = [
  'users',
  'passkeys',
  'watches',
  'media',
  'admins',
  'storefront',
  'products',
  'orders',
  'payments',
  'wallet_entries',
  'delivery_units',
  'payos_settings',
  'provider_settings',
  'support_messages',
  'support_images',
  'campaigns',
  'suppliers',
  'purchases',
  'imports',
  'operations',
  'vouchers',
  'reviews',
  'design',
  'warranties',
  'alerts',
  'audit',
]
function backup(env) {
  const name = env.MONGODB_DB || 'promart'
  const secret = env.BACKUP_KEY || env.PROMART_CONFIG_KEY
  const enabled = !!(env.MONGODB_URI && secret?.length >= 32 && env.AUTO_BACKUP !== 'false')
  let next = 0,
    running = false,
    last = null,
    error = false
  const status = () => ({ enabled, external: !!env.BACKUP_MONGODB_URI, last, error })
  async function access(operation) {
    const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 10000, promoteBuffers: true })
    const copy = env.BACKUP_MONGODB_URI
      ? new MongoClient(env.BACKUP_MONGODB_URI, { serverSelectionTimeoutMS: 10000, promoteBuffers: true })
      : client
    try {
      const key = createHmac('sha256', secret)
        .update('promart:backup:v1:' + name)
        .digest()
      return await operation(client, copy.db(name).collection('promart_snapshots'), key)
    } finally {
      await client.close()
      if (copy !== client) await copy.close()
    }
  }
  async function run() {
    if (!enabled || running || Date.now() < next) return
    running = true
    try {
      await access(async (client, vault, key) => {
        const now = Date.now()
        const old = await vault
          .find({ type: 'daily-v1' }, { projection: { created: 1 } })
          .sort({ created: -1 })
          .toArray()
        last = old[0]?.created || null
        if (last && now - last < 86400000) return
        const raw = await client.withSession((s) =>
          s.withTransaction(
            async () => {
              const result = {}
              let size = 0
              for (const table of tables) {
                const rows = (result[table] = [])
                for await (const row of client.db(name).collection(table).find({}, { session: s })) {
                  size += BSON.calculateObjectSize(row)
                  if (size > 32 * 1024 * 1024) throw Error('Use a managed backup for large databases')
                  rows.push(row)
                }
              }
              return BSON.serialize(result)
            },
            { readConcern: { level: 'snapshot' } },
          ),
        )
        const iv = randomBytes(12),
          cipher = createCipheriv('aes-256-gcm', key, iv)
        const payload = Buffer.concat([cipher.update(await compress(raw)), cipher.final()])
        if (payload.length > 15 * 1024 * 1024) throw Error('Snapshot too large')
        await vault.insertOne({
          _id: 'daily-' + Math.floor(now / 86400000),
          type: 'daily-v1',
          created: now,
          iv,
          tag: cipher.getAuthTag(),
          payload,
        })
        console.info('ProMart backup verified write')
        last = now
        for (const doc of old.slice(2)) await vault.deleteOne({ _id: doc._id, type: 'daily-v1' })
      })
      error = false
      next = last + 86400000
    } catch {
      error = true
      next = Date.now() + 3600000
      console.warn('Sao lưu chưa thành công. Kiểm tra dung lượng, kết nối và quyền ghi MongoDB.')
    } finally {
      running = false
    }
  }
  async function restore(target) {
    if (!enabled || !/^promart_restore_[a-zA-Z0-9_]+$/.test(target) || target === name)
      throw Error('Invalid staging database')
    await access(async (client, vault, key) => {
      const dest = client.db(target)
      if ((await dest.listCollections().toArray()).length) throw Error('Staging DB not empty')
      const doc = await vault.findOne({ type: 'daily-v1' }, { sort: { created: -1 } })
      const decipher = createDecipheriv('aes-256-gcm', key, doc.iv)
      decipher.setAuthTag(doc.tag)
      const data = BSON.deserialize(
        await expand(Buffer.concat([decipher.update(doc.payload), decipher.final()])),
        { promoteBuffers: true },
      )
      // Snapshots made before image attachments contain messages only.
      data.support_images ??= []
      for (const table of tables) if (data[table].length) await dest.collection(table).insertMany(data[table])
    })
  }
  return { status, run, restore }
}
module.exports = backup
if (require.main === module)
  backup(process.env)
    .restore(process.argv[2])
    .then(() => console.log('Đã khôi phục vào cơ sở dữ liệu trống.'))
    .catch(() => {
      process.exitCode = 1
      console.error('Kiểm tra tên đích, khóa mã hóa và quyền truy cập.')
    })

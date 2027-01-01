const { MongoClient } = require('mongodb')

const unique = {
  passkeys: 'id',
  push_devices: 'id',
  push_queue: 'id',
  watches: 'id',
  media: 'id',
  campaigns: 'id',
  suppliers: 'id',
  purchases: 'id',
  imports: 'id',
  operations: 'id',
  traffic_links: 'id',
  traffic: 'id',
  vouchers: 'id',
  reviews: 'id',
  design: 'id',
  warranties: 'id',
  audit: 'id',
  alerts: 'id',
  outbox: 'id',
  challenges: 'id',
  provider_settings: 'id',
  storefront: 'id',
  support_messages: 'id',
  support_images: 'id',
  users: 'email',
  admins: 'email',
  sessions: 'token',
  admin_sessions: 'token',
  admin_invite: 'slot',
  products: 'id',
  delivery_units: 'id',
  payos_settings: 'id',
  orders: 'id',
  payments: 'code',
  wallet_entries: 'code',
}

async function mongo(uri, name) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 12,
    promoteBuffers: true,
    retryWrites: true,
    writeConcern: { w: 'majority' },
  })
  const db = client.db(name)
  try {
    await client.connect()
    const hello = await db.command({ hello: 1 })
    if (!hello.setName && hello.msg !== 'isdbgrid')
      throw new Error('MongoDB transactions require a replica set')
    for (const [table, key] of Object.entries(unique)) {
      await db.collection(table).createIndex({ [key]: 1 }, { unique: true })
    }
    await db
      .collection('admins')
      .createIndex({ managed: 1 }, { unique: true, partialFilterExpression: { managed: 1 } })
    await db
      .collection('users')
      .createIndex(
        { google_id: 1 },
        { unique: true, partialFilterExpression: { google_id: { $type: 'string' } } },
      )
    await db.collection('traffic').createIndex({ created: 1 })
    for (const name of ['traffic', 'traffic_links']) await db.collection(name).createIndex({ expires: 1 })
    await db.collection('payments').createIndex({ status: 1, paid_at: 1 })
    await db.collection('alerts').createIndex({ email: 1, created: -1 })
    await db.collection('delivery_units').createIndex({ product: 1, state: 1 })
    await db.collection('delivery_units').createIndex({ order_id: 1, state: 1 })
    await db.collection('payments').createIndex({ email: 1, request_key: 1 }, { unique: true })
    for (const key of ['link_id', 'order_id']) {
      await db
        .collection('payments')
        .createIndex({ [key]: 1 }, { unique: true, partialFilterExpression: { [key]: { $type: 'string' } } })
    }
    await db.collection('payments').createIndex({ method: 1, status: 1, created: 1 })
    for (const table of [
      'wallet_entries',
      'orders',
      'support_messages',
      'passkeys',
      'watches',
      'push_devices',
    ])
      await db.collection(table).createIndex({ email: 1, created: -1 })
    for (const table of ['sessions', 'admin_sessions']) await db.collection(table).createIndex({ expires: 1 })
  } catch (err) {
    await client.close()
    throw err
  }

  function store(session) {
    const options = { session, projection: { _id: 0 } }
    return {
      name: 'MongoDB',
      one(table, filter = {}) {
        return db.collection(table).findOne(filter, options)
      },
      count(table, filter) {
        return db.collection(table).countDocuments(filter, { session })
      },
      rows(table, filter = {}) {
        return db.collection(table).find(filter, options).toArray()
      },
      async insert(table, data) {
        await db.collection(table).insertOne({ ...data }, { session })
      },
      async update(table, filter, patch) {
        return (await db.collection(table).updateOne(filter, { $set: patch }, { session })).matchedCount
      },
      async remove(table, filter) {
        return (await db.collection(table).deleteMany(filter, { session })).deletedCount
      },
      async cleanSessions(table) {
        await db.collection(table).deleteMany({ expires: { $lte: Date.now() } }, { session })
      },
      async matchUnits(ids) {
        const units = await db
          .collection('delivery_units')
          .find(
            { id: { $in: ids } },
            { session, projection: { _id: 0, id: 1, product: 1, state: 1, order_id: 1 } },
          )
          .toArray()
        const sold = units.filter((u) => u.state === 'delivered').map((u) => u.order_id)
        if (!sold.length) return units
        const payments = await db
          .collection('payments')
          .find(
            { order_id: { $in: sold }, status: 'paid' },
            { session, projection: { _id: 0, order_id: 1, code: 1 } },
          )
          .toArray()
        const orders = new Map(payments.map((p) => [p.order_id, p.code]))
        return units.map((u) => ({ ...u, code: orders.get(u.order_id) }))
      },
      async mediaInfo() {
        return db
          .collection('media')
          .find({}, { session, projection: { _id: 0, id: 1, video: 1, count: 1, spec_kind: 1 } })
          .toArray()
      },
      async daySales(from, until) {
        return db
          .collection('payments')
          .aggregate(
            [
              {
                $match: {
                  status: 'paid',
                  paid_at: { $gte: from, $lt: until },
                  order_id: { $type: 'string' },
                },
              },
              { $sort: { paid_at: -1 } },
              { $lookup: { from: 'orders', localField: 'order_id', foreignField: 'id', as: 'order' } },
              { $unwind: '$order' },
              {
                $project: {
                  _id: 0,
                  items: '$order.items',
                  item_costs: '$order.item_costs',
                  cost: '$order.cost',
                  amount: 1,
                },
              },
            ],
            { session },
          )
          .toArray()
      },
      async soldItems(email) {
        return db
          .collection('payments')
          .aggregate(
            [
              { $match: { status: 'paid', order_id: { $type: 'string' }, ...(email ? { email } : {}) } },
              { $lookup: { from: 'orders', localField: 'order_id', foreignField: 'id', as: 'order' } },
              { $unwind: '$order' },
              { $project: { _id: 0, items: '$order.items', total: '$order.total' } },
            ],
            { session },
          )
          .toArray()
      },
      async balance(email) {
        const entry = await db
          .collection('wallet_entries')
          .aggregate([{ $match: { email } }, { $group: { _id: null, total: { $sum: '$delta' } } }], {
            session,
          })
          .next()
        return entry?.total || 0
      },
      async lockWallet(email) {
        // Force concurrent debits for the same account to conflict, even on different products.
        const updated = await db
          .collection('users')
          .updateOne({ email }, { $inc: { walletVersion: 1 } }, { session })
        if (!updated.matchedCount) throw new Error('Wallet owner missing')
      },
      stale(status, before) {
        return db
          .collection('payments')
          .find({ method: 'payos', status, created: { $lt: before } }, options)
          .sort({ created: 1 })
          .limit(50)
          .toArray()
      },
      transaction(work) {
        return client.withSession((s) =>
          s.withTransaction(() => work(store(s)), {
            readConcern: { level: 'snapshot' },
            writeConcern: { w: 'majority' },
            readPreference: 'primary',
          }),
        )
      },
      latestPayos() {
        return db
          .collection('payments')
          .findOne(
            { method: 'payos', link_id: { $type: 'string' } },
            { sort: { created: -1 }, projection: { _id: 0, code: 1, link_id: 1, amount: 1 } },
          )
      },
      stats(since) {
        return Promise.all([
          db
            .collection('traffic')
            .find(
              { created: { $gte: since - 86400000 } },
              { projection: { _id: 0, converted: 1, created: 1, seen: 1 } },
            )
            .toArray(),
          db
            .collection('payments')
            .aggregate([
              { $match: { status: 'paid', paid_at: { $gte: since } } },
              { $lookup: { from: 'orders', localField: 'order_id', foreignField: 'id', as: 'order' } },
              {
                $project: {
                  _id: 0,
                  paid_at: 1,
                  order_id: 1,
                  amount: 1,
                  bonus: 1,
                  cost: { $arrayElemAt: ['$order.cost', 0] },
                },
              },
            ])
            .toArray(),
        ])
      },
      ping() {
        return db.command({ ping: 1 })
      },
      close() {
        return client.close()
      },
    }
  }
  return store()
}
module.exports = mongo

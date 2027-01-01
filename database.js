const { DatabaseSync } = require('node:sqlite')

function openDatabase(path = process.env.DB || 'shop.sqlite') {
  const db = new DatabaseSync(path)
  const paymentTable = `    CREATE TABLE IF NOT EXISTS payments(
      code INTEGER PRIMARY KEY, email TEXT NOT NULL REFERENCES users,
      request_key TEXT NOT NULL, order_id TEXT UNIQUE REFERENCES orders,
      method TEXT NOT NULL CHECK(method IN ('wallet','payos','free')),
      amount INTEGER NOT NULL CHECK((amount > 0 AND method!='free') OR (amount=0 AND method='free')),
      status TEXT NOT NULL CHECK(status IN ('creating','pending','paid','cancelled','expired','failed','review')),
      link_id TEXT UNIQUE, link_data TEXT, created INTEGER NOT NULL, paid_at INTEGER,
      held INTEGER NOT NULL DEFAULT 0, bonus INTEGER, campaign TEXT, terms TEXT, accepted INTEGER,
      UNIQUE(email,request_key), CHECK(method='payos' OR order_id IS NOT NULL)
    ) STRICT;
`
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY,email TEXT NOT NULL,public_key TEXT NOT NULL,counter INTEGER,device TEXT,created INTEGER,last_used INTEGER);
    CREATE INDEX IF NOT EXISTS member_passkeys ON passkeys(email);
    CREATE TABLE IF NOT EXISTS push_devices(id TEXT PRIMARY KEY,email TEXT NOT NULL,payload TEXT NOT NULL,session TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_queue(id TEXT PRIMARY KEY,email TEXT NOT NULL,title TEXT,tab TEXT,created INTEGER,attempts INTEGER,due INTEGER);
    CREATE TABLE IF NOT EXISTS watches(id TEXT PRIMARY KEY,email TEXT NOT NULL,product INTEGER,created INTEGER);
    CREATE TABLE IF NOT EXISTS media(id INTEGER PRIMARY KEY,images TEXT NOT NULL,video TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS vouchers(id TEXT PRIMARY KEY, kind TEXT, amount INTEGER, minimum INTEGER, capacity INTEGER, used INTEGER, starts INTEGER, ends INTEGER, enabled INTEGER);
    CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, product INTEGER, email TEXT, stars INTEGER, note TEXT, created INTEGER);
    CREATE TABLE IF NOT EXISTS design(id INTEGER PRIMARY KEY, title TEXT, logo TEXT, color TEXT, zalo TEXT, messenger TEXT, banners TEXT, warning INTEGER);
    CREATE TABLE IF NOT EXISTS warranties(id TEXT PRIMARY KEY, email TEXT, issue TEXT, reply TEXT, state TEXT, created INTEGER, updated INTEGER);
    CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, actor TEXT, action TEXT, created INTEGER);
    CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY, email TEXT, message TEXT, created INTEGER);
    CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, email TEXT, subject TEXT, body TEXT, attempts INTEGER, due INTEGER);
    CREATE TABLE IF NOT EXISTS provider_settings(id INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY, secret TEXT, expires INTEGER, attempts INTEGER);
    CREATE TABLE IF NOT EXISTS campaigns(id TEXT PRIMARY KEY,name TEXT,percent INTEGER,minimum INTEGER,cap INTEGER,starts INTEGER,ends INTEGER,enabled INTEGER);
    CREATE TABLE IF NOT EXISTS suppliers(id TEXT PRIMARY KEY,name TEXT,contact TEXT,note TEXT,active INTEGER,version INTEGER);
    CREATE TABLE IF NOT EXISTS purchases(id TEXT PRIMARY KEY,supplier TEXT,product INTEGER,cost INTEGER,quantity INTEGER,created INTEGER,actor TEXT);
    CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY,created INTEGER,actor TEXT);
    CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,payload TEXT,updated INTEGER);
    CREATE TABLE IF NOT EXISTS traffic_links(id INTEGER PRIMARY KEY, visitor TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS traffic(id TEXT PRIMARY KEY,created INTEGER,seen INTEGER,expires INTEGER);
    CREATE INDEX IF NOT EXISTS traffic_time ON traffic(created);
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users(email TEXT PRIMARY KEY, salt TEXT, hash TEXT);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,email TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,email TEXT,items TEXT,total INTEGER,state TEXT,created INTEGER);

    CREATE TABLE IF NOT EXISTS admins(email TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_sessions(
      token TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES admins, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_invite(
      slot INTEGER PRIMARY KEY CHECK(slot=1), digest TEXT NOT NULL, expires INTEGER NOT NULL
    );
    ${paymentTable}
    CREATE TABLE IF NOT EXISTS wallet_entries(
      code INTEGER PRIMARY KEY REFERENCES payments,
      email TEXT NOT NULL REFERENCES users,
      delta INTEGER NOT NULL CHECK(delta != 0), created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS user_ledger ON wallet_entries(email,created);
    CREATE INDEX IF NOT EXISTS user_orders ON orders(email,created);
    CREATE INDEX IF NOT EXISTS user_payments ON payments(email,created);
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS products(
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, logo TEXT NOT NULL,
      price INTEGER NOT NULL, old INTEGER NOT NULL, months INTEGER NOT NULL,
      category TEXT NOT NULL, description TEXT NOT NULL, active INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE IF NOT EXISTS delivery_units(
      id TEXT PRIMARY KEY, product INTEGER NOT NULL, state TEXT NOT NULL,
      order_id TEXT, payload BLOB NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS delivery_stock ON delivery_units(product,state);
    CREATE INDEX IF NOT EXISTS delivery_orders ON delivery_units(order_id,state);
    CREATE TABLE IF NOT EXISTS storefront(
      id INTEGER PRIMARY KEY CHECK(id=1), name TEXT, registration TEXT, address TEXT, email TEXT, phone TEXT, hours TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS support_messages(
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders, email TEXT NOT NULL,
      author TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS support_buyer ON support_messages(email,created);
    CREATE TABLE IF NOT EXISTS support_images(
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders, data BLOB NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS payos_settings(
      id INTEGER PRIMARY KEY CHECK(id=1), payload BLOB NOT NULL, updated INTEGER NOT NULL
    ) STRICT;
  `)
  for (const [table, column] of [
    ['admins', 'managed'],
    ['products', 'stock'],
    ['products', 'days'],
    ['products', 'locked'],
    ['products', 'reserved'],
    ['payments', 'held'],
  ]) {
    if (
      !db
        .prepare('PRAGMA table_info(' + table + ')')
        .all()
        .some((c) => c.name === column)
    ) {
      db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' INTEGER NOT NULL DEFAULT 0')
    }
  }
  if (
    !db
      .prepare('PRAGMA table_info(products)')
      .all()
      .some((c) => c.name === 'delivery')
  )
    db.exec("ALTER TABLE products ADD COLUMN delivery TEXT NOT NULL DEFAULT 'manual'")
  for (const [table, column, type] of [
    ['media', 'spec', 'TEXT'],
    ['media', 'spec_kind', 'TEXT'],
    ['media', 'count', 'INTEGER'],
    ['wallet_entries', 'sequence', 'INTEGER'],
    ['push_devices', 'expires', 'INTEGER'],
    ['warranties', 'order_id', 'TEXT'],
    ['warranties', 'product', 'INTEGER'],
    ['warranties', 'product_name', 'TEXT'],
    ['support_messages', 'ticket', 'TEXT'],
    ['support_messages', 'stage', 'TEXT'],
    ['support_messages', 'images', 'TEXT'],
    ['products', 'gem_config', 'TEXT'],
    ['products', 'supplier', 'TEXT'],
    ['users', 'gift', 'TEXT'],
    ['vouchers', 'welcome', 'INTEGER'],
    ['payments', 'bonus', 'INTEGER'],
    ['payments', 'campaign', 'TEXT'],
    ['traffic', 'converted', 'INTEGER'],
    ['users', 'blocked', 'INTEGER'],
    ['users', 'photo', 'TEXT'],
    ['users', 'verified', 'INTEGER'],
    ['users', 'google_id', 'TEXT'],
    ['users', 'device', 'TEXT'],
    ['users', 'seen', 'INTEGER'],
    ['admins', 'role', 'TEXT'],
    ['admins', 'disabled', 'INTEGER'],
    ['admins', 'factor', 'TEXT'],
    ['admins', 'factor_binding', 'TEXT'],
    ['admins', 'last_step', 'INTEGER'],
    ['admins', 'device', 'TEXT'],
    ['admins', 'seen', 'INTEGER'],
    ['sessions', 'device', 'TEXT'],
    ['sessions', 'created', 'INTEGER'],
    ['admin_sessions', 'device', 'TEXT'],
    ['admin_sessions', 'created', 'INTEGER'],
    ['products', 'cost', 'INTEGER'],
    ['products', 'source', 'TEXT'],
    ['products', 'rights', 'TEXT'],
    ['products', 'valid_to', 'INTEGER'],
    ['products', 'sale_price', 'INTEGER'],
    ['products', 'sale_start', 'INTEGER'],
    ['products', 'sale_end', 'INTEGER'],
    ['products', 'family', 'INTEGER'],
    ['orders', 'cost', 'INTEGER'],
    ['orders', 'item_costs', 'TEXT'],
    ['orders', 'discount', 'INTEGER'],
    ['orders', 'voucher', 'TEXT'],
    ['orders', 'completed', 'INTEGER'],
    ['products', 'license', 'TEXT'],
    ['products', 'lead', 'TEXT'],
    ['orders', 'seller', 'TEXT'],
    ['users', 'display_name', 'TEXT'],
    ['users', 'avatar', 'TEXT'],
    ['users', 'password_changed', 'INTEGER'],
    ['users', 'terms', 'TEXT'],
    ['users', 'accepted', 'INTEGER'],
    ['payments', 'terms', 'TEXT'],
    ['payments', 'accepted', 'INTEGER'],
  ]) {
    if (
      !db
        .prepare('PRAGMA table_info(' + table + ')')
        .all()
        .some((c) => c.name === column)
    )
      db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + type)
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS managed_admin ON admins(managed) WHERE managed=1')
  // SQLite cannot replace CHECK constraints in place. Copy by name because older
  // databases may have added the optional columns in a different order.
  if (!db.prepare("SELECT sql FROM sqlite_master WHERE name='payments'").get().sql.includes("'free'")) {
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
    try {
      db.exec(paymentTable.replace('EXISTS payments(', 'EXISTS new_payments('))
      const columns = db
        .prepare('PRAGMA table_info(new_payments)')
        .all()
        .map((c) => c.name)
        .join(',')
      db.exec(`INSERT INTO new_payments (${columns}) SELECT ${columns} FROM payments;
        DROP TABLE payments; ALTER TABLE new_payments RENAME TO payments;
        CREATE INDEX user_payments ON payments(email,created);`)
      if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('Invalid payment migration')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    } finally {
      db.exec('PRAGMA foreign_keys=ON')
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS settled_payments ON payments(status,paid_at)')
  return db
}

class ShopError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// Only internal, fixed column names are used as identifiers. Request values are bound separately.
function sqliteStore(db) {
  const where = (filter) =>
    Object.keys(filter).length
      ? ' WHERE ' +
        Object.keys(filter)
          .map((k) => k + '=?')
          .join(' AND ')
      : ''
  let previous = Promise.resolve()
  const store = {
    name: 'SQLite',
    one(table, filter = {}) {
      return db.prepare('SELECT * FROM ' + table + where(filter) + ' LIMIT 1').get(...Object.values(filter))
    },
    count(table, filter) {
      return db.prepare('SELECT COUNT(*) AS n FROM ' + table + where(filter)).get(...Object.values(filter)).n
    },
    rows(table, filter = {}) {
      return db.prepare('SELECT * FROM ' + table + where(filter)).all(...Object.values(filter))
    },
    insert(table, data) {
      const keys = Object.keys(data)
      db.prepare(
        'INSERT INTO ' + table + '(' + keys.join(',') + ') VALUES(' + keys.map(() => '?').join(',') + ')',
      ).run(...Object.values(data))
    },
    update(table, filter, patch) {
      return db
        .prepare(
          'UPDATE ' +
            table +
            ' SET ' +
            Object.keys(patch)
              .map((k) => k + '=?')
              .join(',') +
            where(filter),
        )
        .run(...Object.values(patch), ...Object.values(filter)).changes
    },
    remove(table, filter) {
      return db.prepare('DELETE FROM ' + table + where(filter)).run(...Object.values(filter)).changes
    },
    cleanSessions(table) {
      db.prepare('DELETE FROM ' + table + ' WHERE expires<=?').run(Date.now())
    },
    matchUnits(ids) {
      return db
        .prepare(
          `SELECT u.id,u.product,u.state,u.order_id,p.code FROM delivery_units u
        LEFT JOIN payments p ON p.order_id=u.order_id AND p.status='paid'
        WHERE u.id IN (${ids.map(() => '?').join(',')})`,
        )
        .all(...ids)
    },
    mediaInfo() {
      return db.prepare('SELECT id,video,count,spec_kind FROM media').all()
    },
    soldItems(email) {
      const query =
        "SELECT o.items,o.total FROM orders o JOIN payments p ON p.order_id=o.id WHERE p.status='paid'"
      return email ? db.prepare(query + ' AND o.email=?').all(email) : db.prepare(query).all()
    },
    balance(email) {
      return db.prepare('SELECT COALESCE(SUM(delta),0) AS total FROM wallet_entries WHERE email=?').get(email)
        .total
    },
    // BEGIN IMMEDIATE already serializes wallet changes in SQLite.
    lockWallet() {},
    async transaction(work) {
      const result = previous.then(async () => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const value = await work(store)
          db.exec('COMMIT')
          return value
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      })
      previous = result.catch(() => {})
      return result
    },
    stale(status, before) {
      return db
        .prepare(
          "SELECT * FROM payments WHERE method='payos' AND status=? AND created<? ORDER BY created LIMIT 50",
        )
        .all(status, before)
    },
    latestPayos() {
      return db
        .prepare(
          "SELECT code,link_id,amount FROM payments WHERE method='payos' AND link_id IS NOT NULL ORDER BY created DESC LIMIT 1",
        )
        .get()
    },
    daySales(from, until) {
      return db
        .prepare(
          `SELECT o.items,o.item_costs,o.cost,p.amount FROM payments p JOIN orders o ON p.order_id=o.id
        WHERE p.status='paid' AND p.paid_at>=? AND p.paid_at<? ORDER BY p.paid_at DESC`,
        )
        .all(from, until)
    },
    stats(since) {
      return [
        db.prepare('SELECT converted,created,seen FROM traffic WHERE created>=?').all(since - 86400000),
        db
          .prepare(
            "SELECT p.paid_at,p.order_id,p.amount,p.bonus,o.cost FROM payments p LEFT JOIN orders o ON o.id=p.order_id WHERE p.status='paid' AND p.paid_at>=?",
          )
          .all(since),
      ]
    },
    ping() {
      db.prepare('SELECT 1').get()
    },
    close() {
      db.close()
    },
  }
  return store
}

async function connect(env = process.env) {
  if (env.MONGODB_URI?.trim()) return require('./mongo')(env.MONGODB_URI.trim(), env.MONGODB_DB || 'promart')
  if ((env.RENDER || env.RENDER_EXTERNAL_URL) && env.PROMART_DEMO !== 'true')
    throw new Error('MONGODB_URI is required on Render.')
  return sqliteStore(openDatabase(env.DB))
}
module.exports = { openDatabase, sqliteStore, ShopError, connect }

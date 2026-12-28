const { DatabaseSync } = require('node:sqlite')

function openDatabase(path = process.env.DB || 'shop.sqlite') {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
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
    CREATE TABLE IF NOT EXISTS payments(
      code INTEGER PRIMARY KEY, email TEXT NOT NULL REFERENCES users,
      request_key TEXT NOT NULL, order_id TEXT UNIQUE REFERENCES orders,
      method TEXT NOT NULL CHECK(method IN ('wallet','payos')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      status TEXT NOT NULL CHECK(status IN ('creating','pending','paid','cancelled','expired','failed','review')),
      link_id TEXT UNIQUE, link_data TEXT, created INTEGER NOT NULL, paid_at INTEGER,
      UNIQUE(email,request_key), CHECK(method='payos' OR order_id IS NOT NULL)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS wallet_entries(
      code INTEGER PRIMARY KEY REFERENCES payments,
      email TEXT NOT NULL REFERENCES users,
      delta INTEGER NOT NULL CHECK(delta != 0), created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS user_ledger ON wallet_entries(email,created);
    CREATE INDEX IF NOT EXISTS user_orders ON orders(email,created);
    CREATE INDEX IF NOT EXISTS user_payments ON payments(email,created);
  `)
  return db
}

// All operations inside this section are synchronous, including the balance check.
function atomic(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

function balance(db, email) {
  return db.prepare('SELECT COALESCE(SUM(delta),0) AS total FROM wallet_entries WHERE email=?').get(email)
    .total
}

class ShopError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

module.exports = { openDatabase, atomic, balance, ShopError }

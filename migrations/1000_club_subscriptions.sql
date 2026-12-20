-- This bot shares salon-booking-db. Prefix every table to keep the two bots isolated.
CREATE TABLE IF NOT EXISTS club_plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price >= 0),
  duration_days INTEGER NOT NULL CHECK(duration_days > 0),
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS club_users (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS club_subscriptions (
  id INTEGER PRIMARY KEY,
  telegram_id TEXT NOT NULL UNIQUE REFERENCES club_users(telegram_id),
  plan_id INTEGER REFERENCES club_plans(id),
  plan_name TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','active','expiring','expired','cancelled','grace')),
  starts_at INTEGER,
  ends_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS club_payments (
  id INTEGER PRIMARY KEY,
  subscription_id INTEGER NOT NULL REFERENCES club_subscriptions(id),
  telegram_id TEXT NOT NULL,
  plan_id INTEGER REFERENCES club_plans(id),
  plan_name TEXT NOT NULL,
  duration_days INTEGER NOT NULL,
  provider TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  external_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('created','paid','failed','refunded','manual_review')),
  checkout_url TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  paid_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS club_payments_order ON club_payments(id, status);
CREATE INDEX IF NOT EXISTS club_payments_monthly ON club_payments(status, paid_at);

CREATE TABLE IF NOT EXISTS club_subscription_periods (
  payment_id INTEGER PRIMARY KEY REFERENCES club_payments(id),
  subscription_id INTEGER NOT NULL REFERENCES club_subscriptions(id),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS club_periods_subscription ON club_subscription_periods(subscription_id, ends_at);

CREATE TABLE IF NOT EXISTS club_invites (
  id INTEGER PRIMARY KEY,
  subscription_id INTEGER NOT NULL REFERENCES club_subscriptions(id),
  invite_link TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS club_invites_current ON club_invites(subscription_id, expires_at, revoked_at);

CREATE TABLE IF NOT EXISTS club_notifications (
  id INTEGER PRIMARY KEY,
  subscription_id INTEGER NOT NULL REFERENCES club_subscriptions(id),
  notification_type TEXT NOT NULL CHECK(notification_type IN ('reminder_3d','reminder_1d','expired')),
  reference_ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  sent_at INTEGER,
  UNIQUE(subscription_id, notification_type, reference_ends_at)
);

CREATE TABLE IF NOT EXISTS club_admin_audit (
  id INTEGER PRIMARY KEY,
  admin_telegram_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_telegram_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS club_subscriptions_expiry ON club_subscriptions(status, ends_at);
CREATE INDEX IF NOT EXISTS club_subscriptions_user ON club_subscriptions(telegram_id, status, ends_at);

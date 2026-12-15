CREATE TABLE settings (
  owner TEXT PRIMARY KEY,
  webhook TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  room TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  expires INTEGER NOT NULL,
  UNIQUE (owner, room)
);
--> statement-breakpoint
CREATE TABLE exchanges (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL,
  parent_id TEXT UNIQUE,
  request_key TEXT UNIQUE,
  number INTEGER NOT NULL,
  max_rounds INTEGER NOT NULL,
  outgoing TEXT NOT NULL,
  reply TEXT,
  callback_hash TEXT NOT NULL,
  expires INTEGER NOT NULL,
  state TEXT NOT NULL,
  created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX exchanges_subscription ON exchanges(subscription_id, created);

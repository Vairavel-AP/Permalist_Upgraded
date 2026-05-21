-- ─────────────────────────────────────────────────────────────────────
-- Permalist v3 — Complete Database Schema
-- Run this in your PostgreSQL database:
--   psql -U postgres -d permalist -f queries.sql
-- ─────────────────────────────────────────────────────────────────────

-- Users table (supports both local auth and Google OAuth)
CREATE TABLE IF NOT EXISTS users (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(100),
  email       VARCHAR(255) UNIQUE NOT NULL,
  password    VARCHAR(255),             -- NULL for Google OAuth users
  google_id   VARCHAR(100) UNIQUE,      -- NULL for local users
  avatar      VARCHAR(500),
  auth_method VARCHAR(10) DEFAULT 'local' CHECK (auth_method IN ('local','google')),
  created_at  TIMESTAMP DEFAULT NOW()
);

-- Items table — each task belongs to a user
CREATE TABLE IF NOT EXISTS items (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      VARCHAR(255) NOT NULL,
  priority   VARCHAR(10) DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  category   VARCHAR(50)  DEFAULT 'General',
  due_date   DATE,
  completed  BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Auto-update updated_at on every edit
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE 'plpgsql';

DROP TRIGGER IF EXISTS update_items_updated_at ON items;
CREATE TRIGGER update_items_updated_at
  BEFORE UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Session store (used by connect-pg-simple)
CREATE TABLE IF NOT EXISTS session (
  sid    VARCHAR NOT NULL COLLATE "default",
  sess   JSON    NOT NULL,
  expire TIMESTAMP(6) NOT NULL,
  CONSTRAINT session_pkey PRIMARY KEY (sid)
);
CREATE INDEX IF NOT EXISTS IDX_session_expire ON session (expire);

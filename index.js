import express from "express";
import bodyParser from "body-parser";
import pg from "pg";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import bcrypt from "bcrypt";

// ── Load .env ─────────────────────────────────────────────────────────────────
try {
  const { default: dotenv } = await import("dotenv");
  dotenv.config();
} catch {}

const app        = express();
const port       = process.env.PORT || 3000;
const SALT       = 12;

// ── Database Pool ─────────────────────────────────────────────────────────────
const db = new pg.Pool({
  user:     process.env.DB_USER     || "postgres",
  host:     process.env.DB_HOST     || "localhost",
  database: process.env.DB_NAME     || "permalist",
  password: process.env.DB_PASSWORD || "your_password",
  port:     parseInt(process.env.DB_PORT) || 5433,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined,
});

try {
  await db.query("SELECT 1");
  console.log("✅ Database connected");
} catch (err) {
  console.error("❌ DB connection failed:", err.message);
  process.exit(1);
}

// ── Core Middleware ───────────────────────────────────────────────────────────
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static("public"));
app.set("view engine", "ejs");

// ── Session (stored in PostgreSQL) ────────────────────────────────────────────
const PgStore = connectPgSimple(session);
app.use(session({
  store:             new PgStore({ pool: db, tableName: "session" }),
  secret:            process.env.SESSION_SECRET || "dev-secret-change-me",
  resave:            false,
  saveUninitialized: false,
  cookie: {
    maxAge:   30 * 24 * 60 * 60 * 1000,
    secure:   process.env.NODE_ENV === "production",
    httpOnly: true,
  },
}));

// ── Passport ──────────────────────────────────────────────────────────────────
app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((user, done) => done(null, user.id));

passport.deserializeUser(async (id, done) => {
  try {
    const r = await db.query("SELECT * FROM users WHERE id = $1", [id]);
    done(null, r.rows[0] || false);
  } catch (err) {
    done(err);
  }
});

// Local Strategy
passport.use("local", new LocalStrategy(
  { usernameField: "email", passwordField: "password" },
  async (email, password, done) => {
    try {
      const r = await db.query("SELECT * FROM users WHERE email = $1", [email.toLowerCase().trim()]);
      const user = r.rows[0];
      if (!user)          return done(null, false, { message: "No account found with that email." });
      if (!user.password) return done(null, false, { message: "This email is linked to a Google account. Please sign in with Google." });
      const ok = await bcrypt.compare(password, user.password);
      if (!ok)            return done(null, false, { message: "Incorrect password." });
      return done(null, user);
    } catch (err) {
      return done(err);
    }
  }
));

// Google Strategy
passport.use("google", new GoogleStrategy(
  {
    clientID:     process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL:  process.env.GOOGLE_CALLBACK_URL ,
  },
  async (accessToken, refreshToken, profile, done) => {
    try {
      const email  = profile.emails?.[0]?.value?.toLowerCase();
      const name   = profile.displayName;
      const avatar = profile.photos?.[0]?.value;
      const gid    = profile.id;

      // Already linked with Google
      let r = await db.query("SELECT * FROM users WHERE google_id = $1", [gid]);
      if (r.rows.length > 0) return done(null, r.rows[0]);

      // Email exists (local user) — link Google account
      r = await db.query("SELECT * FROM users WHERE email = $1", [email]);
      if (r.rows.length > 0) {
        const updated = await db.query(
          "UPDATE users SET google_id=$1, avatar=$2, auth_method='google' WHERE id=$3 RETURNING *",
          [gid, avatar, r.rows[0].id]
        );
        return done(null, updated.rows[0]);
      }

      // Brand new user
      const newUser = await db.query(
        "INSERT INTO users (name, email, google_id, avatar, auth_method) VALUES ($1,$2,$3,$4,'google') RETURNING *",
        [name, email, gid, avatar]
      );
      return done(null, newUser.rows[0]);
    } catch (err) {
      return done(err);
    }
  }
));

// ── Helpers ───────────────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  if (req.isAuthenticated()) return next();
  res.redirect("/login");
}

// Simple flash (no extra package needed)
app.use((req, res, next) => {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.user = req.user || null;
  next();
});

function flash(req, type, msg) {
  req.session.flash = { type, msg };
}

function fmtDate(d) {
  if (!d) return null;
  return new Date(d).toISOString().split("T")[0];
}

function isOverdue(dueDate, completed) {
  if (!dueDate || completed) return false;
  return new Date(dueDate) < new Date(new Date().toDateString());
}

const SORT_MAP = {
  id:         "i.id ASC",
  priority:   "CASE i.priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END",
  due_date:   "i.due_date NULLS LAST",
  created_at: "i.created_at ASC",
};

// ══════════════════════════════════════════════════════════════════════════════
// AUTH ROUTES
// ══════════════════════════════════════════════════════════════════════════════

// GET /login
app.get("/login", (req, res) => {
  if (req.isAuthenticated()) return res.redirect("/");
  res.render("auth/login");
});

// POST /login
app.post("/login", (req, res, next) => {
  passport.authenticate("local", (err, user, info) => {
    if (err)   return next(err);
    if (!user) {
      flash(req, "error", info?.message || "Login failed.");
      return res.redirect("/login");
    }
    req.logIn(user, (err) => {
      if (err) return next(err);
      res.redirect("/");
    });
  })(req, res, next);
});

// GET /register
app.get("/register", (req, res) => {
  if (req.isAuthenticated()) return res.redirect("/");
  res.render("auth/register");
});

// POST /register
app.post("/register", async (req, res) => {
  const { name, email, password, confirmPassword } = req.body;
  const clean = email?.toLowerCase().trim();

  if (!name?.trim() || !clean || !password) {
    flash(req, "error", "All fields are required.");
    return res.redirect("/register");
  }
  if (password !== confirmPassword) {
    flash(req, "error", "Passwords do not match.");
    return res.redirect("/register");
  }
  if (password.length < 8) {
    flash(req, "error", "Password must be at least 8 characters.");
    return res.redirect("/register");
  }
  try {
    const exists = await db.query("SELECT id FROM users WHERE email = $1", [clean]);
    if (exists.rows.length > 0) {
      flash(req, "error", "An account with that email already exists.");
      return res.redirect("/register");
    }
    const hash = await bcrypt.hash(password, SALT);
    const r    = await db.query(
      "INSERT INTO users (name, email, password, auth_method) VALUES ($1,$2,$3,'local') RETURNING *",
      [name.trim(), clean, hash]
    );
    req.logIn(r.rows[0], (err) => {
      if (err) return res.redirect("/login");
      flash(req, "success", `Welcome, ${r.rows[0].name}! 🎉`);
      res.redirect("/");
    });
  } catch (err) {
    console.error(err);
    flash(req, "error", "Something went wrong. Please try again.");
    res.redirect("/register");
  }
});

// GET /auth/google
app.get("/auth/google", passport.authenticate("google", { scope: ["profile", "email"] }));

// GET /auth/google/callback
app.get("/auth/google/callback",
  passport.authenticate("google", { failureRedirect: "/login" }),
  (req, res) => {
    flash(req, "success", `Welcome, ${req.user.name}! 👋`);
    res.redirect("/");
  }
);

// POST /logout
app.post("/logout", (req, res) => {
  req.logout(() => res.redirect("/login"));
});

// GET /account
app.get("/account", requireAuth, (req, res) => {
  res.render("auth/account");
});

// POST /account/password
app.post("/account/password", requireAuth, async (req, res) => {
  const { currentPassword, newPassword, confirmNewPassword } = req.body;
  if (!req.user.password) {
    flash(req, "error", "Google accounts cannot change a password here.");
    return res.redirect("/account");
  }
  if (newPassword !== confirmNewPassword) {
    flash(req, "error", "New passwords do not match.");
    return res.redirect("/account");
  }
  if (newPassword.length < 8) {
    flash(req, "error", "Password must be at least 8 characters.");
    return res.redirect("/account");
  }
  try {
    const ok = await bcrypt.compare(currentPassword, req.user.password);
    if (!ok) {
      flash(req, "error", "Current password is incorrect.");
      return res.redirect("/account");
    }
    const hash = await bcrypt.hash(newPassword, SALT);
    await db.query("UPDATE users SET password=$1 WHERE id=$2", [hash, req.user.id]);
    flash(req, "success", "Password updated successfully.");
    res.redirect("/account");
  } catch (err) {
    console.error(err);
    flash(req, "error", "Something went wrong.");
    res.redirect("/account");
  }
});

// POST /account/delete
app.post("/account/delete", requireAuth, async (req, res) => {
  try {
    await db.query("DELETE FROM users WHERE id = $1", [req.user.id]);
    req.logout(() => res.redirect("/login"));
  } catch (err) {
    console.error(err);
    flash(req, "error", "Could not delete account. Try again.");
    res.redirect("/account");
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// TASK ROUTES  (all protected + scoped to req.user.id)
// ══════════════════════════════════════════════════════════════════════════════

// GET /
app.get("/", requireAuth, async (req, res) => {
  try {
    const uid             = req.user.id;
    const { filter = "all", category = "", sort = "id" } = req.query;
    const orderBy         = SORT_MAP[sort] || "i.id ASC";

    let where   = "WHERE i.user_id = $1";
    const params = [uid];

    if (filter === "active")    where += " AND i.completed = FALSE";
    if (filter === "completed") where += " AND i.completed = TRUE";
    if (filter === "overdue")   where += " AND i.completed = FALSE AND i.due_date < CURRENT_DATE";

    if (category) {
      params.push(category);
      where += ` AND i.category = $${params.length}`;
    }

    const [itemsR, catsR, statsR] = await Promise.all([
      db.query(`SELECT * FROM items i ${where} ORDER BY ${orderBy}`, params),
      db.query("SELECT DISTINCT category FROM items WHERE user_id = $1 ORDER BY category", [uid]),
      db.query(`
        SELECT
          COUNT(*)                                                                AS total,
          COUNT(*) FILTER (WHERE completed = TRUE)                               AS completed,
          COUNT(*) FILTER (WHERE completed = FALSE)                              AS active,
          COUNT(*) FILTER (WHERE completed = FALSE AND due_date < CURRENT_DATE)  AS overdue
        FROM items WHERE user_id = $1`, [uid]),
    ]);

    const items = itemsR.rows.map((item) => ({
      ...item,
      due_date: fmtDate(item.due_date),
      overdue:  isOverdue(item.due_date, item.completed),
    }));

    res.render("index", {
      listItems:  items,
      categories: catsR.rows.map((r) => r.category),
      stats:      statsR.rows[0],
      filter, category, sort,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send("Server error.");
  }
});

// POST /add
app.post("/add", requireAuth, async (req, res) => {
  const { newItem, priority = "medium", category = "General", due_date } = req.body;
  if (!newItem?.trim()) return res.redirect("/");
  try {
    await db.query(
      "INSERT INTO items (user_id, title, priority, category, due_date) VALUES ($1,$2,$3,$4,$5)",
      [req.user.id, newItem.trim(), priority, category || "General", due_date || null]
    );
  } catch (err) { console.error(err); }
  res.redirect("/");
});

// POST /edit
app.post("/edit", requireAuth, async (req, res) => {
  const { updatedItemId, updatedItemTitle, updatedPriority, updatedCategory, updatedDueDate } = req.body;
  if (!updatedItemTitle?.trim()) return res.redirect("/");
  try {
    await db.query(
      "UPDATE items SET title=$1, priority=$2, category=$3, due_date=$4 WHERE id=$5 AND user_id=$6",
      [updatedItemTitle.trim(), updatedPriority || "medium", updatedCategory || "General", updatedDueDate || null, updatedItemId, req.user.id]
    );
  } catch (err) { console.error(err); }
  res.redirect("/");
});

// POST /toggle
app.post("/toggle", requireAuth, async (req, res) => {
  try {
    await db.query(
      "UPDATE items SET completed = NOT completed WHERE id=$1 AND user_id=$2",
      [req.body.itemId, req.user.id]
    );
  } catch (err) { console.error(err); }
  res.redirect("/");
});

// POST /delete
app.post("/delete", requireAuth, async (req, res) => {
  try {
    await db.query(
      "DELETE FROM items WHERE id=$1 AND user_id=$2",
      [req.body.deleteItemId, req.user.id]
    );
  } catch (err) { console.error(err); }
  res.redirect("/");
});

// POST /clear-completed
app.post("/clear-completed", requireAuth, async (req, res) => {
  try {
    await db.query("DELETE FROM items WHERE completed=TRUE AND user_id=$1", [req.user.id]);
  } catch (err) { console.error(err); }
  res.redirect("/");
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(port, () => console.log(`🚀 Permalist v3 → http://localhost:${port}`));

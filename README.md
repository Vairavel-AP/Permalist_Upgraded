# Permalist v3 — Todo App with Authentication

Full-stack Node.js todo list with **Google OAuth** and **email/password** login.

## Tech Stack
- **Backend**: Node.js, Express, Passport.js
- **Database**: PostgreSQL (tasks + sessions)
- **Auth**: Passport Local + Google OAuth 2.0
- **Passwords**: bcrypt (12 rounds)
- **Sessions**: express-session + connect-pg-simple
- **Views**: EJS

## Features
- ✅ Register / Login with email & password
- ✅ Login with Google (OAuth 2.0)
- ✅ Per-user task isolation
- ✅ Task priorities (High / Medium / Low)
- ✅ Categories & due dates
- ✅ Overdue detection
- ✅ Filter & sort tasks
- ✅ Account page + password change
- ✅ Delete account
- ✅ Sessions stored in PostgreSQL

---

## Local Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Create your database
```bash
psql -U postgres -c "CREATE DATABASE permalist;"
psql -U postgres -d permalist -f queries.sql
```

### 3. Configure environment
```bash
cp .env.example .env
# Edit .env with your real values
```

### 4. Set up Google OAuth
1. Go to https://console.cloud.google.com
2. Create a project → APIs & Services → Credentials
3. Create OAuth 2.0 Client ID (Web application)
4. Add Authorised redirect URIs:
   - Local:  `http://localhost:3000/auth/google/callback`
   - Render: `https://your-app.onrender.com/auth/google/callback`
5. Copy Client ID and Secret into `.env`

### 5. Generate a session secret
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Paste the output as `SESSION_SECRET` in `.env`

### 6. Run
```bash
npm start
# or for auto-reload:
npm run dev
```

---

## Deploy to Render

1. Push to GitHub
2. Create PostgreSQL on Render → run `queries.sql` in the Query tab
3. Create Web Service → connect repo
   - Build: `npm install`
   - Start: `npm start`
4. Add all env vars from `.env.example` in the Render dashboard
5. For `GOOGLE_CALLBACK_URL` use: `https://your-app.onrender.com/auth/google/callback`
6. Add the Render callback URL to your Google OAuth credentials

---

## File Structure
```
permalist/
├── index.js                  # Server, routes, passport config
├── package.json
├── queries.sql               # DB schema (users, items, session)
├── .env.example
├── .gitignore
├── public/
│   └── styles/
│       ├── main.css          # App styles (B&W theme)
│       └── auth.css          # Login/Register/Account styles
└── views/
    ├── index.ejs             # Main todo page
    ├── partials/
    │   ├── header.ejs
    │   └── footer.ejs
    └── auth/
        ├── login.ejs
        ├── register.ejs
        └── account.ejs
```

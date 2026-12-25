"use strict";
const express = require("express");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { db, mode, encryptionKey, jwtSecret, recordActivity } = require("./db");
const { decrypt } = require("./encryption");

const app = express();
const VULNERABLE = mode === "vulnerable";
const host = "127.0.0.1"; // NEVER expose the intentionally vulnerable demo externally.
const port = Number(process.env.PORT || (VULNERABLE ? 3101 : 3100));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid port");

// Sliding-window in-memory rate limiter (active in Secure mode to mitigate API4 request flooding).
const rateBuckets = new Map();
function rateLimit({ windowMs, max, label }) {
  return (req, res, next) => {
    if (VULNERABLE) return next();
    const key = `${label}:${req.ip}:${req.user?.id || "anon"}`;
    const now = Date.now();
    const hits = (rateBuckets.get(key) || []).filter(ts => now - ts < windowMs);
    if (hits.length >= max) {
      const retrySec = Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
      res.setHeader("Retry-After", String(retrySec));
      return fail(res, 429, `Too many requests (${max}/${Math.round(windowMs / 1000)}s). Retry after ${retrySec}s`);
    }
    hits.push(now);
    rateBuckets.set(key, hits);
    return next();
  };
}

app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" })); // operational ceiling: safe even in vulnerable mode
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

function fail(res, status, message) { return res.status(status).json({ message }); }
function safeString(value, max = 100) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function docRow(row) {
  if (!row) return null;
  const out = {
    id: row.id,
    owner_id: row.owner_id,
    title: row.title,
    content: row.content,
    is_public: Boolean(row.is_public),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (row.owner_username) out.owner_username = row.owner_username;
  return out;
}

function auth(req, res, next) {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "");
  if (!match) return fail(res, 401, "Missing Bearer token");
  try {
    const payload = jwt.verify(match[1], jwtSecret, { algorithms: ["HS256"] });
    const user = db.prepare("SELECT id,username,email,full_name,role FROM users WHERE id = ?").get(payload.userId);
    if (!user) return fail(res, 401, "Account not found");
    req.user = user;
    next();
  } catch {
    return fail(res, 401, "Invalid or expired token");
  }
}

app.get("/api/config", (_req, res) => res.json({
  mode,
  label: VULNERABLE ? "Chế độ có lỗ hổng (chỉ localhost)" : "Chế độ đã khắc phục",
}));
app.get("/api/health", (_req, res) => res.json({ status: "ok", message: "DocVault API is running", mode }));

app.post("/api/register", async (req, res) => {
  const username = safeString(req.body?.username, 40).toLowerCase();
  const email = safeString(req.body?.email, 120).toLowerCase();
  const fullName = safeString(req.body?.full_name, 120);
  const password = req.body?.password;
  if (!/^[a-z0-9_]{3,40}$/.test(username) || !/^\S+@\S+\.\S+$/.test(email) || !fullName || typeof password !== "string" || password.length < 8 || password.length > 128) {
    return fail(res, 400, "Username, email, full name or password is invalid");
  }
  if (db.prepare("SELECT id FROM users WHERE username = ? OR email = ?").get(username, email)) {
    return fail(res, 409, "Username or email already exists");
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const result = db.prepare("INSERT INTO users(username,email,full_name,password_hash,role) VALUES (?,?,?,?,?)")
    .run(username, email, fullName, passwordHash, "USER");
  const newId = Number(result.lastInsertRowid);
  recordActivity(newId, "REGISTER", "Tài khoản mới", `Khởi tạo tài khoản @${username}`);
  return res.status(201).json({ id: newId, username, role: "USER" });
});

// API2:2023 Broken Authentication:
// Realistic Node.js flaw in vulnerable mode: developer forgot `await` on `bcrypt.compare()`,
// evaluating a Promise object which is always truthy instead of the boolean comparison result.
app.post("/api/login", async (req, res) => {
  const username = safeString(req.body?.username, 40).toLowerCase();
  const password = req.body?.password;
  const user = db.prepare("SELECT id,username,password_hash FROM users WHERE username = ?").get(username);
  if (!user) return fail(res, 401, "Invalid credentials");

  let passwordValid = false;
  if (VULNERABLE) {
    // VULNERABILITY: Missing `await` — bcrypt.compare returns a truthy Promise!
    const pendingCheck = bcrypt.compare(typeof password === "string" ? password : "", user.password_hash);
    pendingCheck.catch(() => {});
    passwordValid = Boolean(pendingCheck);
  } else {
    passwordValid = typeof password === "string" && await bcrypt.compare(password, user.password_hash);
  }
  if (!passwordValid) return fail(res, 401, "Invalid credentials");

  recordActivity(user.id, "LOGIN", "Phiên làm việc", `Đăng nhập tài khoản @${user.username}`);
  const token = jwt.sign({ userId: user.id }, jwtSecret, { algorithm: "HS256", expiresIn: "15m" });
  return res.json({ message: "Login successful", token });
});

// API3:2023 Excessive Data Exposure:
// Vulnerable mode returns the full DB user record + decrypted sensitive attributes instead of a clean DTO.
app.get("/api/profile", auth, (req, res) => {
  if (VULNERABLE) {
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    return res.json({
      ...user,
      phone: decrypt(user.phone_encrypted, encryptionKey),
      national_id: decrypt(user.national_id_encrypted, encryptionKey),
    });
  }
  return res.json({
    id: req.user.id,
    username: req.user.username,
    full_name: req.user.full_name,
    email: req.user.email,
    role: req.user.role,
  });
});

// Lists user's own documents plus any document marked public (`is_public = 1`).
app.get("/api/documents", auth, (req, res) => {
  const rows = db.prepare(`
    SELECT d.*, u.username AS owner_username
    FROM documents d
    JOIN users u ON u.id = d.owner_id
    WHERE d.owner_id = ? OR d.is_public = 1
    ORDER BY d.id DESC
  `).all(req.user.id);
  return res.json({ documents: rows.map(docRow) });
});

// SQL Injection (OWASP Injection):
// Vulnerable mode concatenates untrusted search text `q` into SQL; secure mode uses bound parameters.
app.get("/api/documents/search", auth, (req, res) => {
  const q = safeString(req.query.q, 90);
  if (!q) return res.json({ documents: [] });
  try {
    let rows;
    if (VULNERABLE) {
      const sql = `SELECT d.*, u.username AS owner_username FROM documents d JOIN users u ON u.id = d.owner_id WHERE (d.owner_id = ${req.user.id} OR d.is_public = 1) AND d.title LIKE '%${q}%' ORDER BY d.id DESC LIMIT 30`;
      rows = db.prepare(sql).all(); // VULNERABILITY: SQL string concatenation.
    } else {
      const like = `%${q}%`;
      rows = db.prepare(`
        SELECT d.*, u.username AS owner_username
        FROM documents d
        JOIN users u ON u.id = d.owner_id
        WHERE (d.owner_id = ? OR d.is_public = 1) AND d.title LIKE ?
        ORDER BY d.id DESC LIMIT 30
      `).all(req.user.id, like);
    }
    recordActivity(req.user.id, "SEARCH_DOC", "Kho tài liệu", `Tìm kiếm: "${q.slice(0, 40)}"`);
    return res.json({ documents: rows.map(docRow) });
  } catch {
    return fail(res, 400, "Search input could not be processed");
  }
});

app.post("/api/documents", auth, (req, res) => {
  const title = safeString(req.body?.title, 120);
  const content = safeString(req.body?.content, 4000);
  if (!title) return fail(res, 400, "Title is required");
  const result = db.prepare("INSERT INTO documents(owner_id,title,content) VALUES(?,?,?)").run(req.user.id, title, content);
  const newId = Number(result.lastInsertRowid);
  recordActivity(req.user.id, "CREATE_DOC", `Tài liệu #${newId}`, `Tạo mới: ${title}`);
  const row = db.prepare(`
    SELECT d.*, u.username AS owner_username
    FROM documents d JOIN users u ON u.id = d.owner_id
    WHERE d.id = ?
  `).get(newId);
  return res.status(201).json(docRow(row));
});

// API1:2023 BOLA:
// Vulnerable mode omits ownership/visibility check; Secure mode allows only owner OR public documents (`is_public = 1`).
app.get("/api/documents/:id", auth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, "Invalid document ID");
  const row = db.prepare(`
    SELECT d.*, u.username AS owner_username
    FROM documents d JOIN users u ON u.id = d.owner_id
    WHERE d.id = ?
  `).get(id);
  if (!row) return fail(res, 404, "Document not found");
  if (!VULNERABLE && row.owner_id !== req.user.id && !row.is_public) {
    return fail(res, 403, "Access denied");
  }
  recordActivity(req.user.id, "VIEW_DOC", `Tài liệu #${id}`, `Mở xem: ${row.title}`);
  return res.json(docRow(row));
});

// API3:2023 Mass Assignment:
// Vulnerable mode accepts protected fields (`owner_id`, `is_public`) from client JSON;
// Secure mode strictly enforces the allowlist `["title", "content"]`.
app.patch("/api/documents/:id", auth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, "Invalid document ID");
  const row = db.prepare("SELECT * FROM documents WHERE id = ?").get(id);
  if (!row) return fail(res, 404, "Document not found");
  if (row.owner_id !== req.user.id) return fail(res, 403, "Access denied");
  const input = req.body || {};
  if (!VULNERABLE && Object.keys(input).some(k => !["title", "content"].includes(k))) {
    return fail(res, 400, "Only title and content can be modified");
  }
  const title = input.title === undefined ? row.title : safeString(input.title, 120);
  const content = input.content === undefined ? row.content : safeString(input.content, 4000);
  if (!title) return fail(res, 400, "Title is required");
  let ownerId = row.owner_id;
  let isPublic = row.is_public;
  if (VULNERABLE) {
    if (input.owner_id !== undefined) {
      const proposed = Number(input.owner_id);
      if (!Number.isSafeInteger(proposed) || !db.prepare("SELECT id FROM users WHERE id = ?").get(proposed)) {
        return fail(res, 400, "Invalid owner_id");
      }
      ownerId = proposed; // VULNERABILITY: untrusted client changes ownership.
    }
    if (input.is_public !== undefined) isPublic = input.is_public ? 1 : 0; // VULNERABILITY: untrusted client publishes private doc.
  }
  db.prepare("UPDATE documents SET title=?,content=?,owner_id=?,is_public=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
    .run(title, content, ownerId, isPublic, id);
  recordActivity(req.user.id, "UPDATE_DOC", `Tài liệu #${id}`, `Cập nhật: ${title}`);
  const updated = db.prepare(`
    SELECT d.*, u.username AS owner_username
    FROM documents d JOIN users u ON u.id = d.owner_id
    WHERE d.id = ?
  `).get(id);
  return res.json(docRow(updated));
});

app.delete("/api/documents/:id", auth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, "Invalid document ID");
  const row = db.prepare("SELECT owner_id, title FROM documents WHERE id=?").get(id);
  if (!row) return fail(res, 404, "Document not found");
  if (row.owner_id !== req.user.id) return fail(res, 403, "Access denied");
  db.prepare("DELETE FROM documents WHERE id=?").run(id);
  recordActivity(req.user.id, "DELETE_DOC", `Tài liệu #${id}`, `Đã xóa: ${row.title}`);
  return res.json({ message: "Document deleted" });
});

// API5:2023 BFLA:
// Frontend hides the Admin menu for non-ADMIN users, but vulnerable mode forgets to enforce role on backend.
app.get("/api/admin/stats", auth, (req, res) => {
  if (!VULNERABLE && req.user.role !== "ADMIN") return fail(res, 403, "Admin access required");
  const users = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  const docs = db.prepare("SELECT COUNT(*) AS n FROM documents").get().n;
  const byOwner = db.prepare(`
    SELECT u.username, COUNT(d.id) AS document_count
    FROM users u LEFT JOIN documents d ON d.owner_id = u.id
    GROUP BY u.id ORDER BY u.id
  `).all();
  return res.json({ total_users: users, total_documents: docs, documents_by_user: byOwner });
});

app.get("/api/admin/documents", auth, (req, res) => {
  if (!VULNERABLE && req.user.role !== "ADMIN") return fail(res, 403, "Admin access required");
  const rows = db.prepare(`
    SELECT d.*, u.username AS owner_username
    FROM documents d JOIN users u ON u.id = d.owner_id
    ORDER BY d.id ASC
  `).all();
  return res.json({ documents: rows.map(docRow) });
});

app.patch("/api/admin/documents/:id/visibility", auth, (req, res) => {
  if (!VULNERABLE && req.user.role !== "ADMIN") return fail(res, 403, "Admin access required");
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, "Invalid document ID");
  const row = db.prepare("SELECT * FROM documents WHERE id = ?").get(id);
  if (!row) return fail(res, 404, "Document not found");
  const isPublic = req.body?.is_public ? 1 : 0;
  db.prepare("UPDATE documents SET is_public = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(isPublic, id);
  recordActivity(req.user.id, "ADMIN_VISIBILITY", `Tài liệu #${id}`, `Đặt trạng thái ${isPublic ? "Public" : "Private"}`);
  const updated = db.prepare(`
    SELECT d.*, u.username AS owner_username
    FROM documents d JOIN users u ON u.id = d.owner_id
    WHERE d.id = ?
  `).get(id);
  return res.json(docRow(updated));
});

// Live user activity log feed (returns latest 15 recent events of the logged-in user).
app.get("/api/activity", auth, (req, res) => {
  const rows = db.prepare(`
    SELECT id, action, target, detail, created_at
    FROM activity_logs
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 15
  `).all(req.user.id);
  return res.json({ logs: rows });
});

// API4:2023 Unrestricted Resource Consumption — Tamper-Evident Audit Log Export:
// Exports `limit` (or `count`) activity log entries with a cryptographic SHA-256 hash chain
// (~1ms/entry) so auditors can verify log integrity.
// - Normal UI dropdown (10 / 20 / 50 rows): ~10-55ms (fast and responsive).
// - Vulnerable mode lacks both business cap (>50) and rate limiting: tampered large `limit` (e.g. 4000)
//   blocks Node.js's single-threaded Event Loop for ~3-4s so concurrent probes visibly hang/timeout,
//   while a hard demo safety ceiling (6000) keeps the laptop safe and self-recovering.
// - Secure mode enforces limit <= 50 (HTTP 413) AND sliding-window rate limiting (HTTP 429).
const activityExportRateLimit = rateLimit({ windowMs: 15_000, max: 20, label: "activity-export" });

function handleActivityExport(req, res) {
  const rawLimit = req.body?.limit !== undefined ? req.body.limit : req.body?.count;
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    return fail(res, 400, "Limit must be a positive integer");
  }
  if (limit > 6000) return fail(res, 413, "Demo safety ceiling: max 6000");
  if (!VULNERABLE && limit > 50) {
    return fail(res, 413, "Business limit: max 50 log entries per export");
  }

  const started = performance.now();
  const storedLogs = db.prepare(`
    SELECT id, action, target, detail, created_at
    FROM activity_logs
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(req.user.id, Math.min(limit, 200));

  const fallbackPool = storedLogs.length
    ? storedLogs
    : [{ id: 0, action: "LOGIN", target: "Phiên làm việc", detail: `Đăng nhập @${req.user.username}`, created_at: new Date().toISOString().slice(0, 19).replace("T", " ") }];

  // Compute tamper-evident hash chain across all requested audit rows
  let prevHash = "GENESIS";
  const entries = new Array(limit);
  for (let i = 0; i < limit; i++) {
    const src = i < storedLogs.length ? storedLogs[i] : fallbackPool[i % fallbackPool.length];
    const sourceTag = i < storedLogs.length ? "LIVE" : `ARCHIVE-${Math.floor(i / fallbackPool.length)}`;
    const payload = `${prevHash}|${req.user.id}|${i + 1}|${src.action}|${src.target}|${sourceTag}`;
    const signature = crypto.pbkdf2Sync(payload, "docvault-audit-chain", 6000, 12, "sha256").toString("hex");
    prevHash = signature;
    entries[i] = {
      index: i + 1,
      action: src.action,
      target: src.target,
      detail: i < storedLogs.length ? src.detail : `${src.detail} (bản lưu trữ #${i + 1})`,
      created_at: src.created_at,
      signature: signature.slice(0, 16),
    };
  }
  const durationMs = Math.round(performance.now() - started);
  // Keep both `limit`/`entries` and legacy `count`/`items` keys for full compatibility
  return res.json({
    limit,
    count: limit,
    duration_ms: durationMs,
    chain_head: prevHash.slice(0, 16),
    entries,
    items: entries,
  });
}

app.post("/api/activity/export", auth, activityExportRateLimit, handleActivityExport);
app.post("/api/reports/preview", auth, activityExportRateLimit, handleActivityExport); // backward-compatible alias

// Serve the enterprise SPA shell (note: /lab remains accessible via direct URL for quick verification).
const publicDir = path.resolve(__dirname, "../public");
app.use(express.static(publicDir, { index: false }));
app.get(/^\/(?:|login|register|dashboard|documents|documents\/\d+|activity|reports|profile|admin|lab)\/?$/, (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});
app.use((req, res) => fail(res, 404, "Route not found"));
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.too.large") return fail(res, 413, "Request JSON too large");
  if (err instanceof SyntaxError && "body" in err) return fail(res, 400, "Malformed JSON");
  console.error("Request error:", err?.message);
  return fail(res, 500, "Internal error");
});

app.listen(port, host, () => {
  console.log(`\nDocVault API Server (${mode.toUpperCase()})`);
  console.log(`Website: http://${host}:${port}/`);
  console.log("Localhost only. NEVER deploy vulnerable mode or sample credentials to production.\n");
});

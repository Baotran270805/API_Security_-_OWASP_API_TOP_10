"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const { DatabaseSync } = require("node:sqlite");
const { getKey, encrypt } = require("./encryption");

const mode = process.env.LAB_MODE === "vulnerable" ? "vulnerable" : "secure";
const dataDir = path.join(__dirname, "data", mode);
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "lab.db"));
db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
const encryptionKey = getKey(dataDir);

function getJwtSecret() {
  const secretPath = path.join(dataDir, "jwt-secret.bin");
  if (!fs.existsSync(secretPath)) {
    fs.writeFileSync(secretPath, crypto.randomBytes(48), { mode: 0o600, flag: "wx" });
  }
  return fs.readFileSync(secretPath).toString("hex");
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'USER',
      phone_encrypted TEXT NOT NULL DEFAULT '',
      national_id_encrypted TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      is_public INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const existingUsers = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (!existingUsers) {
    const addUser = db.prepare(`INSERT INTO users
      (id,username,email,full_name,password_hash,role,phone_encrypted,national_id_encrypted)
      VALUES (?,?,?,?,?,?,?,?)`);
    addUser.run(1, "alice", "alice@example.test", "Alice Nguyen", bcrypt.hashSync("Alice@123", 10), "USER", encrypt("DEMO-PHONE-01", encryptionKey), encrypt("DEMO-ID-A001", encryptionKey));
    addUser.run(2, "bob", "bob@example.test", "Bob Tran", bcrypt.hashSync("Bob@123", 10), "USER", encrypt("DEMO-PHONE-02", encryptionKey), encrypt("DEMO-ID-B002", encryptionKey));
    addUser.run(3, "admin", "admin@example.test", "System Admin", bcrypt.hashSync("Admin@123", 10), "ADMIN", encrypt("DEMO-PHONE-03", encryptionKey), encrypt("DEMO-ID-C003", encryptionKey));

    const addDoc = db.prepare("INSERT INTO documents (id,owner_id,title,content,is_public) VALUES (?,?,?,?,?)");
    addDoc.run(101, 1, "Báo cáo bảo mật API", "Tài liệu riêng của Alice: ghi chú về JWT và xác thực.", 0);
    addDoc.run(102, 2, "Kế hoạch nghiên cứu Bob", "Tài liệu riêng của Bob: chỉ Bob có quyền xem.", 0);
    addDoc.run(103, 1, "Checklist kiểm thử", "Kiểm thử đăng nhập, phân quyền, dữ liệu trả về.", 0);
    addDoc.run(104, 3, "Tài liệu quản trị", "Tài liệu phục vụ đội quản trị hệ thống.", 0);
  }

  const existingLogs = db.prepare("SELECT COUNT(*) AS n FROM activity_logs").get().n;
  if (!existingLogs) {
    const addLog = db.prepare("INSERT INTO activity_logs (user_id, action, target, detail, created_at) VALUES (?,?,?,?,?)");
    const seedLogs = [
      [1, "LOGIN", "Phiên làm việc", "Đăng nhập thành công vào DocVault", "2026-11-10 08:30:12"],
      [1, "CREATE_DOC", "Tài liệu #101", "Tạo mới: Báo cáo bảo mật API", "2026-11-10 08:34:05"],
      [1, "VIEW_DOC", "Tài liệu #101", "Mở xem chi tiết tài liệu #101", "2026-11-10 08:40:19"],
      [1, "CREATE_DOC", "Tài liệu #103", "Tạo mới: Checklist kiểm thử", "2026-11-10 08:45:41"],
      [1, "UPDATE_DOC", "Tài liệu #103", "Cập nhật nội dung checklist kiểm thử", "2026-11-10 08:52:08"],
      [1, "SEARCH_DOC", "Kho tài liệu", "Tìm kiếm từ khóa: \"bảo mật\"", "2026-11-10 09:05:33"],
      [1, "VIEW_PROFILE", "Hồ sơ cá nhân", "Kiểm tra thông tin tài khoản", "2026-11-10 09:12:47"],
      [1, "VIEW_DOC", "Tài liệu #103", "Mở xem chi tiết tài liệu #103", "2026-11-10 09:20:15"],
      [1, "EXPORT_LOG", "Nhật ký hoạt động", "Xuất 10 dòng nhật ký đối soát", "2026-11-10 09:35:00"],
      [1, "UPDATE_DOC", "Tài liệu #101", "Chỉnh sửa ghi chú xác thực JWT", "2026-11-10 09:48:22"],
      [2, "LOGIN", "Phiên làm việc", "Đăng nhập thành công vào DocVault", "2026-11-10 08:50:00"],
      [2, "CREATE_DOC", "Tài liệu #102", "Tạo mới: Kế hoạch nghiên cứu Bob", "2026-11-10 08:51:35"],
      [2, "VIEW_DOC", "Tài liệu #102", "Mở xem chi tiết tài liệu #102", "2026-11-10 09:15:10"],
      [3, "LOGIN", "Phiên quản trị", "Quản trị viên đăng nhập hệ thống", "2026-11-10 08:15:00"],
      [3, "CREATE_DOC", "Tài liệu #104", "Tạo mới: Tài liệu quản trị", "2026-11-10 08:20:44"],
      [3, "ADMIN_AUDIT", "Bảng quản trị", "Kiểm tra thống kê tài liệu định kỳ", "2026-11-10 09:00:00"],
    ];
    for (const row of seedLogs) addLog.run(...row);
  }
}

function recordActivity(userId, action, target, detail = "") {
  try {
    db.prepare("INSERT INTO activity_logs (user_id, action, target, detail) VALUES (?,?,?,?)")
      .run(userId, action, target, String(detail).slice(0, 200));
  } catch {
    // Non-blocking audit logging: never break main business flow.
  }
}

initDatabase();
module.exports = { db, mode, dataDir, encryptionKey, jwtSecret: getJwtSecret(), recordActivity };

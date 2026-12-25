"use strict";
const app = document.getElementById("app");
const nav = document.getElementById("nav-list");
const modeBadge = document.getElementById("mode-badge");
const accountDisplay = document.getElementById("account-display");
const breadcrumb = document.getElementById("breadcrumb");
const toastEl = document.getElementById("toast");
let labConfig = { mode: "secure" };
let currentUser = null;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
}
function notify(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  window.setTimeout(() => toastEl.classList.remove("show"), 3600);
}
function getToken() { return sessionStorage.getItem("lab_token"); }
function logout() { sessionStorage.removeItem("lab_token"); location.href = "/login"; }

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (getToken()) headers.Authorization = `Bearer ${getToken()}`;
  let response;
  try { response = await fetch(path, { ...options, headers, cache: "no-store" }); }
  catch { throw Object.assign(new Error("Không kết nối được máy chủ"), { status: 0 }); }
  let data;
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) throw Object.assign(new Error(data.message || `HTTP ${response.status}`), { status: response.status, data });
  return data;
}

function head(kicker, title, desc, action = "") {
  return `<section class="page-head"><div><div class="eyebrow">${esc(kicker)}</div><h1>${esc(title)}</h1><p>${esc(desc)}</p></div>${action}</section>`;
}
function cardTitle(title, extra = "") { return `<div class="card-title"><h2>${esc(title)}</h2>${extra}</div>`; }
function resultMarkup(data) { return `<pre class="api-response">${esc(JSON.stringify(data, null, 2))}</pre>`; }

function documentItem(d) {
  const isMine = currentUser && d.owner_id === currentUser.id;
  const ownerLabel = isMine ? "Của bạn" : (d.owner_username ? `Bởi @${d.owner_username}` : `Owner #${d.owner_id}`);
  const visTag = d.is_public
    ? `<span class="tag teal">Public</span>`
    : `<span class="tag">Private</span>`;
  return `<article class="doc-item">
    <div>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <h3 style="margin:0">${esc(d.title)}</h3>
        ${visTag}
      </div>
      <p>${esc(String(d.content || "").slice(0, 140))}</p>
      <div class="doc-item-meta">Mã #${d.id} · ${esc(ownerLabel)}</div>
    </div>
    <a class="btn secondary small" href="/documents/${d.id}">Mở tài liệu →</a>
  </article>`;
}

function showError(error, defaultMessage = "Đã xảy ra lỗi") { notify(error?.message || defaultMessage); }
function setContent(html) { app.innerHTML = html; }
function wireLogout() { document.querySelector("#logout-btn")?.addEventListener("click", logout); }

function setupNav() {
  const path = location.pathname;
  // Realistic enterprise sidebar: Admin link is ONLY rendered for ADMIN users; /lab is hidden from normal navigation.
  const navItems = [
    ["/dashboard", "⌂", "Tổng quan"],
    ["/documents", "▤", "Tài liệu"],
    ["/activity", "◫", "Nhật ký hoạt động"],
    ["/profile", "◉", "Hồ sơ cá nhân"],
  ];
  if (currentUser?.role === "ADMIN") {
    navItems.push(["/admin", "▥", "Quản trị"]);
  }
  nav.innerHTML = navItems.map(([href, icon, text]) =>
    `<a href="${href}" class="${path === href || (href === "/documents" && path.startsWith("/documents/")) ? "active" : ""}"><span class="nav-icon">${icon}</span>${esc(text)}</a>`
  ).join("") +
    (getToken()
      ? `<button id="logout-btn" class="btn secondary" style="margin-top:20px;justify-content:start">⇥ &nbsp; Đăng xuất</button>`
      : `<a href="/login" class="btn secondary" style="margin-top:20px">Đăng nhập</a>`);
  wireLogout();
  document.getElementById("mobile-menu").addEventListener("click", () => document.querySelector(".sidebar").classList.toggle("open"));

  // Keep normal pages free of artificial lab warning badges; only reveal mode inside hidden /lab page.
  if (path.replace(/\/$/, "") === "/lab") {
    modeBadge.textContent = labConfig.mode === "vulnerable" ? "● VULNERABLE MODE" : "● SECURE MODE";
    modeBadge.classList.toggle("danger", labConfig.mode === "vulnerable");
  } else {
    modeBadge.textContent = "● Hệ thống sẵn sàng";
    modeBadge.classList.remove("danger");
  }
  accountDisplay.textContent = currentUser ? `${currentUser.full_name} · ${currentUser.role}` : "Chưa đăng nhập";
}

function protect() {
  if (getToken()) return true;
  location.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
  return false;
}

async function loadUser() {
  if (!getToken()) return;
  try {
    const result = await api("/api/profile");
    currentUser = {
      id: result.id,
      username: result.username,
      full_name: result.full_name,
      role: result.role || "USER",
    };
  } catch (e) {
    if (e.status === 401) sessionStorage.removeItem("lab_token");
  }
}

async function pageHome() {
  if (!protect()) return;
  breadcrumb.textContent = "Tổng quan";
  const [health, docs] = await Promise.all([api("/api/health"), api("/api/documents")]);
  const rows = docs.documents || [];
  const mineCount = rows.filter(d => d.owner_id === currentUser?.id).length;
  const publicCount = rows.filter(d => d.is_public).length;
  setContent(`
    <section class="hero">
      <div>
        <div class="eyebrow">DOCVAULT WORKSPACE</div>
        <h1>Quản lý &amp; tra cứu tài liệu nội bộ tập trung.</h1>
        <p>Xin chào ${esc(currentUser?.full_name || "")}. Bạn có thể tạo mới, tìm kiếm tài liệu cá nhân, theo dõi tài liệu công khai và tra cứu nhật ký hoạt động của tài khoản.</p>
        <div class="btn-row">
          <a class="btn" href="/documents">Mở kho tài liệu →</a>
          <a class="btn secondary" href="/activity">Nhật ký hoạt động</a>
        </div>
      </div>
      <div class="hero-stats">
        <div class="hero-stat"><strong>${String(mineCount).padStart(2, "0")}</strong><small>Tài liệu của bạn</small></div>
        <div class="hero-stat"><strong>${String(publicCount).padStart(2, "0")}</strong><small>Tài liệu công khai</small></div>
      </div>
    </section>
    <section class="grid grid-3">
      <div class="card stat-card"><span class="stat-icon">◈</span><span class="label">Trạng thái dịch vụ</span><strong>${health.status === "ok" ? "Online" : "Offline"}</strong><span class="sub">API phản hồi bình thường</span></div>
      <div class="card stat-card"><span class="stat-icon">▤</span><span class="label">Tổng tài liệu truy cập được</span><strong>${rows.length}</strong><span class="sub">Gồm tài liệu cá nhân &amp; công khai</span></div>
      <div class="card stat-card"><span class="stat-icon">◉</span><span class="label">Vai trò tài khoản</span><strong>${esc(currentUser?.role || "USER")}</strong><span class="sub">@${esc(currentUser?.username || "")}</span></div>
    </section>
    <div class="section-head">
      <div><h2>Tài liệu gần đây</h2><p>Danh sách tài liệu thuộc sở hữu của bạn và tài liệu được chia sẻ công khai</p></div>
      <a href="/documents" class="btn secondary small">Xem tất cả</a>
    </div>
    <section class="doc-list">${rows.length ? rows.slice(0, 5).map(documentItem).join("") : `<div class="card empty">Chưa có tài liệu nào.</div>`}</section>
  `);
}

function pageLogin() {
  breadcrumb.textContent = "Đăng nhập";
  setContent(`
    <div class="auth-grid">
      <div class="auth-aside">
        <div class="eyebrow">DOCVAULT PORTAL</div>
        <h1>Không gian lưu trữ tài liệu cho đội ngũ.</h1>
        <p>Đăng nhập bằng tài khoản nội bộ để quản lý tài liệu dự án, tra cứu văn bản được phê duyệt công khai và tạo báo cáo định kỳ.</p>
      </div>
      <form id="login-form" class="card auth-card">
        <div class="eyebrow">SIGN IN</div>
        <h2>Đăng nhập tài khoản</h2>
        <p>Nhập tên đăng nhập và mật khẩu để truy cập hệ thống.</p>
        <div class="form-field"><label for="username">Tên đăng nhập</label><input id="username" name="username" required autocomplete="username" placeholder="Nhập username"></div>
        <div class="form-field"><label for="password">Mật khẩu</label><input id="password" name="password" type="password" required autocomplete="current-password" placeholder="Nhập mật khẩu"></div>
        <button class="btn" type="submit" style="width:100%">Đăng nhập →</button>
        <div class="hr"></div>
        <div class="form-help">Chưa có tài khoản? <a class="table-link" href="/register">Đăng ký tài khoản mới</a>.</div>
      </form>
    </div>
  `);
  document.querySelector("#login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const data = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      sessionStorage.setItem("lab_token", data.token);
      const next = new URLSearchParams(location.search).get("next");
      location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
    } catch (e) { showError(e); }
  });
}

function pageRegister() {
  breadcrumb.textContent = "Đăng ký";
  setContent(`
    <div class="auth-grid">
      <div class="auth-aside">
        <div class="eyebrow">CREATE ACCOUNT</div>
        <h1>Đăng ký tài khoản thành viên.</h1>
        <p>Tài khoản mới được cấp quyền nhân viên tiêu chuẩn để tạo, quản lý tài liệu cá nhân và xem tài liệu công khai trong tổ chức.</p>
      </div>
      <form id="register-form" class="card auth-card">
        <h2>Tạo tài khoản</h2>
        <p>Điền đầy đủ thông tin cá nhân để khởi tạo tài khoản.</p>
        <div class="form-field"><label>Họ tên hiển thị</label><input name="full_name" required maxlength="120" placeholder="Nguyễn Văn A"></div>
        <div class="form-field"><label>Tên đăng nhập</label><input name="username" required pattern="[A-Za-z0-9_]{3,40}" placeholder="nguyenvana"></div>
        <div class="form-field"><label>Email</label><input name="email" required type="email" placeholder="nguyenvana@company.vn"></div>
        <div class="form-field"><label>Mật khẩu</label><input name="password" required type="password" minlength="8" placeholder="Ít nhất 8 ký tự"></div>
        <button type="submit" class="btn" style="width:100%">Tạo tài khoản</button>
        <p class="form-help" style="margin:15px 0 0">Đã có tài khoản? <a href="/login" class="table-link">Đăng nhập</a></p>
      </form>
    </div>
  `);
  document.querySelector("#register-form").addEventListener("submit", async e => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api("/api/register", { method: "POST", body: JSON.stringify(Object.fromEntries(form.entries())) });
      notify("Đăng ký thành công. Vui lòng đăng nhập.");
      location.href = "/login";
    } catch (err) { showError(err); }
  });
}

async function pageDocuments() {
  if (!protect()) return;
  breadcrumb.textContent = "Kho tài liệu";
  setContent(`
    ${head("DOCUMENT CENTER", "Quản lý tài liệu", "Tạo mới, tìm kiếm và quản lý tài liệu cá nhân cùng các tài liệu được chia sẻ công khai trong hệ thống.")}
    <div class="search-layout">
      <section class="stack">
        <div class="card">
          <div class="card-title"><h2>Tìm kiếm tài liệu</h2></div>
          <form id="search-form" class="search-bar">
            <input id="search-text" placeholder="Nhập từ khóa tiêu đề cần tìm..." autocomplete="off">
            <button class="btn" type="submit">Tìm kiếm</button>
            <button class="btn secondary" id="clear-search" type="button">Đặt lại</button>
          </form>
        </div>
        <section id="doc-results" class="doc-list"><div class="card empty">Đang tải danh sách tài liệu...</div></section>
      </section>
      <section class="card">
        <div class="card-title"><h2>Thêm tài liệu mới</h2></div>
        <form id="create-doc">
          <div class="form-field"><label>Tiêu đề</label><input name="title" required maxlength="120" placeholder="Nhập tiêu đề tài liệu"></div>
          <div class="form-field"><label>Nội dung</label><textarea name="content" maxlength="4000" placeholder="Nhập nội dung tài liệu..." required></textarea></div>
          <button class="btn" type="submit">+ Tạo tài liệu</button>
        </form>
        <div class="hr"></div>
        <div class="form-help">Tài liệu mới tạo mặc định ở trạng thái <strong>Private</strong>. Việc công khai tài liệu do quản trị viên phê duyệt.</div>
      </section>
    </div>
  `);

  const results = document.querySelector("#doc-results");
  async function loadDocs(q = null) {
    try {
      const data = await api(q === null ? "/api/documents" : `/api/documents/search?q=${encodeURIComponent(q)}`);
      results.innerHTML = data.documents?.length
        ? data.documents.map(documentItem).join("")
        : `<div class="card empty">Không tìm thấy tài liệu nào.</div>`;
    } catch (err) {
      results.innerHTML = `<div class="notice danger">${esc(err.message)}</div>`;
    }
  }
  document.querySelector("#search-form").addEventListener("submit", e => {
    e.preventDefault();
    loadDocs(document.querySelector("#search-text").value);
  });
  document.querySelector("#clear-search").addEventListener("click", () => {
    document.querySelector("#search-text").value = "";
    loadDocs();
  });
  document.querySelector("#create-doc").addEventListener("submit", async e => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const d = await api("/api/documents", { method: "POST", body: JSON.stringify(Object.fromEntries(f.entries())) });
      notify(`Đã tạo tài liệu #${d.id}`);
      location.href = `/documents/${d.id}`;
    } catch (err) { showError(err); }
  });
  await loadDocs();
}

async function pageDocument(id) {
  if (!protect()) return;
  breadcrumb.textContent = `Tài liệu #${id}`;
  try {
    const d = await api(`/api/documents/${id}`);
    const isOwner = currentUser && d.owner_id === currentUser.id;
    const ownerText = d.owner_username ? `@${d.owner_username} (#${d.owner_id})` : `#${d.owner_id}`;
    const editCard = isOwner
      ? `<section class="card">
          <div class="card-title"><h2>Chỉnh sửa tài liệu</h2></div>
          <form id="edit-form">
            <div class="form-field"><label>Tiêu đề</label><input name="title" required maxlength="120" value="${esc(d.title)}"></div>
            <div class="form-field"><label>Nội dung</label><textarea name="content" maxlength="4000" required>${esc(d.content)}</textarea></div>
            <div class="btn-row">
              <button type="submit" class="btn">Lưu thay đổi</button>
              <button type="button" class="btn danger" id="delete-doc">Xóa tài liệu</button>
            </div>
          </form>
        </section>`
      : `<section class="card">
          <div class="card-title"><h2>Thông tin chia sẻ</h2></div>
          <div class="key-value"><span class="key">Chủ sở hữu</span><strong>${esc(ownerText)}</strong></div>
          <div class="key-value"><span class="key">Trạng thái</span><strong>${d.is_public ? "Công khai (Public)" : "Riêng tư (Private)"}</strong></div>
          <div class="key-value"><span class="key">Quyền thao tác</span><strong>Chỉ xem</strong></div>
        </section>`;

    setContent(`
      ${head("DOCUMENT DETAIL", d.title, `Mã #${d.id} • Chủ sở hữu: ${ownerText} • ${d.is_public ? "Public" : "Private"}`, `<a class="btn secondary" href="/documents">← Quay lại</a>`)}
      <div class="grid grid-2">
        <section class="card">
          <div class="card-title"><h2>Nội dung tài liệu</h2><span class="tag ${d.is_public ? "teal" : ""}">${d.is_public ? "Public" : "Private"}</span></div>
          <div class="document-text">${esc(d.content)}</div>
          <div class="inline-meta">
            <span class="mini-pill">Mã tài liệu: #${d.id}</span>
            <span class="mini-pill">Chủ sở hữu: ${esc(ownerText)}</span>
            <span class="mini-pill">Cập nhật: ${esc(d.updated_at || "")}</span>
          </div>
        </section>
        ${editCard}
      </div>
    `);

    if (isOwner) {
      document.querySelector("#edit-form").addEventListener("submit", async e => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await api(`/api/documents/${id}`, { method: "PATCH", body: JSON.stringify(Object.fromEntries(f.entries())) });
          notify("Đã lưu thay đổi tài liệu");
          location.reload();
        } catch (err) { showError(err); }
      });
      document.querySelector("#delete-doc").addEventListener("click", async () => {
        if (!confirm("Bạn có chắc muốn xóa tài liệu này?")) return;
        try {
          await api(`/api/documents/${id}`, { method: "DELETE" });
          location.href = "/documents";
        } catch (err) { showError(err); }
      });
    }
  } catch (err) {
    setContent(`
      ${head("DOCUMENT DETAIL", `Tài liệu #${id}`, "Không thể truy cập tài liệu được yêu cầu.")}
      <div class="notice danger"><strong>HTTP ${esc(err.status || "?")}</strong> – ${esc(err.message)}</div>
      <div class="btn-row"><a class="btn secondary" href="/documents">Quay lại kho tài liệu</a></div>
    `);
  }
}

function actionBadge(action) {
  const map = {
    LOGIN: ["blue", "Đăng nhập"],
    REGISTER: ["teal", "Đăng ký"],
    CREATE_DOC: ["teal", "Tạo tài liệu"],
    VIEW_DOC: ["", "Xem tài liệu"],
    UPDATE_DOC: ["amber", "Cập nhật"],
    DELETE_DOC: ["red", "Xóa tài liệu"],
    SEARCH_DOC: ["blue", "Tìm kiếm"],
    EXPORT_LOG: ["teal", "Xuất nhật ký"],
    ADMIN_VISIBILITY: ["amber", "Duyệt công khai"],
    ADMIN_AUDIT: ["blue", "Kiểm toán"],
  };
  const [cls, label] = map[action] || ["", action];
  return `<span class="tag ${cls}">${esc(label)}</span>`;
}

async function pageActivity() {
  if (!protect()) return;
  breadcrumb.textContent = "Nhật ký hoạt động";
  const feed = await api("/api/activity");
  const recentLogs = feed.logs || [];
  setContent(`
    ${head("AUDIT & ACTIVITY LOG", "Nhật ký hoạt động tài khoản", "Theo dõi các thao tác gần đây trên tài liệu và xuất bản sao nhật ký có chữ ký chuỗi SHA-256 phục vụ đối soát an toàn.")}
    <section class="card">
      <div class="card-title"><h2>Xuất nhật ký đối soát có chữ ký xác thực</h2></div>
      <form id="export-log-form" style="display:flex;gap:12px;align-items:end;flex-wrap:wrap">
        <div class="form-field" style="margin:0;min-width:260px">
          <label for="export-limit">Số dòng nhật ký cần xuất</label>
          <select id="export-limit" name="limit">
            <option value="10">10 dòng gần nhất</option>
            <option value="20" selected>20 dòng gần nhất</option>
            <option value="50">50 dòng gần nhất (Tối đa)</option>
          </select>
        </div>
        <button class="btn" type="submit" id="export-submit">Xuất nhật ký xác thực →</button>
      </form>
      <div id="export-meta" class="form-help" style="margin-top:14px">Mỗi dòng nhật ký xuất ra được ký nối chuỗi SHA-256 chống chỉnh sửa trái phép.</div>
    </section>
    <section id="export-output" class="top-gap"></section>
    <section class="card top-gap">
      ${cardTitle("Hoạt động gần đây của bạn", `<span class="tag blue">${recentLogs.length} bản ghi mới nhất</span>`)}
      <div class="table-wrap"><table>
        <thead><tr><th>Thời gian</th><th>Hành động</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead>
        <tbody>${recentLogs.length ? recentLogs.map(log => `<tr>
          <td class="mono" style="font-size:12px;white-space:nowrap">${esc(log.created_at)}</td>
          <td>${actionBadge(log.action)}</td>
          <td><strong>${esc(log.target)}</strong></td>
          <td>${esc(log.detail)}</td>
        </tr>`).join("") : `<tr><td colspan="4" class="empty">Chưa có lịch sử hoạt động.</td></tr>`}</tbody>
      </table></div>
    </section>
  `);

  document.querySelector("#export-log-form").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = document.querySelector("#export-submit");
    const limit = Number(document.querySelector("#export-limit").value);
    const meta = document.querySelector("#export-meta");
    const out = document.querySelector("#export-output");
    btn.disabled = true;
    btn.textContent = "Đang ký & xuất nhật ký...";
    try {
      const data = await api("/api/activity/export", { method: "POST", body: JSON.stringify({ limit }) });
      meta.innerHTML = `Đã xuất <strong>${data.limit} dòng</strong> nhật ký xác thực trong <strong>${data.duration_ms ?? 0} ms</strong> · Chain head: <code>${esc(data.chain_head || "—")}</code>`;
      out.innerHTML = `<div class="card">
        ${cardTitle(`Bản xuất nhật ký đối soát (${data.limit} dòng)`, `<span class="tag teal">SHA-256 Chain</span>`)}
        <div class="table-wrap"><table>
          <thead><tr><th>#</th><th>Thời gian</th><th>Hành động</th><th>Đối tượng</th><th>Chữ ký chuỗi</th></tr></thead>
          <tbody>${(data.entries || []).slice(0, 100).map(item => `<tr>
            <td>${item.index}</td>
            <td class="mono" style="font-size:12px;white-space:nowrap">${esc(item.created_at)}</td>
            <td>${actionBadge(item.action)}</td>
            <td>${esc(item.target)}</td>
            <td><code>${esc(item.signature || "—")}</code></td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`;
    } catch (err) {
      meta.textContent = "";
      out.innerHTML = `<div class="notice danger"><strong>HTTP ${esc(err.status || "?")}</strong> – ${esc(err.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Xuất nhật ký xác thực →";
    }
  });
}

async function pageProfile() {
  if (!protect()) return;
  breadcrumb.textContent = "Hồ sơ cá nhân";
  const d = await api("/api/profile");
  // Realistic corporate Profile UI: displays ONLY standard fields — no raw JSON dump on screen.
  setContent(`
    ${head("ACCOUNT PROFILE", "Hồ sơ cá nhân", "Thông tin định danh tài khoản của bạn trong hệ thống DocVault.")}
    <div class="grid grid-2">
      <section class="card">
        ${cardTitle("Thông tin tài khoản")}
        ${[
          ["Mã người dùng", `#${d.id}`],
          ["Tên đăng nhập", d.username],
          ["Họ và tên", d.full_name],
          ["Email liên hệ", d.email || "—"],
          ["Vai trò hệ thống", d.role || "USER"],
        ].map(([k, v]) => `<div class="key-value"><span class="key">${esc(k)}</span><strong>${esc(v)}</strong></div>`).join("")}
      </section>
      <section class="card">
        ${cardTitle("Bảo mật & Phiên đăng nhập")}
        <div class="key-value"><span class="key">Phương thức xác thực</span><strong>Bearer JWT (HS256)</strong></div>
        <div class="key-value"><span class="key">Thời hạn phiên</span><strong>15 phút</strong></div>
        <div class="key-value"><span class="key">Trạng thái tài khoản</span><strong>Đang hoạt động</strong></div>
        <div class="hr"></div>
        <div class="form-help">Mọi thông tin nhạy cảm (mật khẩu, số điện thoại, định danh cá nhân) được bảo quản nội bộ bởi bộ phận quản trị hệ thống.</div>
      </section>
    </div>
  `);
}

async function pageAdmin() {
  if (!protect()) return;
  breadcrumb.textContent = "Quản trị hệ thống";
  try {
    const [stats, docData] = await Promise.all([
      api("/api/admin/stats"),
      api("/api/admin/documents"),
    ]);
    const docs = docData.documents || [];
    setContent(`
      ${head("ADMIN CONSOLE", "Bảng điều khiển quản trị", "Theo dõi tổng quan người dùng, số lượng tài liệu và phê duyệt trạng thái công khai của tài liệu nội bộ.")}
      <section class="grid grid-3">
        <div class="card stat-card"><span class="stat-icon">♙</span><span class="label">Tổng người dùng</span><strong>${stats.total_users}</strong></div>
        <div class="card stat-card"><span class="stat-icon">▤</span><span class="label">Tổng tài liệu</span><strong>${stats.total_documents}</strong></div>
        <div class="card stat-card"><span class="stat-icon">◉</span><span class="label">Tài khoản truy cập</span><strong style="font-size:22px">${esc(currentUser?.username || "—")}</strong></div>
      </section>
      <div class="grid grid-2 top-gap">
        <div class="card">
          ${cardTitle("Phân bố tài liệu theo người dùng")}
          <div class="table-wrap"><table>
            <thead><tr><th>Tài khoản</th><th>Số tài liệu</th></tr></thead>
            <tbody>${stats.documents_by_user.map(x => `<tr><td><strong>${esc(x.username)}</strong></td><td>${x.document_count}</td></tr>`).join("")}</tbody>
          </table></div>
        </div>
        <div class="card">
          ${cardTitle("Phê duyệt trạng thái công khai")}
          <div class="table-wrap"><table>
            <thead><tr><th>Tài liệu</th><th>Chủ sở hữu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
            <tbody>${docs.map(doc => `<tr>
              <td><strong>#${doc.id}</strong> ${esc(doc.title)}</td>
              <td>@${esc(doc.owner_username || doc.owner_id)}</td>
              <td><span class="tag ${doc.is_public ? "teal" : ""}">${doc.is_public ? "Public" : "Private"}</span></td>
              <td><button class="btn secondary small" data-toggle-vis="${doc.id}" data-next="${doc.is_public ? "0" : "1"}">${doc.is_public ? "Đặt Private" : "Duyệt Public"}</button></td>
            </tr>`).join("")}</tbody>
          </table></div>
        </div>
      </div>
    `);
    document.querySelectorAll("[data-toggle-vis]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const docId = btn.dataset.toggleVis;
        const nextPublic = btn.dataset.next === "1";
        try {
          await api(`/api/admin/documents/${docId}/visibility`, {
            method: "PATCH",
            body: JSON.stringify({ is_public: nextPublic }),
          });
          notify(`Đã cập nhật tài liệu #${docId} sang ${nextPublic ? "Public" : "Private"}`);
          await pageAdmin();
        } catch (err) { showError(err); }
      });
    });
  } catch (err) {
    setContent(`
      ${head("ADMIN CONSOLE", "Quản trị hệ thống", "Khu vực này chỉ dành cho quản trị viên được phân quyền.")}
      <div class="notice danger"><strong>HTTP ${esc(err.status || "?")}</strong> – ${esc(err.message)}</div>
      <div class="btn-row"><a href="/dashboard" class="btn secondary">← Quay về trang chủ</a></div>
    `);
  }
}

// Hidden /lab verification console (not shown in sidebar menu — reachable directly via /lab URL).
const scenarios = [
  { id: "auth", name: "Broken Authentication", tag: "API2:2023", method: "POST /api/login", summary: "Dùng mật khẩu sai của Alice để kiểm tra API có cấp JWT hay không (lỗi quên await bcrypt.compare).", expected: "Vulnerable: 200 + JWT · Secure: 401" },
  { id: "bola", name: "Broken Object Level Authorization", tag: "API1:2023", method: "GET /api/documents/102", summary: "Giữ token Alice nhưng yêu cầu tài liệu riêng tư 102 thuộc sở hữu của Bob.", expected: "Vulnerable: 200 · Secure: 403" },
  { id: "exposure", name: "Excessive Data Exposure", tag: "API3:2023", method: "GET /api/profile", summary: "Kiểm tra response JSON có lộ password_hash và dữ liệu nhạy cảm hay không.", expected: "Vulnerable: lộ trường · Secure: không lộ" },
  { id: "bfla", name: "Broken Function Level Authorization", tag: "API5:2023", method: "GET /api/admin/stats", summary: "Tài khoản USER gọi trực tiếp API quản trị dù menu đã ẩn trên giao diện.", expected: "Vulnerable: 200 · Secure: 403" },
  { id: "mass", name: "Mass Assignment", tag: "API3:2023", method: "PATCH /api/documents/101", summary: "Gửi trường is_public=true để công khai trái phép tài liệu 101 (Bob sẽ nhìn thấy trên /documents).", expected: "Vulnerable: 200 + is_public=true · Secure: 400" },
  { id: "resource", name: "Unrestricted Resource Consumption", tag: "API4:2023", method: "POST /api/activity/export", summary: "Yêu cầu xuất 120 dòng nhật ký ký xác thực SHA-256 (vượt ngưỡng nghiệp vụ 50; thử 4000 sẽ gây nghẽn máy chủ Vulnerable).", expected: "Vulnerable: 200 · Secure: 413" },
  { id: "sqli", name: "SQL Injection", tag: "OWASP Injection", method: "GET /api/documents/search", summary: "Kiểm thử truy vấn tìm kiếm với chuỗi ' OR 1=1 -- có làm lộ tài liệu riêng của Bob không.", expected: "Vulnerable: lộ tài liệu Bob · Secure: rỗng []" },
];

async function runScenario(s) {
  switch (s) {
    case "auth": {
      const response = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "alice", password: "totally-wrong-password" }) });
      const d = await response.json();
      return { status: response.status, result: { message: d.message, token_issued: typeof d.token === "string" } };
    }
    case "bola": { const d = await api("/api/documents/102"); return { status: 200, result: d }; }
    case "exposure": { const d = await api("/api/profile"); return { status: 200, result: { returned_fields: Object.keys(d), sensitive_data_present: ["password_hash", "phone", "national_id"].some(k => k in d) } }; }
    case "bfla": { const d = await api("/api/admin/stats"); return { status: 200, result: d }; }
    case "mass": {
      if (!confirm("Phép thử sẽ đặt is_public=true cho tài liệu 101 ở bản Vulnerable. Tiếp tục?")) return null;
      const d = await api("/api/documents/101", { method: "PATCH", body: JSON.stringify({ is_public: true }) });
      return { status: 200, result: { id: d.id, is_public: d.is_public, owner_id: d.owner_id } };
    }
    case "resource": { const d = await api("/api/activity/export", { method: "POST", body: JSON.stringify({ limit: 120 }) }); return { status: 200, result: { limit: d.limit, duration_ms: d.duration_ms, entries_returned: d.entries.length, chain_head: d.chain_head } }; }
    case "sqli": { const d = await api(`/api/documents/search?q=${encodeURIComponent("' OR 1=1 --")}`); return { status: 200, result: { count: d.documents.length, document_ids: d.documents.map(x => x.id), owner_ids: d.documents.map(x => x.owner_id) } }; }
    default: return null;
  }
}

function pageLab() {
  if (!protect()) return;
  breadcrumb.textContent = "Bảng kiểm thử nhanh (/lab)";
  setContent(`
    ${head("INTERNAL VERIFICATION CONSOLE", "Kiểm thử nhanh 7 kịch bản bảo mật API", "Trang nội bộ (ẩn khỏi menu chính) hỗ trợ đối chiếu nhanh kết quả HTTP & JSON trên tài khoản Alice.")}
    <div class="notice ${labConfig.mode === "vulnerable" ? "danger" : "good"}" style="margin-bottom:22px">
      <strong>${labConfig.mode === "vulnerable" ? "Chế độ Vulnerable (:3101)" : "Chế độ Secure (:3100)"}:</strong>
      ${labConfig.mode === "vulnerable" ? "Các điểm yếu được tái hiện theo lỗi lập trình thực tế trên localhost." : "Các biện pháp bảo vệ (bcrypt await, owner/public check, DTO, RBAC, allowlist, limit + rate limit, parameterized SQL) đang được bật."}
    </div>
    <div class="scenario-grid">${scenarios.map((s, i) => `
      <section class="card scenario">
        <div class="scenario-meta"><span class="tag blue">KỊCH BẢN ${String(i + 1).padStart(2, "0")}</span><span class="tag">${esc(s.tag)}</span></div>
        <h3>${esc(s.name)}</h3>
        <div><code>${esc(s.method)}</code></div>
        <p>${esc(s.summary)}</p>
        <div class="form-help"><strong>Mong đợi:</strong> ${esc(s.expected)}</div>
        <button class="btn small" type="button" data-run="${s.id}">Chạy kiểm thử →</button>
        <div class="scenario-result" id="result-${s.id}"></div>
      </section>
    `).join("")}</div>
  `);
  document.querySelectorAll("[data-run]").forEach(btn => btn.addEventListener("click", async () => {
    const id = btn.dataset.run;
    const slot = document.getElementById(`result-${id}`);
    btn.disabled = true;
    btn.textContent = "Đang kiểm tra...";
    try {
      const r = await runScenario(id);
      if (r) slot.innerHTML = `<div class="result-label neutral">HTTP ${r.status}</div>${resultMarkup(r.result)}`;
    } catch (err) {
      slot.innerHTML = `<div class="result-label ${err.status >= 400 ? "bad" : "neutral"}">HTTP ${esc(err.status || "NETWORK")}</div>${resultMarkup({ message: err.message })}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Chạy kiểm thử →";
    }
  }));
}

async function bootstrap() {
  try { labConfig = await api("/api/config"); }
  catch (err) { setContent(`<div class="notice danger">Không thể kết nối máy chủ API: ${esc(err.message)}</div>`); return; }
  await loadUser();
  setupNav();
  const path = location.pathname.replace(/\/$/, "") || "/";
  try {
    if (path === "/" || path === "/dashboard") return await pageHome();
    if (path === "/login") return pageLogin();
    if (path === "/register") return pageRegister();
    if (path === "/documents") return await pageDocuments();
    if (/^\/documents\/\d+$/.test(path)) return await pageDocument(path.split("/")[2]);
    if (path === "/activity" || path === "/reports") return await pageActivity();
    if (path === "/profile") return await pageProfile();
    if (path === "/admin") return await pageAdmin();
    if (path === "/lab") return pageLab();
    setContent(head("404", "Trang không tồn tại", "Hãy chọn một mục khác trên thanh điều hướng."));
  } catch (err) {
    setContent(`<div class="notice danger"><strong>Không tải được trang:</strong> ${esc(err.message)}</div>`);
  }
}
bootstrap();

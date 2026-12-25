"use strict";
// Comprehensive integration verification for DocVault (Vulnerable :3101 vs Secure :3100).
// Start both servers first. No third-party packages required.
const fs = require("node:fs");
const path = require("node:path");

const secure = process.env.SECURE_URL || "http://127.0.0.1:3100";
const vulnerable = process.env.VULNERABLE_URL || "http://127.0.0.1:3101";
const results = [];

async function request(base, route, method = "GET", body = null, token = "", timeoutMs = 15000) {
  const t0 = performance.now();
  let res;
  try {
    res = await fetch(`${base}${route}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === null ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return { status: 0, timedOut: true, elapsedMs: Math.round(performance.now() - t0), data: { error: err.message } };
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, timedOut: false, elapsedMs: Math.round(performance.now() - t0), data };
}

function assertion(name, ok, message) {
  results.push({ name, passed: !!ok, message });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${message}`);
}

async function run(base, mode) {
  // 1. Health check
  const health = await request(base, "/api/health");
  if (health.timedOut) throw new Error(`Cannot reach ${base}: ${health.data.error}`);
  assertion(`${mode} health`, health.status === 200, `HTTP ${health.status} (${health.elapsedMs}ms)`);

  // 2. TC01 - Broken Authentication (missing `await` on bcrypt.compare in vulnerable mode)
  const wrong = await request(base, "/api/login", "POST", { username: "alice", password: "wrong-password" });
  assertion(
    `${mode} TC01 broken authentication`,
    mode === "vulnerable" ? (wrong.status === 200 && !!wrong.data.token) : wrong.status === 401,
    `HTTP ${wrong.status}, token issued: ${!!wrong.data.token}`
  );

  // Valid login for Alice and Bob
  const loginAlice = await request(base, "/api/login", "POST", { username: "alice", password: "Alice@123" });
  if (loginAlice.status !== 200 || !loginAlice.data.token) throw new Error(`Cannot authenticate Alice on ${base}`);
  const aliceToken = loginAlice.data.token;

  const loginBob = await request(base, "/api/login", "POST", { username: "bob", password: "Bob@123" });
  if (loginBob.status !== 200 || !loginBob.data.token) throw new Error(`Cannot authenticate Bob on ${base}`);
  const bobToken = loginBob.data.token;

  // 3. Positive control: Alice reads own Doc 101
  const own = await request(base, "/api/documents/101", "GET", null, aliceToken);
  assertion(`${mode} own document`, own.status === 200, `HTTP ${own.status}`);

  // 4. TC02 - BOLA: Alice attempts to read Bob's private Doc 102
  const bola = await request(base, "/api/documents/102", "GET", null, aliceToken);
  assertion(`${mode} TC02 BOLA`, mode === "vulnerable" ? bola.status === 200 : bola.status === 403, `HTTP ${bola.status}`);

  // 5. TC03 - Excessive Data Exposure
  const exposure = await request(base, "/api/profile", "GET", null, aliceToken);
  const hasSensitive = ["password_hash", "national_id", "phone"].some(k => Object.hasOwn(exposure.data, k));
  assertion(
    `${mode} TC03 excessive data exposure`,
    mode === "vulnerable" ? hasSensitive : !hasSensitive,
    `Sensitive fields present: ${hasSensitive}`
  );

  // 6. TC04 - BFLA: Alice (USER) calls admin-only stats endpoint directly
  const bfla = await request(base, "/api/admin/stats", "GET", null, aliceToken);
  assertion(`${mode} TC04 BFLA`, mode === "vulnerable" ? bfla.status === 200 : bfla.status === 403, `HTTP ${bfla.status}`);

  // 7. TC05 - Mass Assignment: Alice sends protected field `is_public: true` on Doc 101
  const mass = await request(base, "/api/documents/101", "PATCH", { is_public: true }, aliceToken);
  assertion(
    `${mode} TC05 mass assignment`,
    mode === "vulnerable" ? (mass.status === 200 && mass.data.is_public === true) : mass.status === 400,
    `HTTP ${mass.status}, is_public: ${mass.data.is_public}`
  );

  // 8. Public document visibility impact check (Bob checks /api/documents & /api/documents/101)
  const bobList = await request(base, "/api/documents", "GET", null, bobToken);
  const bobSees101InList = Array.isArray(bobList.data.documents) && bobList.data.documents.some(d => d.id === 101);
  const bobReads101 = await request(base, "/api/documents/101", "GET", null, bobToken);
  assertion(
    `${mode} TC05 public visibility impact (Bob sees Doc 101)`,
    mode === "vulnerable" ? (bobSees101InList && bobReads101.status === 200) : (!bobSees101InList && bobReads101.status === 403),
    `Bob list contains #101: ${bobSees101InList}, GET /101 -> HTTP ${bobReads101.status}`
  );

  // Restore Doc 101 back to Private on vulnerable mode so repeated runs stay clean
  if (mode === "vulnerable") {
    await request(base, "/api/documents/101", "PATCH", { is_public: false }, aliceToken);
  }

  // 9. TC06a - Unrestricted Resource Consumption (Audit log export limit=120)
  const resource = await request(base, "/api/activity/export", "POST", { limit: 120 }, aliceToken);
  assertion(
    `${mode} TC06 audit log export (limit=120)`,
    mode === "vulnerable" ? (resource.status === 200 && resource.data.limit === 120) : resource.status === 413,
    `HTTP ${resource.status} (${resource.elapsedMs}ms)`
  );

  // 10. TC06b - Availability impact under tampered heavy limit=3500
  const heavyPromise = request(base, "/api/activity/export", "POST", { limit: 3500 }, aliceToken, 20000);
  await new Promise(r => setTimeout(r, 150));
  const probe = await request(base, "/api/health", "GET", null, "", 1200);
  const heavyRes = await heavyPromise;
  assertion(
    `${mode} TC06 availability under overload (limit=3500)`,
    mode === "vulnerable"
      ? (heavyRes.status === 200 && (probe.timedOut || probe.elapsedMs >= 1000))
      : (heavyRes.status === 413 && !probe.timedOut && probe.status === 200 && probe.elapsedMs < 500),
    `heavy=HTTP ${heavyRes.status} (${heavyRes.elapsedMs}ms), concurrent /health=${probe.timedOut ? "TIMEOUT (>1200ms)" : `HTTP ${probe.status} (${probe.elapsedMs}ms)`}`
  );

  // 11. TC06c - Rate limiting under rapid burst (24 small export requests)
  let rateLimitedCount = 0;
  for (let i = 0; i < 24; i++) {
    const r = await request(base, "/api/activity/export", "POST", { limit: 5 }, aliceToken);
    if (r.status === 429) rateLimitedCount++;
  }
  assertion(
    `${mode} TC06 rate limiting (24-request burst)`,
    mode === "vulnerable" ? rateLimitedCount === 0 : rateLimitedCount > 0,
    `HTTP 429 responses: ${rateLimitedCount}/24`
  );

  // 12. TC07 - SQL Injection
  const sqli = await request(base, `/api/documents/search?q=${encodeURIComponent("' OR 1=1 --")}`, "GET", null, aliceToken);
  const bobVisible = Array.isArray(sqli.data.documents) && sqli.data.documents.some(d => d.id === 102);
  assertion(
    `${mode} TC07 SQL injection`,
    mode === "vulnerable" ? (sqli.status === 200 && bobVisible) : (sqli.status === 200 && !bobVisible),
    `HTTP ${sqli.status}, Bob's private Doc #102 visible: ${bobVisible}`
  );
}

(async () => {
  await run(vulnerable, "vulnerable");
  await run(secure, "secure");
  const report = {
    generated_at: new Date().toISOString(),
    summary: { passed: results.filter(x => x.passed).length, total: results.length },
    results,
  };
  const target = path.join(__dirname, "../reports/7-scenarios-results.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(report, null, 2));
  console.log(`\nSummary: ${report.summary.passed}/${report.summary.total} PASS`);
  console.log(`Saved report: ${target}`);
  if (report.summary.passed !== report.summary.total) process.exitCode = 1;
})().catch(err => {
  console.error("ERROR:", err.message);
  process.exitCode = 1;
});

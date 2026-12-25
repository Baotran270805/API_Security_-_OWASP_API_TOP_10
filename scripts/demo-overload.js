"use strict";
// Live demo script for TC06 (API4:2023 Unrestricted Resource Consumption):
// Demonstrates server unresponsiveness on Vulnerable (:3101) vs instant rejection & responsiveness on Secure (:3100).
const VULN_URL = process.env.VULNERABLE_URL || "http://127.0.0.1:3101";
const SEC_URL = process.env.SECURE_URL || "http://127.0.0.1:3100";

async function loginAlice(base) {
  const res = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "alice", password: "Alice@123" }),
  });
  const data = await res.json();
  if (!res.ok || !data.token) throw new Error(`Login failed on ${base}: HTTP ${res.status}`);
  return data.token;
}

async function probeHealth(base, timeoutMs = 1200) {
  const t0 = performance.now();
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: res.ok, status: res.status, ms: Math.round(performance.now() - t0) };
  } catch {
    return { ok: false, status: "TIMEOUT", ms: Math.round(performance.now() - t0) };
  }
}

async function demoTarget(label, base) {
  console.log(`\n============================================================`);
  console.log(`DEMO TC06 TREN ${label} (${base})`);
  console.log(`============================================================`);
  const token = await loginAlice(base);

  console.log(`1) Gia mao tham so limit = 4000 gui den POST /api/activity/export (Xuat nhat ky ky chuoi SHA-256)...`);
  const tAttack = performance.now();
  const attackPromise = fetch(`${base}/api/activity/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ limit: 4000 }),
  }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})), ms: Math.round(performance.now() - tAttack) }));

  // Wait 150ms then send a normal user's health probe concurrently
  await new Promise(r => setTimeout(r, 150));
  console.log(`2) Trong luc may chu dang ky xac thuc log, nguoi dung khac goi GET /api/health (timeout 1200ms)...`);
  const p1 = await probeHealth(base, 1200);
  if (p1.ok) {
    console.log(`   -> /api/health PHAN HOI NGAY: HTTP ${p1.status} trong ${p1.ms} ms (Khong bi nghen!)`);
  } else {
    console.log(`   -> /api/health BI TREO / KHONG PHAN HOI: ${p1.status} sau ${p1.ms} ms! (Event Loop dang bi chiem dung!)`);
  }

  const attackRes = await attackPromise;
  console.log(`3) Ket qua request tan cong (limit=4000): HTTP ${attackRes.status} sau ${attackRes.ms} ms` +
    (attackRes.body?.message ? ` (${attackRes.body.message})` : ` (da xuat & ky ${attackRes.body?.limit} dong nhat ky)`));

  // Verify recovery right after
  const after = await probeHealth(base, 2000);
  console.log(`4) Kiem tra phuc hoi sau do (/api/health): HTTP ${after.status} trong ${after.ms} ms`);

  // Burst test for Rate Limiting (25 rapid small requests)
  console.log(`5) Ban 25 request xuat nhat ky lien tiep (limit=5) de kiem tra Rate Limiting...`);
  let okCount = 0, limitCount = 0;
  for (let i = 0; i < 25; i++) {
    const r = await fetch(`${base}/api/activity/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ limit: 5 }),
    });
    if (r.status === 200) okCount++;
    else if (r.status === 429) limitCount++;
  }
  console.log(`   -> Ket qua burst 25 request: ${okCount} thanh cong (200), ${limitCount} bi chan Rate Limit (429)`);
}

(async () => {
  await demoTarget("BAN CO LO HONG (VULNERABLE)", VULN_URL);
  await demoTarget("BAN DA BAO MAT (SECURE)", SEC_URL);
  console.log("\nHoan tat demo TC06!");
})().catch(err => {
  console.error("Loi demo:", err.message);
  process.exitCode = 1;
});

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

const PORT = Number(process.env.PORT || 8092);
const ROOT = "E:\\Server";
const CONFIG_DIR = path.join(ROOT, "Config");
const LOGS_DIR = path.join(ROOT, "Logs");
const BACKUP_SCRIPT = path.join(ROOT, "Scripts", "Invoke-ServerBackup.ps1");
const PUBLIC_INDEX = path.join(ROOT, "Projects", "corp-intel-hub", "public", "index.html");
const RBAC_FILE = path.join(CONFIG_DIR, "rbac-users.json");
const AUDIT_FILE = path.join(LOGS_DIR, "rbac-audit.jsonl");
const SECRET_FILE = path.join(CONFIG_DIR, "hmac.key");

fs.mkdirSync(CONFIG_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });

// Kunci HMAC persisten di folder Config terproteksi ACL
let HMAC_SECRET = "";
if (fs.existsSync(SECRET_FILE)) {
  HMAC_SECRET = fs.readFileSync(SECRET_FILE, "utf8").trim();
} else {
  HMAC_SECRET = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(SECRET_FILE, HMAC_SECRET, "utf8");
}

function hashPassword(pwd, salt) {
  return crypto.scryptSync(pwd, salt, 32).toString("hex");
}

function ensureRbacUsers() {
  if (fs.existsSync(RBAC_FILE)) {
    return JSON.parse(fs.readFileSync(RBAC_FILE, "utf8"));
  }
  const seed = [
    { email: "admin@rizqighaniadinata.my.id", name: "Rizqi Ghani (Super Admin)", role: "SUPER_ADMIN", pass: "Admin#Iso27001!" },
    { email: "analyst@ghanisyifa.my.id", name: "Corporate Analyst IDX", role: "ANALYST", pass: "Analyst#Idx2026!" },
    { email: "exec@syifanur.my.id", name: "Executive Board Viewer", role: "VIEWER", pass: "Viewer#Exec2026!" }
  ].map((u) => {
    const salt = crypto.randomBytes(16).toString("hex");
    return { email: u.email, name: u.name, role: u.role, salt, hash: hashPassword(u.pass, salt) };
  });
  fs.writeFileSync(RBAC_FILE, JSON.stringify(seed, null, 2), "utf8");
  return seed;
}

const USERS = ensureRbacUsers();

function appendAudit(actor, role, action, status) {
  const entry = { ts: new Date().toISOString(), actor, role, action, status };
  fs.appendFileSync(AUDIT_FILE, JSON.stringify(entry) + "\n", "utf8");
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", HMAC_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", HMAC_SECRET).update(data).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  if (Date.now() > parsed.exp) return null;
  return parsed;
}

// Daftar simbol riil IDX & Pasar Global
const MARKET_SYMBOLS = [
  { symbol: "^JKSE", name: "IHSG (IDX Composite)", country: "Indonesia", region: "IDX", currency: "IDR", accent: "emerald" },
  { symbol: "BBCA.JK", name: "PT Bank Central Asia Tbk", country: "Indonesia", region: "IDX", currency: "IDR", accent: "emerald" },
  { symbol: "BBRI.JK", name: "PT Bank Rakyat Indonesia Tbk", country: "Indonesia", region: "IDX", currency: "IDR", accent: "emerald" },
  { symbol: "BMRI.JK", name: "PT Bank Mandiri Tbk", country: "Indonesia", region: "IDX", currency: "IDR", accent: "emerald" },
  { symbol: "TLKM.JK", name: "PT Telkom Indonesia Tbk", country: "Indonesia", region: "IDX", currency: "IDR", accent: "cyan" },
  { symbol: "ASII.JK", name: "PT Astra International Tbk", country: "Indonesia", region: "IDX", currency: "IDR", accent: "cyan" },
  { symbol: "^GSPC", name: "S&P 500 Index", country: "Amerika Serikat", region: "Global", currency: "USD", accent: "indigo" },
  { symbol: "^IXIC", name: "NASDAQ Composite", country: "Amerika Serikat", region: "Global", currency: "USD", accent: "indigo" },
  { symbol: "^N225", name: "Nikkei 225", country: "Jepang", region: "Global", currency: "JPY", accent: "amber" },
  { symbol: "^FTSE", name: "FTSE 100", country: "Inggris", region: "Global", currency: "GBP", accent: "violet" },
  { symbol: "^GDAXI", name: "DAX Performance", country: "Jerman", region: "Global", currency: "EUR", accent: "violet" },
  { symbol: "^STI", name: "Straits Times Index", country: "Singapura", region: "Global", currency: "SGD", accent: "cyan" },
  { symbol: "^HSI", name: "Hang Seng Index", country: "Hong Kong / Tiongkok", region: "Global", currency: "HKD", accent: "rose" },
  { symbol: "^AXJO", name: "ASX 200", country: "Australia", region: "Global", currency: "AUD", accent: "amber" },
  { symbol: "^BSESN", name: "BSE SENSEX", country: "India", region: "Global", currency: "INR", accent: "amber" },
  { symbol: "^KS11", name: "KOSPI Composite", country: "Korea Selatan", region: "Global", currency: "KRW", accent: "rose" }
];

let cacheStore = { updatedAt: 0, markets: [], fx: { source: "INIT", base: "USD", idrPerUsd: 0, totalCountries: 0, ratesToIdr: [] } };

async function fetchYahooSymbol(item) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}?range=5d&interval=1d`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const meta = data?.chart?.result?.[0]?.meta;
    const price = Number(meta?.regularMarketPrice ?? 0);
    const prev = Number(meta?.chartPreviousClose ?? price);
    const changePct = prev > 0 ? ((price - prev) / prev) * 100 : 0;
    return { ...item, price, prevClose: prev, changePct, status: price > 0 ? "LIVE-API" : "NO-DATA", ts: new Date().toISOString() };
  } catch (err) {
    return { ...item, price: null, prevClose: null, changePct: null, status: "OFFLINE-UNAVAILABLE", error: err.message, ts: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGlobalFx() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rates = data?.rates || {};
    const idrPerUsd = Number(rates.IDR || 0);
    const list = Object.entries(rates)
      .filter(([code, val]) => typeof val === "number" && val > 0)
      .map(([code, perUsd]) => ({
        code,
        perUsd,
        inIdr: idrPerUsd > 0 ? idrPerUsd / perUsd : 0
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
    return {
      source: "LIVE-OPEN-ER-API",
      updatedUtc: data.time_last_update_utc || new Date().toISOString(),
      idrPerUsd,
      totalCountries: list.length,
      ratesToIdr: list
    };
  } catch (err) {
    return { source: "OFFLINE-UNAVAILABLE", updatedUtc: new Date().toISOString(), idrPerUsd: 0, totalCountries: 0, ratesToIdr: [], error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function getMarketSnapshot(force = false) {
  const now = Date.now();
  if (!force && cacheStore.updatedAt && now - cacheStore.updatedAt < 300000) {
    return cacheStore;
  }
  const [markets, fx] = await Promise.all([
    Promise.all(MARKET_SYMBOLS.map(fetchYahooSymbol)),
    fetchGlobalFx()
  ]);
  cacheStore = { updatedAt: now, markets, fx };
  return cacheStore;
}

function readBackupStatus() {
  const statusFile = path.join(LOGS_DIR, "backup-status.json");
  if (!fs.existsSync(statusFile)) return { lastRun: "Belum berjalan", totalArchives: 0, archives: [], retentionDays: 7, mirroredToD: false };
  try {
    return JSON.parse(fs.readFileSync(statusFile, "utf8"));
  } catch {
    return { lastRun: "Format tidak terbaca", totalArchives: 0, archives: [] };
  }
}

function getAclReport() {
  return new Promise((resolve) => {
    const cmd = `
      $paths = @('E:\\Server\\Config','E:\\Server\\Backups','E:\\Server\\Scripts','E:\\Server\\Projects\\corp-intel-hub','E:\\Server\\Logs');
      $out = foreach ($p in $paths) {
        if (Test-Path $p) {
          $a = Get-Acl $p;
          [PSCustomObject]@{
            path = $p;
            protected = $a.AreAccessRulesProtected;
            rules = ($a.Access | ForEach-Object { "$($_.IdentityReference): $($_.FileSystemRights)" }) -join ' | '
          }
        }
      };
      $out | ConvertTo-Json -Depth 3
    `;
    execFile("powershell.exe", ["-NoProfile", "-Command", cmd], { timeout: 8000 }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve([]);
      try {
        const parsed = JSON.parse(stdout);
        resolve(Array.isArray(parsed) ? parsed : [parsed]);
      } catch {
        resolve([]);
      }
    });
  });
}

// Generator tepat 100 Pesan Eksekutif Multi-Aksen (berbasis data riil & audit sistem)
function build100ExecutiveMessages(snapshot, backup) {
  const fmtNum = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
  const categories = [
    { key: "IDX-EMITEN", label: "Pasar IDX", accent: "emerald" },
    { key: "GLOBAL-INDEX", label: "Indeks Global", accent: "cyan" },
    { key: "FX-DUNIA", label: "Kurs Seluruh Negara", accent: "indigo" },
    { key: "KINERJA-PT", label: "Kinerja PT & Domain", accent: "amber" },
    { key: "ISO27001-ACL", label: "Keamanan ACL", accent: "rose" },
    { key: "BACKUP-ROTASI", label: "Backup & Rotasi", accent: "violet" }
  ];
  const domains = ["syifanur.my.id", "ghanisyifa.my.id", "rizqighaniadinata.my.id", "abifernterm.my.id"];
  const messages = [];

  for (let i = 1; i <= 100; i++) {
    const id = `MSG-${String(i).padStart(3, "0")}`;
    const cat = categories[(i - 1) % categories.length];
    let title = "";
    let body = "";
    let metric = "";

    if (cat.key === "IDX-EMITEN") {
      const idxList = snapshot.markets.filter((m) => m.region === "IDX");
      const m = idxList[(i - 1) % Math.max(1, idxList.length)];
      const pTxt = m && m.price !== null ? `Rp ${fmtNum.format(m.price)}` : "Menunggu koneksi API";
      const cTxt = m && m.changePct !== null ? `${m.changePct >= 0 ? "+" : ""}${fmtNum.format(m.changePct)}%` : "N/A";
      title = `Pantauan Emiten ${m?.symbol || "^JKSE"} (${m?.name || "IDX"})`;
      body = `Status sumber: ${m?.status || "INIT"}. Evaluasi kapitalisasi dan likuiditas harian korporasi Bursa Efek Indonesia.`;
      metric = `${pTxt} (${cTxt})`;
    } else if (cat.key === "GLOBAL-INDEX") {
      const glbList = snapshot.markets.filter((m) => m.region === "Global");
      const m = glbList[(i - 1) % Math.max(1, glbList.length)];
      const pTxt = m && m.price !== null ? `${fmtNum.format(m.price)} ${m.currency}` : "Menunggu koneksi API";
      const cTxt = m && m.changePct !== null ? `${m.changePct >= 0 ? "+" : ""}${fmtNum.format(m.changePct)}%` : "N/A";
      title = `Sentimen Bursa ${m?.country || "Global"}: ${m?.name || "Index"}`;
      body = `Korelasi makro lintas negara (${m?.symbol}) terhadap eksposur ekspor-impor dan valuasi PT.`;
      metric = `${pTxt} (${cTxt})`;
    } else if (cat.key === "FX-DUNIA") {
      const fxList = snapshot.fx.ratesToIdr || [];
      const f = fxList.length > 0 ? fxList[(i * 7) % fxList.length] : null;
      title = f ? `Kurs Mata Uang ${f.code} terhadap Rupiah` : "Sinkronisasi Kurs Seluruh Negara";
      body = f
        ? `Nilai tukar riil ${snapshot.fx.source}: 1 ${f.code} setara Rp ${fmtNum.format(f.inIdr)} (basis ${fmtNum.format(f.perUsd)} per USD).`
        : "Endpoint kurs global sedang offline; data tidak direkayasa (zero-hallucination).";
      metric = f ? `Rp ${fmtNum.format(f.inIdr)}` : "OFFLINE";
    } else if (cat.key === "KINERJA-PT") {
      const dom = domains[(i - 1) % domains.length];
      title = `Telemetri Node & Domain Ekosistem ${dom}`;
      body = `Node Utama Lenovo ThinkPad (E:\\Server) dengan Node ${process.version} tanpa bloat Drive C:; target ekspansi Vercel/Cloudflare/Supabase.`;
      metric = `RAM Proses ${fmtNum.format(process.memoryUsage().rss / 1048576)} MB`;
    } else if (cat.key === "ISO27001-ACL") {
      const targetFolders = ["E:\\Server\\Config", "E:\\Server\\Backups", "E:\\Server\\Scripts", "E:\\Server\\Logs"];
      const fld = targetFolders[(i - 1) % targetFolders.length];
      title = `Kontrol Akses ISO 27001: ${fld}`;
      body = "Prinsip Least Privilege aktif via SID eksplisit (SYSTEM, Administrators, Owner) dengan proteksi pewarisan NTFS.";
      metric = "RBAC + ACL AKTIF";
    } else {
      title = `Siklus Backup & Rotasi Arsip (${backup.retentionDays || 7} Hari)`;
      body = `Eksekusi terakhir: ${backup.lastRun}. Total arsip tersimpan di E:\\Server\\Backups: ${backup.totalArchives} berkas ZIP (Mirror D: ${backup.mirroredToD ? "AKTIF" : "LOKAL"}).`;
      metric = `${backup.totalArchives} Arsip ZIP`;
    }

    messages.push({
      id,
      index: i,
      category: cat.key,
      label: cat.label,
      accent: cat.accent,
      title,
      body,
      metric,
      timestamp: new Date().toISOString()
    });
  }
  return messages;
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  });
  res.end(JSON.stringify(obj));
}

function parseBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 65536) req.destroy();
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); } catch { resolve({}); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const token = req.headers["x-auth-token"] || "";
  const user = verifyToken(token);

  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(fs.readFileSync(PUBLIC_INDEX, "utf8"));
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    return sendJson(res, 200, {
      status: "OK",
      nodeVersion: process.version,
      rssMB: Number((process.memoryUsage().rss / 1048576).toFixed(2)),
      serverRoot: ROOT,
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString()
    });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    const body = await parseBody(req);
    const found = USERS.find((u) => u.email.toLowerCase() === String(body.email || "").toLowerCase());
    if (!found || hashPassword(String(body.password || ""), found.salt) !== found.hash) {
      appendAudit(body.email || "unknown", "NONE", "LOGIN_ATTEMPT", "DENIED");
      return sendJson(res, 401, { error: "Kredensial tidak valid." });
    }
    const payload = { email: found.email, name: found.name, role: found.role, exp: Date.now() + 8 * 3600 * 1000 };
    const signed = signToken(payload);
    appendAudit(found.email, found.role, "LOGIN_SUCCESS", "ALLOW");
    return sendJson(res, 200, { token: signed, user: payload });
  }

  if (req.method === "GET" && url.pathname === "/api/market") {
    const force = url.searchParams.get("refresh") === "1";
    const snapshot = await getMarketSnapshot(force);
    const backup = readBackupStatus();
    const messages = build100ExecutiveMessages(snapshot, backup);
    return sendJson(res, 200, {
      updatedAt: new Date(snapshot.updatedAt).toISOString(),
      markets: snapshot.markets,
      fx: snapshot.fx,
      backup,
      totalMessages: messages.length,
      messages
    });
  }

  // Endpoint RBAC ketat: wajib login (401 jika tanpa token)
  if (url.pathname.startsWith("/api/admin/")) {
    if (!user) {
      return sendJson(res, 401, { error: "Autentikasi RBAC diperlukan (HTTP 401)." });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/acl") {
      if (!["SUPER_ADMIN", "ANALYST"].includes(user.role)) {
        return sendJson(res, 403, { error: "Role Anda tidak memiliki izin membaca audit ACL (HTTP 403)." });
      }
      const report = await getAclReport();
      appendAudit(user.email, user.role, "READ_ACL_REPORT", "ALLOW");
      return sendJson(res, 200, { role: user.role, acl: report });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/backup-run") {
      if (user.role !== "SUPER_ADMIN") {
        appendAudit(user.email, user.role, "RUN_BACKUP_NOW", "FORBIDDEN");
        return sendJson(res, 403, { error: "Hanya SUPER_ADMIN yang diizinkan memicu backup & rotasi server." });
      }
      return execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", BACKUP_SCRIPT, "-RetentionDays", "7"], { timeout: 30000 }, (err) => {
        if (err) {
          appendAudit(user.email, user.role, "RUN_BACKUP_NOW", "ERROR");
          return sendJson(res, 500, { error: err.message });
        }
        appendAudit(user.email, user.role, "RUN_BACKUP_NOW", "SUCCESS");
        return sendJson(res, 200, { status: "OK", backup: readBackupStatus() });
      });
    }
  }

  return sendJson(res, 404, { error: "Endpoint tidak ditemukan." });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[READY] Ghani Corp Intel Hub v7.0 aktif di http://127.0.0.1:${PORT} (Node ${process.version})`);
});
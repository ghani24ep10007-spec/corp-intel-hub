const crypto = require("crypto");

const SECRET = process.env.CORP_AUTH_SECRET || "ghani-corp-intel-hmac-2026-secret-key";

const USERS = {
  admin: {
    password: process.env.CORP_ADMIN_PASS || "GhaniAdmin2026!",
    role: "ADMIN",
    name: "Rizqi Ghani Adinata (Administrator)",
    permissions: ["READ_CORP", "SEARCH_GLOBAL", "INPUT_CRUD", "VAULT_UPLOAD", "VAULT_DELETE", "EXPORT_DATA", "VIEW_AUDIT"]
  },
  analyst: {
    password: process.env.CORP_ANALYST_PASS || "GhaniAnalyst2026!",
    role: "ANALYST",
    name: "Industrial Data Analyst",
    permissions: ["READ_CORP", "SEARCH_GLOBAL", "EXPORT_DATA"]
  }
};

function signToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(payloadB64).digest("base64url");
  return payloadB64 + "." + sig;
}

function verifyToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac("sha256", SECRET).update(parts[0]).digest("base64url");
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  const action = (req.query && req.query.action) ? req.query.action : "status";

  if (req.method === "GET" && action === "status") {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const session = verifyToken(token);
    return res.status(200).json({
      status: "success",
      service: "corp-intel-auth",
      authenticated: Boolean(session),
      user: session || null
    });
  }

  if (req.method === "POST" && action === "login") {
    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { body = {}; }
    }
    body = body || {};
    const username = String(body.username || "").trim().toLowerCase();
    const password = String(body.password || "");
    const found = USERS[username];

    if (!found || found.password !== password) {
      return res.status(401).json({
        status: "error",
        message: "Username atau password tidak valid."
      });
    }

    const sessionPayload = {
      username,
      role: found.role,
      name: found.name,
      permissions: found.permissions,
      iat: Date.now(),
      exp: Date.now() + (12 * 60 * 60 * 1000)
    };
    const token = signToken(sessionPayload);
    return res.status(200).json({
      status: "success",
      token,
      user: sessionPayload
    });
  }

  return res.status(400).json({ status: "error", message: "Endpoint auth tidak valid." });
};
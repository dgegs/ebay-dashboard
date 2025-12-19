import "dotenv/config";
import express from "express";
import cors from "cors";
import sqlite3 from "sqlite3";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, ".env"), override: true });

const PORT = Number(process.env.PORT ?? 5174);




const app = express();
app.use(cors());
app.use(express.json());


const EBAY_ENV = process.env.EBAY_ENV || "sandbox"; // sandbox | production
const EBAY_MARKETPLACE_ID = process.env.EBAY_MARKETPLACE_ID || "EBAY_US";

function ebayBase() {
  return EBAY_ENV === "production"
    ? "https://api.ebay.com"
    : "https://api.sandbox.ebay.com";
}

// --- SQLite setup (simple snapshots table)
const db = new sqlite3.Database("./data.sqlite");
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query TEXT NOT NULL,
      taken_at TEXT NOT NULL,
      count INTEGER NOT NULL,
      min_price REAL,
      median_price REAL,
      max_price REAL
    )
  `);
});

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

// --- OAuth token cache
let cachedToken = null;
let tokenExpiresAt = 0;

async function getEbayAccessToken() {
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt - 30_000) return cachedToken;

  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing EBAY_CLIENT_ID or EBAY_CLIENT_SECRET in server/.env");
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: "https://api.ebay.com/oauth/api_scope"
  });

  const res = await fetch(`${ebayBase()}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const text = await res.text();
  if (!res.ok) throw new Error(`Token failed: ${res.status} ${text}`);

  const data = JSON.parse(text);
  cachedToken = data.access_token;
  tokenExpiresAt = now + data.expires_in * 1000;
  return cachedToken;
}

function pricesFromBrowseResults(json) {
  const items = json?.itemSummaries || [];
  const prices = items
    .map((it) => Number(it?.price?.value))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  const count = prices.length;
  const min = count ? prices[0] : null;
  const max = count ? prices[count - 1] : null;
  const median = count
    ? (count % 2
        ? prices[(count - 1) / 2]
        : (prices[count / 2 - 1] + prices[count / 2]) / 2)
    : null;

  return { count, min, median, max };
}

// ---------------- ROUTES ----------------

app.get("/api/health", (req, res) => {
  res.json({ ok: true, env: EBAY_ENV, marketplace: EBAY_MARKETPLACE_ID });
});

app.get("/api/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim() || "lego";
    const limit = Math.min(Number(req.query.limit || 10), 50);

    const token = await getEbayAccessToken();

    const url = new URL(`${ebayBase()}/buy/browse/v1/item_summary/search`);
    url.searchParams.set("q", q);
    url.searchParams.set("limit", String(limit));

    const ebayRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": EBAY_MARKETPLACE_ID,
        Accept: "application/json"
      }
    });

    const json = await ebayRes.json().catch(() => ({}));
    res.status(ebayRes.status).json(json);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/snapshot", async (req, res) => {
  try {
    const q = String(req.body?.q || "").trim();
    if (!q) return res.status(400).json({ error: "Missing q" });

    const token = await getEbayAccessToken();

    const url = new URL(`${ebayBase()}/buy/browse/v1/item_summary/search`);
    url.searchParams.set("q", q);
    url.searchParams.set("limit", "50");

    const ebayRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": EBAY_MARKETPLACE_ID,
        Accept: "application/json"
      }
    });

    const json = await ebayRes.json();
    if (!ebayRes.ok) return res.status(ebayRes.status).json(json);

    const stats = pricesFromBrowseResults(json);
    const takenAt = new Date().toISOString();

    await dbRun(
      `INSERT INTO snapshots (query, taken_at, count, min_price, median_price, max_price)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [q, takenAt, stats.count, stats.min, stats.median, stats.max]
    );

    res.json({ ok: true, query: q, takenAt, ...stats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/history", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.status(400).json({ error: "Missing q" });

    const rows = await dbAll(
      `SELECT taken_at, count, min_price, median_price, max_price
       FROM snapshots
       WHERE query = ?
       ORDER BY taken_at ASC`,
      [q]
    );

    res.json({ query: q, points: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

console.log("ENV PORT =", process.env.PORT);

app.listen(PORT, () => {
  console.log(`Server running on http://127.0.0.1:${PORT}`);
});

console.log('PORT FROM ENV:', process.env.PORT);
console.log('PORT USED:', PORT);


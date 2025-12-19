import { useState } from "react";

const API_BASE = "http://localhost:5174";

export default function EbayDashboard() {
  const [q, setQ] = useState("lego");
  const [results, setResults] = useState([]);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState("");

  const search = async () => {
  setErr("");

  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=10`);

  const text = await res.text();      // <-- read raw response
  let data = null;
  try {
    data = JSON.parse(text);          // <-- parse only if possible
  } catch {
    data = null;
  }

  if (!res.ok) {
    setErr(data?.error || data?.message || text || `Search failed (${res.status})`);
    return;
  }

  setResults(data?.itemSummaries || []);
};

  const snapshot = async () => {
    setErr("");
    const res = await fetch(`${API_BASE}/api/snapshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q })
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data?.error || data?.message || "Snapshot failed");
      return;
    }
    await loadHistory();
  };

  const loadHistory = async () => {
    setErr("");
    const res = await fetch(`${API_BASE}/api/history?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!res.ok) {
      setErr(data?.error || data?.message || "History failed");
      return;
    }
    setHistory(data.points || []);
  };

  return (
    <div style={{ padding: 16 }}>
      <h2>eBay Search + Price History (Starter)</h2>

      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} />
        <button onClick={search}>Search</button>
        <button onClick={snapshot}>Save snapshot</button>
        <button onClick={loadHistory}>Load history</button>
      </div>

      {err && <p style={{ color: "crimson" }}>{err}</p>}

      <h3>Search results</h3>
      <ul>
        {results.map((it) => (
          <li key={it.itemId}>
            {it.title} — {it.price?.value} {it.price?.currency}
          </li>
        ))}
      </ul>

      <h3>Price history snapshots</h3>
      <table border="1" cellPadding="6">
        <thead>
          <tr>
            <th>taken_at</th>
            <th>count</th>
            <th>min</th>
            <th>median</th>
            <th>max</th>
          </tr>
        </thead>
        <tbody>
          {history.map((p) => (
            <tr key={p.taken_at}>
              <td>{p.taken_at}</td>
              <td>{p.count}</td>
              <td>{p.min_price ?? "-"}</td>
              <td>{p.median_price ?? "-"}</td>
              <td>{p.max_price ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

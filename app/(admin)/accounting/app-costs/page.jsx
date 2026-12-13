// app/(admin)/accounting/app-costs/page.jsx
// The monthly app-cost statement (migration 264): what the clinic's
// software cost in a month, the plans it's built from, and where it's
// emailed on the 1st. See lib/appCostStatement.js.

'use client';

import { useCallback, useEffect, useState } from 'react';

const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function lastMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const ROW = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 };

const BLANK = { name: '', vendor: '', amount: '', currency: 'USD', month: '' };

export default function AppCostsPage() {
  const [month, setMonth] = useState(lastMonth);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [draft, setDraft] = useState(BLANK);
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch(`/api/accounting/app-costs?month=${month}`);
    const json = await res.json();
    if (!res.ok) return setError(json.error || 'Could not load');
    setData(json);
    setSettings((s) => s || json.settings);
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  async function call(method, url, body) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || 'Something went wrong');
      return null;
    }
    return json;
  }

  async function addItem(e) {
    e.preventDefault();
    if (await call('POST', '/api/accounting/app-costs', { item: { ...draft, month: draft.month || null } })) {
      setDraft(BLANK);
      load();
    }
  }

  async function saveItem(item, change) {
    if (await call('PATCH', '/api/accounting/app-costs', { id: item.id, ...change })) load();
  }

  async function removeItem(item) {
    if (!window.confirm(`Remove "${item.name}"?`)) return;
    if (await call('DELETE', `/api/accounting/app-costs?id=${item.id}`)) load();
  }

  async function saveSettings(e) {
    e.preventDefault();
    if (await call('PUT', '/api/accounting/app-costs', { settings })) {
      setNotice('Settings saved');
      load();
    }
  }

  async function emailNow() {
    const to = data?.settings.cost_statement_email || data?.settings.default_email;
    if (!window.confirm(`Email the ${data?.statement.label} statement to ${to}?`)) return;
    const json = await call('POST', '/api/accounting/app-costs/email', { month });
    if (json) {
      setNotice(`Emailed to ${json.emailed_to}`);
      load();
    }
  }

  const s = data?.statement;
  const recurring = (data?.items || []).filter((i) => !i.month);
  const oneOffs = (data?.items || []).filter((i) => i.month);
  const sentThis = data?.sent.find((x) => x.month.slice(0, 7) === month);

  return (
    <div>
      <div className="page-header">
        <h1>App Costs</h1>
        <div className="page-header-actions">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" style={{ width: 132 }} />
          <a href={`/api/accounting/app-costs/pdf?month=${month}`} target="_blank" rel="noreferrer" className="button-link">
            📄 PDF
          </a>
          <button type="button" onClick={emailNow} disabled={busy || !data} title="Email it to the accountant now">
            ✉️
          </button>
          <a href="/accounting" className="button-link" title="Accounting">
            ←
          </a>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {notice && <p className="visit-meta">✓ {notice}</p>}

      {s && (
        <div className="card">
          <div className="page-header" style={{ marginBottom: 4 }}>
            <h2 style={{ margin: 0 }}>
              {s.label}: AED {money(s.totalAed)}
            </h2>
            <span className="visit-meta">
              {sentThis?.emailed_at
                ? `Emailed ${new Date(sentThis.emailed_at).toLocaleDateString('en-GB')} to ${sentThis.emailed_to}`
                : 'Not emailed yet'}
            </span>
          </div>
          {s.groups.length === 0 && <p className="visit-meta">No costs recorded for this month.</p>}
          {s.groups.map((g) => (
            <div key={g.name} style={{ marginTop: 10 }}>
              <div style={ROW}>
                <strong>{g.name}</strong>
                <strong style={{ whiteSpace: 'nowrap' }}>AED {money(g.aed)}</strong>
              </div>
              {g.lines.map((l, i) => (
                <div key={i} style={{ ...ROW, borderTop: '1px solid #eee', padding: '3px 0 3px 10px' }}>
                  <span>
                    {l.name}{' '}
                    <span className="visit-meta">
                      · {l.detail}
                      {l.currency === 'USD' ? ` · USD ${money(l.amount)}` : ''}
                    </span>
                  </span>
                  <span style={{ whiteSpace: 'nowrap' }}>{money(l.aed)}</span>
                </div>
              ))}
            </div>
          ))}
          <p className="visit-meta">
            Emailed automatically on the 1st of each month for the month before. AI, transcription and WhatsApp are counted
            by the app; WhatsApp counting started 13 Dec 2026, so add Meta&apos;s invoice as a one-off for earlier months.
          </p>
        </div>
      )}

      {data && (
        <div className="card">
          <h2>Plans and one-off charges</h2>
          {[...recurring, ...oneOffs].map((item) => (
            <div key={item.id} style={{ ...ROW, borderTop: '1px solid #eee', padding: '4px 0', opacity: item.active ? 1 : 0.5 }}>
              <span>
                {item.name}{' '}
                <span className="visit-meta">
                  · {item.vendor ? `${item.vendor} · ` : ''}
                  {item.month ? `one-off ${item.month.slice(0, 7)}` : 'monthly'}
                </span>
              </span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>
                {item.currency} {money(item.amount)}
                <input
                  type="checkbox"
                  checked={item.active}
                  onChange={(e) => saveItem(item, { active: e.target.checked })}
                  title="Counted on the statement"
                  aria-label="Active"
                />
                <button type="button" onClick={() => removeItem(item)} disabled={busy} aria-label="Remove" style={{ width: 'auto', margin: 0, padding: '0 6px', background: 'none', color: '#999', boxShadow: 'none' }}>
                  ✕
                </button>
              </span>
            </div>
          ))}
          <form onSubmit={addItem} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            <input placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required style={{ flex: '2 1 160px' }} />
            <input placeholder="Vendor" value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} style={{ flex: '1 1 100px' }} />
            <input type="number" step="0.01" placeholder="Amount" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} required style={{ width: 90 }} />
            <select value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })}>
              <option>USD</option>
              <option>AED</option>
            </select>
            <input type="month" value={draft.month} onChange={(e) => setDraft({ ...draft, month: e.target.value })} title="Leave empty for every month; pick a month for a one-off charge" />
            <button type="submit" disabled={busy}>
              + Add
            </button>
          </form>
          <p className="visit-meta">No month = charged every month. With a month = a one-off for that month only.</p>
        </div>
      )}

      {settings && (
        <form className="card" onSubmit={saveSettings}>
          <h2>Sending and rates</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'end' }}>
            <label style={{ flex: '2 1 220px' }}>
              Accountant&apos;s email
              <input
                type="email"
                value={settings.cost_statement_email || ''}
                placeholder={settings.default_email}
                onChange={(e) => setSettings({ ...settings, cost_statement_email: e.target.value })}
              />
            </label>
            <label style={{ width: 110 }}>
              AED per USD
              <input type="number" step="0.0001" value={settings.cost_usd_aed} onChange={(e) => setSettings({ ...settings, cost_usd_aed: e.target.value })} />
            </label>
            <label style={{ width: 140 }}>
              Transcription USD/hour
              <input
                type="number"
                step="0.01"
                value={settings.cost_transcription_usd_per_hour}
                onChange={(e) => setSettings({ ...settings, cost_transcription_usd_per_hour: e.target.value })}
              />
            </label>
            {Object.entries(settings.cost_whatsapp_aed || {}).map(([cat, rate]) => (
              <label key={cat} style={{ width: 120 }}>
                WhatsApp {cat} AED
                <input
                  type="number"
                  step="0.001"
                  value={rate}
                  onChange={(e) => setSettings({ ...settings, cost_whatsapp_aed: { ...settings.cost_whatsapp_aed, [cat]: e.target.value } })}
                />
              </label>
            ))}
            <button type="submit" disabled={busy}>
              Save
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtDate } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import PageHeader from '../components/PageHeader';
import { ErrorBox, Empty, TableSkeleton, TileSkeleton } from '../components/LoadState';
import { StatusPill, StageBadge } from '../components/Badges';
import { Search, X, Upload, FileText, Inbox, CheckCircle, AlertTriangle, Users } from '../components/Icons';

/* The HRMS employee export, matched against the Position Register and the
   applications. REVIEW ONLY: the server stages each upload and recomputes the
   comparison on every load; nothing on this page writes to a seat or an
   application. Merging is the next step, once this comparison is signed off. */

const CHIP = 'inline-block px-2 py-0.5 rounded-sm text-[11px] font-semibold uppercase tracking-[1px] whitespace-nowrap';
const TONE = {
  green: 'bg-brand-green/10 text-brand-green',
  red: 'bg-brand-red/10 text-brand-red',
  amber: 'bg-brand-amber/12 text-brand-amber',
  muted: 'bg-muted/12 text-muted',
};

// Listed in review order: what most needs HR's eye comes first.
const OUTCOMES = {
  left_seat_held: { label: 'Left · seat still held', tone: 'red' },
  pcn_conflict: { label: 'PCN shared in HRMS', tone: 'red' },
  unknown_pcn: { label: 'PCN not in register', tone: 'red' },
  register_differs: { label: 'Register differs', tone: 'red' },
  no_pcn: { label: 'No PCN in HRMS', tone: 'amber' },
  matched: { label: 'Matched', tone: 'green' },
  left_clear: { label: 'Left', tone: 'muted' },
};
const ORDER = Object.keys(OUTCOMES);

// Tile filters. Each names the outcomes it shows; null shows everything.
const FILTERS = [
  { key: 'all', label: 'In Report', outcomes: null, icon: Users },
  { key: 'matched', label: 'Matched', outcomes: ['matched'], icon: CheckCircle },
  { key: 'differs', label: 'Register Differs', outcomes: ['register_differs'], tone: 'red' },
  { key: 'conflict', label: 'PCN Shared in HRMS', outcomes: ['pcn_conflict'], tone: 'red' },
  { key: 'pcn', label: 'PCN Missing / Unknown', outcomes: ['unknown_pcn', 'no_pcn'], tone: 'amber' },
  { key: 'held', label: 'Left · Seat Held', outcomes: ['left_seat_held'], tone: 'red' },
  { key: 'left', label: 'Left · Clear', outcomes: ['left_clear'] },
];

const ISSUE_STYLE = {
  error: 'text-brand-red',
  warn: 'text-brand-amber',
  info: 'text-muted',
};

function OutcomePill({ outcome }) {
  const m = OUTCOMES[outcome] || { label: outcome, tone: 'muted' };
  return <span className={`${CHIP} ${TONE[m.tone]}`}>{m.label}</span>;
}

function EmploymentPill({ active, status }) {
  return <span className={`${CHIP} ${active ? TONE.green : TONE.muted}`}>{status || (active ? 'Active' : 'Left')}</span>;
}

function Issues({ issues }) {
  if (!issues?.length) return null;
  return (
    <ul className="mt-1.5 space-y-0.5">
      {issues.map((i, n) => (
        <li key={n} className={`text-[11.5px] leading-snug flex gap-1.5 ${ISSUE_STYLE[i.level] || ''}`}>
          <span aria-hidden="true">{i.level === 'error' ? '●' : i.level === 'warn' ? '▲' : '·'}</span>
          <span>{i.text}</span>
        </li>
      ))}
    </ul>
  );
}

function Tile({ n, label, tone, icon: IconCmp, active, onClick, sub }) {
  const color = n > 0 && tone === 'red' ? 'text-brand-red' : n > 0 && tone === 'amber' ? 'text-brand-amber' : 'text-ink';
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`text-left bg-card border rounded-md p-4 cursor-pointer transition-colors duration-150 hover:border-berry active:scale-[0.99] ${active ? 'border-berry ring-1 ring-berry' : 'border-line'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className={`font-display text-[30px] font-semibold leading-none tabular-nums ${color}`}>{n}</div>
        {IconCmp && <IconCmp size={16} className="text-muted/70 mt-0.5" />}
      </div>
      <div className="font-button text-[11px] font-medium text-muted uppercase tracking-[1.5px] mt-2">{label}</div>
      {sub && <div className="mini mt-0.5">{sub}</div>}
    </button>
  );
}

export default function EmployeeReportPage() {
  // Served in both the HR panel and the /admin site — each passes its own session.
  const { user, client } = useAuth();
  const { api } = client;
  const toast = useToast();
  const canUpload = Boolean(user?.can_upload_reports || (user?.roles || []).includes('admin'));

  const [reports, setReports] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [err, setErr] = useState(null);
  const [uploading, setUploading] = useState(false);

  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const fileRef = useRef(null);

  const loadList = useCallback(async (selectId) => {
    setErr(null);
    try {
      const d = await api.get('/employee-reports');
      setReports(d.reports || []);
      setSelectedId((cur) => selectId || cur || d.reports?.[0]?.id || '');
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (id) => {
    if (!id) { setData(null); return; }
    setDetailLoading(true);
    setErr(null);
    try {
      setData(await api.get(`/employee-reports/${id}`));
    } catch (e) {
      setErr(e.message);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { loadDetail(selectedId); }, [selectedId, loadDetail]);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be chosen again after a fix
    if (!file) return;
    setUploading(true);
    try {
      const d = await client.uploadEmployeeReport(file);
      toast(`${d.report.original_name}: ${d.report.row_count} employees uploaded`);
      setFilter('all');
      setQ('');
      await loadList(d.report.id);
    } catch (ex) {
      toast(ex.message, 'error');
    } finally {
      setUploading(false);
    }
  }

  const rows = useMemo(() => {
    let list = data?.rows || [];
    const f = FILTERS.find((x) => x.key === filter);
    if (f?.outcomes) list = list.filter((r) => f.outcomes.includes(r.outcome));
    const needle = q.trim().toLowerCase();
    if (needle) {
      list = list.filter((r) => [r.emp_id, r.name, r.pcn, r.designation, r.seat?.occupant_name, r.application?.reference_id]
        .some((v) => String(v || '').toLowerCase().includes(needle)));
    }
    return [...list].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome) || a.row - b.row);
  }, [data, filter, q]);

  const s = data?.summary || {};
  const tileCount = (f) => (f.outcomes ? f.outcomes.reduce((n, o) => n + (s[o] || 0), 0) : s.rows || 0);
  const report = data?.report;
  const anyFilter = filter !== 'all' || q;

  const uploadButton = canUpload && (
    <>
      <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={onFile} />
      <button type="button" className="btn" disabled={uploading} onClick={() => fileRef.current?.click()}>
        <Upload size={14} />
        {uploading ? 'Uploading…' : 'Upload HRMS export'}
      </button>
    </>
  );

  return (
    <div>
      <PageHeader
        title="Employee Report"
        sub="HRMS export matched against the Position Register · review only"
        action={uploadButton}
      />

      {loading ? (
        <>
          <TileSkeleton count={7} />
          <TableSkeleton rows={8} />
        </>
      ) : !reports?.length ? (
        <div className="card">
          <ErrorBox error={err} onRetry={() => loadList()} />
          <Empty icon={FileText} title="No HRMS report uploaded yet">
            {canUpload
              ? 'Use Upload HRMS export above to add the employee export (.xlsx). Each employee is matched to their PCN seat and application, and the differences are listed here for review.'
              : 'The employee export is uploaded by the administrator or by someone they have given upload access to.'}
          </Empty>
        </div>
      ) : (
        <>
          <div className="infobar">
            <b>Review only.</b> Each employee in the HRMS export is matched to the register by <b>PCN</b>, and to their
            application by employee code, phone, email or name. Nothing on this page changes a seat or an
            application. The comparison is re-run against the register every time this page loads.
          </div>

          <div className="flex gap-2 flex-wrap items-center mb-4">
            <label className="font-button text-[11px] font-medium uppercase tracking-[1.5px] text-muted" htmlFor="er-report">
              Report
            </label>
            <select
              id="er-report"
              className="inp w-auto min-w-[280px] max-w-full"
              value={selectedId}
              onChange={(e) => { setSelectedId(e.target.value); setFilter('all'); }}
            >
              {reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.original_name} — {fmtDate(r.uploaded_at)} · {r.row_count} employees
                </option>
              ))}
            </select>
            {report && (
              <span className="mini">
                Uploaded by {report.uploaded_by_name || 'unknown'} on {fmtDate(report.uploaded_at)}
                {report.companies?.length ? ` · ${report.companies.join(', ')}` : ''}
                {data?.checked_at ? ` · checked ${new Date(data.checked_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}
              </span>
            )}
            <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => loadDetail(selectedId)} disabled={detailLoading}>
              {detailLoading ? 'Checking…' : 'Re-check'}
            </button>
          </div>

          <ErrorBox error={err} onRetry={() => loadDetail(selectedId)} />

          {!data ? (
            <>
              <TileSkeleton count={7} />
              <TableSkeleton rows={8} />
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-3 mb-5">
                {FILTERS.map((f) => (
                  <Tile
                    key={f.key}
                    n={tileCount(f)}
                    label={f.label}
                    tone={f.tone}
                    icon={f.icon}
                    sub={f.key === 'all' ? `${s.active || 0} active · ${s.left || 0} left` : null}
                    active={filter === f.key}
                    onClick={() => setFilter(f.key)}
                  />
                ))}
              </div>

              {report?.skipped?.length > 0 && (
                <div className="placeholder-warn">
                  <AlertTriangle size={14} className="mt-px" />
                  <span>
                    {report.skipped.length} row{report.skipped.length === 1 ? '' : 's'} in the file could not be used:{' '}
                    {report.skipped.map((k) => `row ${k.row} — ${k.reason}`).join('; ')}
                  </span>
                </div>
              )}

              <div className="card">
                <h2 className="card-h">
                  Employees in the HRMS export
                  <span className="r">{s.linked || 0} linked to an application</span>
                </h2>

                <div className="flex gap-2 flex-wrap items-center mb-3">
                  <div className="relative">
                    <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
                    <input
                      className="inp w-auto min-w-[260px] pl-8"
                      placeholder="Search name / Emp ID / PCN / reference…"
                      aria-label="Search employees"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                    />
                  </div>
                  {anyFilter && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFilter('all'); setQ(''); }}>
                      <X size={12} />
                      Clear
                    </button>
                  )}
                  <span className="mini tabular-nums ml-auto">Showing {rows.length} of {s.rows || 0}</span>
                </div>

                <div className="tbl-scroll">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Emp ID</th><th>Employee (HRMS)</th><th>HRMS Status</th><th>PCN (HRMS)</th>
                        <th>Register Seat</th><th>Application</th><th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 ? (
                        <tr>
                          <td colSpan={7}>
                            <Empty icon={Inbox} title="Nothing here">
                              {anyFilter ? 'No employee matches this filter.' : 'The report has no employee rows.'}
                            </Empty>
                          </td>
                        </tr>
                      ) : rows.map((r) => (
                        <tr key={r.emp_id} className={OUTCOMES[r.outcome]?.tone === 'red' ? 'row-alert' : undefined}>
                          <td className="whitespace-nowrap">
                            <div className="font-mono font-semibold text-ink">{r.emp_id}</div>
                            <div className="mini">row {r.row}</div>
                          </td>
                          <td className="min-w-[180px]">
                            <div className="font-semibold text-ink">{r.name}</div>
                            <div className="mini">
                              {[r.designation, r.grade].filter(Boolean).join(' · ')}
                            </div>
                            <div className="mini">{[r.department, r.sub_department].filter(Boolean).join(' / ')}</div>
                            {r.doj && <div className="mini">DOJ {fmtDate(r.doj)}</div>}
                          </td>
                          <td className="whitespace-nowrap">
                            <EmploymentPill active={r.active} status={r.employment_status} />
                            {r.probation_status && <div className="mini mt-1">{r.probation_status}</div>}
                            {r.lwd && <div className="mini">LWD {fmtDate(r.lwd)}</div>}
                          </td>
                          <td className="whitespace-nowrap">
                            {r.pcn ? <span className="pcn">{r.pcn}</span> : <span className="mini">—</span>}
                          </td>
                          <td className="min-w-[160px]">
                            {r.seat ? (
                              <>
                                <StatusPill status={r.seat.status} />
                                <div className="mt-1 text-ink">
                                  {r.seat.occupant_name || <span className="mini">no occupant named</span>}
                                </div>
                                <div className="mini">{r.seat.designation} · {r.seat.grade}</div>
                              </>
                            ) : (
                              <span className="mini">{r.pcn ? 'not in register' : '—'}</span>
                            )}
                          </td>
                          <td className="min-w-[150px]">
                            {r.application ? (
                              <>
                                <div className="font-mono text-[11.5px] text-ink">{r.application.reference_id}</div>
                                <div className="mt-1"><StageBadge stage={r.application.stage} /></div>
                                {r.application.pcn && <div className="mini mt-1">seat {r.application.pcn}</div>}
                                <div className="mini">matched by {r.application.match_basis.toLowerCase()}</div>
                              </>
                            ) : (
                              <span className="mini">none found</span>
                            )}
                          </td>
                          <td className="min-w-[240px]">
                            <OutcomePill outcome={r.outcome} />
                            <Issues issues={r.issues} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card" id="register-only">
                <h2 className="card-h">
                  Filled in the register, no active employee on that PCN in HRMS
                  <span className="r">
                    {(data.register_only || []).length} seat{(data.register_only || []).length === 1 ? '' : 's'}
                  </span>
                </h2>
                {(data.register_only || []).length === 0 ? (
                  <Empty icon={CheckCircle} title="Every Filled seat is accounted for">
                    Each Filled seat in the units this report covers has an active HRMS employee on its PCN.
                  </Empty>
                ) : (
                  <div className="tbl-scroll">
                    <table className="tbl">
                      <thead>
                        <tr><th>PCN</th><th>Seat</th><th>Occupant (register)</th><th>Application</th><th>What HRMS shows</th></tr>
                      </thead>
                      <tbody>
                        {data.register_only.map((p) => (
                          <tr key={p.id} className={p.level === 'error' ? 'row-alert' : undefined}>
                            <td className="pcn whitespace-nowrap">{p.pcn}</td>
                            <td>
                              <div>{p.designation}</div>
                              <div className="mini">{p.department} · {p.grade}</div>
                            </td>
                            <td className="font-semibold text-ink">{p.occupant_name || <span className="mini font-normal">no name</span>}</td>
                            <td>
                              {p.application ? (
                                <>
                                  <div className="font-mono text-[11.5px] text-ink">{p.application.reference_id}</div>
                                  {p.application.date_of_joining && <div className="mini">DOJ {fmtDate(p.application.date_of_joining)}</div>}
                                  {p.application.employee_code && <div className="mini">Emp {p.application.employee_code}</div>}
                                </>
                              ) : (
                                <span className="mini">no application linked</span>
                              )}
                            </td>
                            <td className={`text-[12px] ${p.level === 'error' ? 'text-brand-red' : 'text-muted'}`}>{p.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

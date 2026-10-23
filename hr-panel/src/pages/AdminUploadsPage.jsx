import { useCallback, useEffect, useRef, useState } from 'react';
import { adminClient } from '../lib/api';
import PageHeader from '../components/PageHeader';
import { fmtDateTime } from '../lib/format';
import { useToast } from '../context/ToastContext';
import ConfirmDialog from '../components/ConfirmDialog';
import { ErrorBox, Empty, TableSkeleton } from '../components/LoadState';
import { Upload, FileText, Trash, AlertTriangle } from '../components/Icons';

/* Admin → Report Uploads. The server parses each HRMS export, keeps it as a
   staged copy and compares it with the Position Register — nothing is merged
   into seats or applications. The full comparison is on the Employee Report
   tab; this page uploads and keeps the history tidy (only admins can remove). */

// The /admin site's own session — never the HR panel's.
const { api, uploadEmployeeReport } = adminClient;

// Summary columns, in review order. `bad` counts are tinted when non-zero.
const COUNTS = [
  { key: 'matched', label: 'Matched' },
  { key: 'register_differs', label: 'Register differs', bad: true },
  { key: 'pcn_conflict', label: 'PCN shared', bad: true },
  { key: 'pcn', label: 'PCN missing / unknown', bad: true, of: ['unknown_pcn', 'no_pcn'] },
  { key: 'left_seat_held', label: 'Left · seat held', bad: true },
  { key: 'register_only', label: 'Seats not in HRMS', bad: true },
];
const countOf = (s, c) => (c.of ? c.of.reduce((n, k) => n + (s?.[k] || 0), 0) : s?.[c.key] || 0);

export default function ReportsPage() {
  const toast = useToast();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [lastUpload, setLastUpload] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const d = await api.get('/employee-reports');
      setReports(d.reports || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const d = await uploadEmployeeReport(file);
      setLastUpload(d);
      toast(`${d.report.original_name}: ${d.report.row_count} employees uploaded`);
      await load();
    } catch (ex) {
      toast(ex.message, 'error');
    } finally {
      setUploading(false);
    }
  }

  async function confirmDelete() {
    setDeleteBusy(true);
    try {
      await api.del(`/employee-reports/${toDelete.id}`);
      toast(`Removed ${toDelete.original_name}`);
      if (lastUpload?.report.id === toDelete.id) setLastUpload(null);
      await load();
    } catch (ex) {
      toast(ex.message, 'error');
    } finally {
      setDeleteBusy(false);
      setToDelete(null);
    }
  }

  return (
    <div>
      <PageHeader title="Report Uploads" sub="HRMS employee export · compared, never merged" />

      <div className="card">
        <h2 className="card-h">Upload HRMS export</h2>
        <div className="infobar">
          Upload the employee export from HRMS as it comes out (<b>.xlsx</b>, the sheet with Emp ID, Emp Name and
          Position Control Number columns). Each employee is matched to their PCN seat and application; HR reviews
          the result on the <b>Employee Report</b> tab. Nothing in the register changes. PAN, UAN,
          date of birth and blood group in the file are not stored.
        </div>
        <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={onFile} />
        <button type="button" className="btn" disabled={uploading} onClick={() => fileRef.current?.click()}>
          <Upload size={14} />
          {uploading ? 'Uploading…' : 'Choose file and upload'}
        </button>

        {lastUpload && (
          <div className="mt-4 border border-line rounded-sm p-3.5 bg-cream/40">
            <div className="font-semibold text-ink">
              {lastUpload.report.original_name} — {lastUpload.report.row_count} employees
              <span className="mini font-normal ml-2">
                {lastUpload.summary.active} active · {lastUpload.summary.left} left
              </span>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2">
              {COUNTS.map((c) => {
                const n = countOf(lastUpload.summary, c);
                return (
                  <span key={c.key} className="text-[12.5px]">
                    <b className={`tabular-nums ${c.bad && n > 0 ? 'text-brand-red' : 'text-ink'}`}>{n}</b>{' '}
                    <span className="text-muted">{c.label}</span>
                  </span>
                );
              })}
            </div>
            {lastUpload.report.skipped_count > 0 && (
              <div className="flex items-center gap-1.5 text-brand-amber text-[12px] mt-2">
                <AlertTriangle size={13} />
                {lastUpload.report.skipped_count} row(s) in the file could not be used — the Employee Report tab lists them.
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-h">
          Upload history
          <span className="r">{reports.length} upload{reports.length === 1 ? '' : 's'}</span>
        </h2>
        <ErrorBox error={err} onRetry={load} />
        {loading ? (
          <TableSkeleton rows={4} />
        ) : reports.length === 0 ? (
          <Empty icon={FileText} title="Nothing uploaded yet">
            The first HRMS export you upload appears here, and on the Employee Report tab.
          </Empty>
        ) : (
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="min-w-[170px]">File</th><th>Uploaded</th><th className="num wrap">Employees</th>
                  {COUNTS.map((c) => <th key={c.key} className="num wrap">{c.label}</th>)}
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="font-semibold text-ink">{r.original_name}</div>
                      {r.companies?.length > 0 && <div className="mini">{r.companies.join(', ')}</div>}
                    </td>
                    <td className="whitespace-nowrap">
                      {fmtDateTime(r.uploaded_at)}
                      <div className="mini">by {r.uploaded_by_name || 'unknown'}</div>
                    </td>
                    <td className="num">{r.row_count}</td>
                    {COUNTS.map((c) => {
                      const n = countOf(r.summary, c);
                      return (
                        <td key={c.key} className={`num ${c.bad && n > 0 ? 'text-brand-red font-semibold' : ''}`}>{n}</td>
                      );
                    })}
                    <td className="text-right">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${r.original_name}`}
                        title="Remove this upload"
                        onClick={() => setToDelete(r)}
                      >
                        <Trash size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mini mt-2">Counts are as they stood at upload. The Employee Report tab re-runs the comparison against the register live.</p>
          </div>
        )}
      </div>

      {toDelete && (
        <ConfirmDialog
          title="Remove this upload?"
          body={(
            <>
              <b>{toDelete.original_name}</b> ({toDelete.row_count} employees, uploaded {fmtDateTime(toDelete.uploaded_at)})
              will be removed from the history and from the Employee Report tab. The register is not
              affected — nothing from this file was ever merged.
            </>
          )}
          confirmLabel="Remove"
          tone="danger"
          busy={deleteBusy}
          onCancel={() => setToDelete(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

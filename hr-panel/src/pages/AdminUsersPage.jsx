import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminClient } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import { ErrorBox, Empty, TableSkeleton } from '../components/LoadState';
import { UserPlus, Users, Search, X, Inbox } from '../components/Icons';
import { credentialProblem, CREDENTIAL_HINT, loginIdProblem, LOGIN_ID_HINT } from '../lib/credential';

// The /admin site's own session — never the HR panel's.
const { api } = adminClient;

/* Admin → Users: every account on the site, and what it can reach. Access is
   per sign-in: the HR panel (hr_admin), the Interview panel (interviewer) and
   this Admin site at /admin (admin), each with its own login page. Upload access
   is separate — it lets an HR user upload the HRMS employee report on the HR
   panel's Employee Report tab. */

const ACCESS = [
  { role: 'hr_admin', label: 'HR Panel', hint: 'Positions, applications, registers, Employee Report tab', chip: 'bg-berry-soft text-berry' },
  { role: 'interviewer', label: 'Interview Panel', hint: 'Scores the candidates they are appointed to', chip: 'bg-brand-blue/10 text-brand-blue' },
  { role: 'admin', label: 'Admin', hint: 'This site (/admin): accounts and employee report uploads', chip: 'bg-footer text-cream' },
];
const CHIP = 'inline-block px-2 py-0.5 rounded-sm text-[11px] font-semibold uppercase tracking-[1px] whitespace-nowrap';

const SHOW = [
  { key: '', label: 'All accounts' },
  { key: 'hr_admin', label: 'HR Panel access' },
  { key: 'interviewer', label: 'Interview Panel access' },
  { key: 'admin', label: 'Admin access' },
  { key: 'upload', label: 'Can upload report' },
  { key: 'disabled', label: 'Disabled' },
];

const splitDepartments = (s) => String(s || '').split(',').map((d) => d.trim()).filter(Boolean);

function AccessChips({ roles }) {
  return (
    <span className="inline-flex gap-1 flex-wrap">
      {ACCESS.filter((a) => (roles || []).includes(a.role)).map((a) => (
        <span key={a.role} className={`${CHIP} ${a.chip}`}>{a.label}</span>
      ))}
    </span>
  );
}

// Add and edit share one form. On edit the password is blank unless it is being
// reset, so a save never re-hashes a login the admin did not mean to touch.
function UserModal({ user, onClose, onSaved }) {
  const toast = useToast();
  const { user: me } = useAuth();
  const editing = Boolean(user);
  const isSelf = editing && String(user.id) === String(me?.id);
  const [form, setForm] = useState(() => ({
    name: user?.name || '',
    email: user?.email || '',
    loginId: user?.loginId || '',
    password: '',
    roles: user?.roles || ['hr_admin'],
    can_upload_reports: Boolean(user?.can_upload_reports),
    department: user?.department || '',
    departments: (user?.departments || []).join(', '),
    designation: user?.designation || '',
    active: user ? user.active !== false : true,
  }));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const pwProblem = form.password ? credentialProblem(form.password) : '';
  const idProblem = loginIdProblem(form.loginId);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const toggleRole = (role) => setForm((f) => ({
    ...f,
    roles: f.roles.includes(role) ? f.roles.filter((r) => r !== role) : [...f.roles, role],
  }));

  async function save(e) {
    e.preventDefault();
    setErr(null);
    if (!form.name.trim() || !form.email.trim()) { setErr('Name and email are required'); return; }
    if (idProblem) { setErr(idProblem); return; }
    if (!editing && !form.password) { setErr('Set a PIN or password for the new account'); return; }
    if (pwProblem) { setErr(pwProblem); return; }
    if (!form.roles.length) { setErr('Tick at least one panel this person can sign in to'); return; }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        email: form.email.trim(),
        loginId: form.loginId.trim(), // blank clears it
        roles: form.roles,
        can_upload_reports: form.can_upload_reports,
        department: form.department.trim(),
        departments: splitDepartments(form.departments),
        designation: form.designation.trim(),
      };
      if (form.password) body.password = form.password;
      if (editing) {
        body.active = form.active;
        await api.patch(`/admin/users/${user.id}`, body);
        toast(`Account updated: ${body.name}`);
      } else {
        await api.post('/admin/users', body);
        toast(`Account created: ${body.name}`);
      }
      onSaved();
      onClose();
    } catch (ex) {
      setErr(ex.message); // duplicate email / login ID, last-admin and self-lockout guards
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-2xl" labelledBy="user-modal-h">
      <h2 id="user-modal-h" className="card-h">{editing ? 'Edit Account' : 'Add Account'}</h2>
      <form onSubmit={save}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2.5">
          <div>
            <label className="lbl" htmlFor="um-name">Full Name <span className="text-brand-red">*</span></label>
            <input id="um-name" className="inp" value={form.name} onChange={set('name')} autoFocus={!editing} />
          </div>
          <div>
            <label className="lbl" htmlFor="um-email">Email <span className="text-brand-red">*</span></label>
            <input id="um-email" className="inp" type="email" inputMode="email" autoComplete="off" value={form.email} onChange={set('email')} />
          </div>
          <div>
            <label className="lbl" htmlFor="um-loginid">Login ID</label>
            <input
              id="um-loginid"
              className="inp"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={form.loginId}
              onChange={set('loginId')}
              placeholder="e.g. rakesh.k"
            />
            <p className={`mini mt-1 ${idProblem ? 'text-brand-red' : ''}`}>{idProblem || `${LOGIN_ID_HINT}.`}</p>
          </div>
          <div>
            <label className="lbl" htmlFor="um-pw">
              {editing ? 'New PIN or Password' : <>PIN or Password <span className="text-brand-red">*</span></>}
            </label>
            <input
              id="um-pw"
              className="inp"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set('password')}
              placeholder={editing ? 'leave blank to keep current' : '6-digit PIN or password'}
            />
            <p className={`mini mt-1 ${pwProblem ? 'text-brand-red' : ''}`}>{pwProblem || `${CREDENTIAL_HINT}.`}</p>
          </div>
          <div>
            <label className="lbl" htmlFor="um-desig">Designation</label>
            <input id="um-desig" className="inp" value={form.designation} onChange={set('designation')} />
          </div>
          <div>
            <label className="lbl" htmlFor="um-dept">Department</label>
            <input id="um-dept" className="inp" value={form.department} onChange={set('department')} />
          </div>
          <div>
            <label className="lbl" htmlFor="um-depts">Also Interviews For</label>
            <input id="um-depts" className="inp" value={form.departments} onChange={set('departments')} placeholder="comma-separated departments" />
          </div>
        </div>

        <fieldset className="mt-4 border border-line rounded-sm px-3.5 pb-2.5 pt-1">
          <legend className="lbl px-1">Can sign in to</legend>
          {ACCESS.map((a) => (
            <label key={a.role} className="check">
              <input
                type="checkbox"
                checked={form.roles.includes(a.role)}
                onChange={() => toggleRole(a.role)}
                disabled={isSelf && a.role === 'admin'}
              />
              <span>
                <b className="text-ink">{a.label}</b>
                <span className="mini block">
                  {isSelf && a.role === 'admin' ? 'You cannot remove your own admin access' : a.hint}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="mt-3 border border-line rounded-sm px-3.5 pb-2.5 pt-1">
          <legend className="lbl px-1">Employee report</legend>
          <label className="check">
            <input
              type="checkbox"
              checked={form.can_upload_reports || form.roles.includes('admin')}
              disabled={form.roles.includes('admin')}
              onChange={(e) => setForm((f) => ({ ...f, can_upload_reports: e.target.checked }))}
            />
            <span>
              <b className="text-ink">Can upload the HRMS employee report</b>
              <span className="mini block">
                {form.roles.includes('admin')
                  ? 'Admins can always upload.'
                  : form.roles.includes('hr_admin')
                    ? 'Shows the Upload button on the Employee Report tab.'
                    : 'Uploading happens on the Employee Report tab, so this also needs HR Panel access.'}
              </span>
            </span>
          </label>
        </fieldset>

        {editing && (
          <fieldset className="mt-3 border border-line rounded-sm px-3.5 pb-2.5 pt-1">
            <legend className="lbl px-1">Status</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.active}
                disabled={isSelf}
                onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
              />
              <span>
                <b className="text-ink">Account enabled</b>
                <span className="mini block">
                  {isSelf
                    ? 'You cannot disable your own account.'
                    : 'Untick to stop this person signing in. Their history (panel scores, uploads) is kept.'}
                </span>
              </span>
            </label>
          </fieldset>
        )}

        <ErrorBox error={err} />
        <div className="flex gap-2 mt-4">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create account'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

export default function UsersPage() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [show, setShow] = useState('');
  // null = closed, 'new' = add, user object = edit
  const [modal, setModal] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const d = await api.get('/admin/users');
      setUsers(d.users || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    let list = users;
    if (show === 'upload') list = list.filter((u) => u.can_upload_reports || u.roles.includes('admin'));
    else if (show === 'disabled') list = list.filter((u) => u.active === false);
    else if (show) list = list.filter((u) => u.roles.includes(show));
    const needle = q.trim().toLowerCase();
    if (needle) {
      list = list.filter((u) => [u.name, u.email, u.loginId, u.designation, u.department]
        .some((v) => String(v || '').toLowerCase().includes(needle)));
    }
    return list;
  }, [users, q, show]);

  const anyFilter = q || show;

  return (
    <div>
      <PageHeader
        title="Users"
        sub="Accounts for the HR panel, the Interview panel and Admin"
        action={(
          <button type="button" className="btn" onClick={() => setModal('new')}>
            <UserPlus size={14} />
            Add user
          </button>
        )}
      />

      <div className="card">
        <h2 className="card-h">
          Accounts
          <span className="r">{users.length} account{users.length === 1 ? '' : 's'}</span>
        </h2>
        <div className="infobar">
          Tick what each person can sign in to. <b>Can upload</b> lets an HR user upload the HRMS employee
          report on the Employee Report tab; admins can always upload. A <b>disabled</b> account cannot sign in
          but keeps its history.
        </div>

        <div className="flex gap-2 flex-wrap items-center mb-3">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
            <input
              className="inp w-auto min-w-[240px] pl-8"
              placeholder="Search name / email / login ID / department…"
              aria-label="Search accounts"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select className="inp w-auto" aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}>
            {SHOW.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          {anyFilter && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setQ(''); setShow(''); }}>
              <X size={12} />
              Clear
            </button>
          )}
          <span className="mini tabular-nums ml-auto">Showing {filtered.length} of {users.length}</span>
        </div>

        <ErrorBox error={err} onRetry={load} />

        {loading ? (
          <TableSkeleton rows={8} />
        ) : (
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Name</th><th>Email</th><th>Login ID</th><th>Can Sign In To</th><th>Report Upload</th>
                  <th>Department</th><th>Status</th><th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8}>
                      <Empty icon={anyFilter ? Inbox : Users} title={anyFilter ? 'No accounts match' : 'No accounts yet'}>
                        {anyFilter ? 'Try widening the search or clearing the filter.' : 'Use Add user to create the first account.'}
                      </Empty>
                    </td>
                  </tr>
                ) : filtered.map((u) => (
                  <tr key={u.id} className={u.active === false ? 'row-muted' : undefined}>
                    <td>
                      <div className="font-semibold text-ink">{u.name}</div>
                      {u.designation && <div className="mini">{u.designation}</div>}
                    </td>
                    <td>{u.email}</td>
                    <td>{u.loginId || <span className="mini">—</span>}</td>
                    <td><AccessChips roles={u.roles} /></td>
                    <td>
                      {u.roles.includes('admin') ? (
                        <span className="mini">Yes (admin)</span>
                      ) : u.can_upload_reports ? (
                        <span className={`${CHIP} bg-brand-green/10 text-brand-green`}>Can upload</span>
                      ) : (
                        <span className="mini">—</span>
                      )}
                    </td>
                    <td>
                      {u.department || (u.departments?.length ? '' : '—')}
                      {(u.departments || []).map((d) => (
                        <span key={d} className="inline-block ml-1 px-1.5 py-0.5 rounded-sm bg-beige text-[11px]">+{d}</span>
                      ))}
                    </td>
                    <td>
                      {u.active === false
                        ? <span className={`${CHIP} bg-brand-red/10 text-brand-red`}>Disabled</span>
                        : <span className={`${CHIP} bg-brand-green/10 text-brand-green`}>Active</span>}
                    </td>
                    <td className="text-right">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setModal(u)}>Edit</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && (
        <UserModal user={modal === 'new' ? null : modal} onClose={() => setModal(null)} onSaved={load} />
      )}
    </div>
  );
}

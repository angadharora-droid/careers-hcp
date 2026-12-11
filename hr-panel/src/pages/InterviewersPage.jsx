import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ErrorBox, Empty, TableSkeleton } from '../components/LoadState';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import { UserPlus, Users } from '../components/Icons';
import { credentialProblem, CREDENTIAL_HINT, loginIdProblem, LOGIN_ID_HINT } from '../lib/credential';

const EMPTY_FORM = { name: '', email: '', loginId: '', department: '', departments: '', designation: '', password: '', role: 'interviewer' };

// "Also in departments" is typed comma-separated; the server trims and de-duplicates.
const splitDepartments = (s) => String(s || '').split(',').map((d) => d.trim()).filter(Boolean);

const ROLE_LABEL = {
  interviewer: 'Interviewer',
  hr_admin: 'HR admin',
  both: 'HR admin + interviewer',
};

const CHIP_STYLE = {
  hr_admin: ['HR Admin', 'bg-berry-soft text-berry'],
  interviewer: ['Interviewer', 'bg-brand-blue/10 text-brand-blue'],
  admin: ['Site Admin', 'bg-footer text-cream'],
};

// A person may hold several roles on one login — one chip per role.
function RoleChips({ roles, role, active }) {
  const list = roles?.length ? roles : [role].filter(Boolean);
  return (
    <span className="inline-flex gap-1 flex-wrap">
      {list.map((r) => {
        const [label, cls] = CHIP_STYLE[r] || [r, 'bg-muted/12 text-muted'];
        return (
          <span key={r} className={`inline-block px-2 py-0.5 rounded-sm text-[11px] font-semibold uppercase tracking-[1px] ${cls}`}>
            {label}
          </span>
        );
      })}
      {active === false && (
        <span className="inline-block px-2 py-0.5 rounded-sm text-[11px] font-semibold uppercase tracking-[1px] bg-brand-red/10 text-brand-red">
          Disabled
        </span>
      )}
    </span>
  );
}

// Edit an existing account. Password is left blank unless it is being reset, so a
// save never silently re-hashes a login the HR user did not mean to touch.
function EditAccountModal({ user, onClose, onSaved }) {
  const toast = useToast();
  const roleOf = (u) => {
    const r = u.roles?.length ? u.roles : [u.role].filter(Boolean);
    if (r.includes('hr_admin') && r.includes('interviewer')) return 'both';
    return r.includes('hr_admin') ? 'hr_admin' : 'interviewer';
  };
  const [form, setForm] = useState({
    name: user.name || '', email: user.email || '', loginId: user.loginId || '',
    department: user.department || '', departments: (user.departments || []).join(', '),
    designation: user.designation || '',
    role: roleOf(user), password: '',
  });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const pwProblem = form.password ? credentialProblem(form.password) : '';
  const idProblem = loginIdProblem(form.loginId);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setErr(null);
    if (!form.name.trim() || !form.email.trim()) { setErr('Name and email are required'); return; }
    if (idProblem) { setErr(idProblem); return; }
    if (pwProblem) { setErr(pwProblem); return; }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(), email: form.email.trim(),
        loginId: form.loginId.trim(), // blank clears it
        department: form.department.trim(), departments: splitDepartments(form.departments),
        designation: form.designation.trim(),
        roles: form.role === 'both' ? ['interviewer', 'hr_admin'] : [form.role],
      };
      if (form.password) body.password = form.password;
      await api.patch(`/users/${user.id}`, body);
      toast(`Account updated: ${form.name.trim()}`);
      onSaved();
      onClose();
    } catch (ex) {
      setErr(ex.message); // duplicate email or login ID / last-HR-admin / self-lockout guards
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-2xl" labelledBy="edit-account-h">
      <h2 id="edit-account-h" className="card-h">Edit Account</h2>
      <form onSubmit={save}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2.5">
          <div>
            <label className="lbl" htmlFor="ea-name">Full Name <span className="text-brand-red">*</span></label>
            <input id="ea-name" className="inp" value={form.name} onChange={set('name')} />
          </div>
          <div>
            <label className="lbl" htmlFor="ea-email">Email <span className="text-brand-red">*</span></label>
            <input id="ea-email" className="inp" type="email" inputMode="email" value={form.email} onChange={set('email')} />
          </div>
          <div>
            <label className="lbl" htmlFor="ea-loginid">Login ID</label>
            <input id="ea-loginid" className="inp" autoComplete="off" autoCapitalize="none" spellCheck={false} value={form.loginId} onChange={set('loginId')} placeholder="e.g. rakesh.k" />
            <p className={`mini mt-1 ${idProblem ? 'text-brand-red' : ''}`}>{idProblem || `${LOGIN_ID_HINT}.`}</p>
          </div>
          <div>
            <label className="lbl" htmlFor="ea-role">Role</label>
            <select id="ea-role" className="inp" value={form.role} onChange={set('role')}>
              <option value="interviewer">Interviewer</option>
              <option value="hr_admin">HR Admin</option>
              <option value="both">HR Admin + Interviewer</option>
            </select>
          </div>
          <div>
            <label className="lbl" htmlFor="ea-dept">Department</label>
            <input id="ea-dept" className="inp" value={form.department} onChange={set('department')} />
          </div>
          <div>
            <label className="lbl" htmlFor="ea-depts">Also in Departments</label>
            <input id="ea-depts" className="inp" value={form.departments} onChange={set('departments')} placeholder="comma-separated, e.g. Corporate, Front Office" />
          </div>
          <div>
            <label className="lbl" htmlFor="ea-desig">Designation</label>
            <input id="ea-desig" className="inp" value={form.designation} onChange={set('designation')} />
          </div>
          <div>
            <label className="lbl" htmlFor="ea-pw">New PIN or Password</label>
            <input id="ea-pw" className="inp" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} placeholder="leave blank to keep current" />
            <p className={`mini mt-1 ${pwProblem ? 'text-brand-red' : ''}`}>{pwProblem || `${CREDENTIAL_HINT}.`}</p>
          </div>
        </div>
        <ErrorBox error={err} />
        <div className="flex gap-2 mt-3">
          <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

export default function InterviewersPage() {
  const toast = useToast();
  const { user: me } = useAuth();
  const [editing, setEditing] = useState(null);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [formErr, setFormErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const d = await api.get('/users');
      setUsers(d.users || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const pwProblem = form.password ? credentialProblem(form.password) : '';
  const idProblem = loginIdProblem(form.loginId);

  async function create(e) {
    e.preventDefault();
    setFormErr(null);
    if (!form.name.trim() || !form.email.trim() || !form.password) {
      setFormErr('Name, email and PIN or password are required');
      return;
    }
    if (idProblem) { setFormErr(idProblem); return; }
    if (pwProblem) { setFormErr(pwProblem); return; }
    setBusy(true);
    try {
      await api.post('/users', {
        name: form.name.trim(),
        email: form.email.trim(),
        loginId: form.loginId.trim(),
        department: form.department.trim(),
        departments: splitDepartments(form.departments),
        designation: form.designation.trim(),
        password: form.password,
        roles: form.role === 'both' ? ['interviewer', 'hr_admin'] : [form.role],
      });
      toast(`${ROLE_LABEL[form.role]} account created: ${form.name.trim()}`);
      setForm(EMPTY_FORM);
      load();
    } catch (ex) {
      setFormErr(ex.message); // e.g. 409 "Email already registered" / "That login ID is already taken."
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Interviewers"
        sub="Panel accounts · appointed panellists score independently"
      />

      <div className="card">
        <h2 className="card-h">Registered Accounts <span className="r">{users.length} account{users.length === 1 ? '' : 's'}</span></h2>
        <div className="infobar">
          Panel appointment in the applicant drawer picks from the <b>interviewer</b> accounts below — panellists sign in to the Interview Panel with these logins and score independently.
          Use <b>Edit</b> to correct a name, email, login ID, department or role, or to reset a PIN or password.
          <b>Also in Departments</b> lists extra departments a person interviews for, so they surface in those departments&rsquo; panel suggestions too.
        </div>
        <ErrorBox error={err} onRetry={load} />
        {loading ? (
          <TableSkeleton rows={5} />
        ) : users.length === 0 ? (
          <Empty icon={Users} title="No accounts yet">
            Add an interviewer account below — panel appointment needs at least one registered interviewer.
          </Empty>
        ) : (
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr><th>Name</th><th>Email</th><th>Login ID</th><th>Role</th><th>Department</th><th>Designation</th><th /></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="font-bold">{u.name}</td>
                    <td>{u.email}</td>
                    <td>{u.loginId || '—'}</td>
                    <td><RoleChips roles={u.roles} role={u.role} active={u.active} /></td>
                    <td>
                      {u.department || (u.departments?.length ? '' : '—')}
                      {(u.departments || []).map((d) => (
                        <span key={d} className="inline-block ml-1 px-1.5 py-0.5 rounded-sm bg-beige text-[11px]">
                          +{d}
                        </span>
                      ))}
                    </td>
                    <td>{u.designation || '—'}</td>
                    <td className="text-right">
                      {/* Site admin accounts are edited on the /admin site, unless you are one. */}
                      {(u.roles || []).includes('admin') && !(me?.roles || []).includes('admin') ? (
                        <span className="mini whitespace-nowrap">Managed in /admin</span>
                      ) : (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(u)}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-h">Add Account</h2>
        <form onSubmit={create}>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-2.5">
            <div>
              <label className="lbl">Full Name <span className="text-brand-red">*</span></label>
              <input className="inp" value={form.name} onChange={set('name')} />
            </div>
            <div>
              <label className="lbl">Email <span className="text-brand-red">*</span></label>
              <input className="inp" type="email" autoComplete="off" inputMode="email" value={form.email} onChange={set('email')} placeholder="name@cph.in" />
            </div>
            <div>
              <label className="lbl">Login ID</label>
              <input className="inp" autoComplete="off" autoCapitalize="none" spellCheck={false} value={form.loginId} onChange={set('loginId')} placeholder="e.g. rakesh.k" />
              <p className={`mini mt-1 ${idProblem ? 'text-brand-red' : ''}`}>{idProblem || `${LOGIN_ID_HINT}.`}</p>
            </div>
            <div>
              <label className="lbl">Role</label>
              <select className="inp" value={form.role} onChange={set('role')}>
                <option value="interviewer">Interviewer</option>
                <option value="hr_admin">HR Admin</option>
                <option value="both">HR Admin + Interviewer</option>
              </select>
            </div>
            <div>
              <label className="lbl">Department</label>
              <input className="inp" value={form.department} onChange={set('department')} />
            </div>
            <div>
              <label className="lbl">Also in Departments</label>
              <input className="inp" value={form.departments} onChange={set('departments')} placeholder="comma-separated, e.g. Corporate, Front Office" />
            </div>
            <div>
              <label className="lbl">Designation</label>
              <input className="inp" value={form.designation} onChange={set('designation')} />
            </div>
            <div>
              <label className="lbl">PIN or Password <span className="text-brand-red">*</span></label>
              <input className="inp" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} placeholder="6-digit PIN or password" />
              <p className={`mini mt-1 ${pwProblem ? 'text-brand-red' : ''}`}>{pwProblem || `${CREDENTIAL_HINT}.`}</p>
            </div>
          </div>
          <ErrorBox error={formErr} />
          <button type="submit" className="btn mt-3" disabled={busy}>
            <UserPlus size={14} />
            {busy ? 'Creating…' : form.role === 'hr_admin' ? 'Add HR admin' : 'Add interviewer'}
          </button>
        </form>
      </div>

      {editing && (
        <EditAccountModal user={editing} onClose={() => setEditing(null)} onSaved={load} />
      )}
    </div>
  );
}

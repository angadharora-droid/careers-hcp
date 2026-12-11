import { useRef, useState } from 'react';
import Modal from './Modal';
import ConfirmDialog from './ConfirmDialog';
import { ErrorBox } from './LoadState';
import { api } from '../lib/api';
import { useToast } from '../context/ToastContext';

const STATUSES = ['Vacant', 'Filled', 'Under Recruitment', 'Frozen', 'On Hold', 'Contract', 'Outsourced', 'Eliminated'];

// '_exec' profiles carry the assessment document's crisis-management and manpower /
// budget questions and are meant for B1 and above; '_assoc' for B2 and below.
const PROFILE_OPTIONS = [
  { value: '', label: '— generic —' },
  { value: 'fo_assoc', label: 'fo_assoc (Front Office — Associate)' },
  { value: 'fo_exec', label: 'fo_exec (Front Office — Executive)' },
  { value: 'hk_assoc', label: 'hk_assoc (Housekeeping — Associate)' },
  { value: 'hk_exec', label: 'hk_exec (Housekeeping — Executive)' },
  { value: 'fb_assoc', label: 'fb_assoc (F&B Service — Associate)' },
  { value: 'fb_exec', label: 'fb_exec (F&B Service — Executive)' },
  { value: 'kit_assoc', label: 'kit_assoc (Kitchen — Associate)' },
  { value: 'kit_exec', label: 'kit_exec (Kitchen — Executive)' },
  { value: 'eng_assoc', label: 'eng_assoc (Engineering — Associate)' },
  { value: 'eng_exec', label: 'eng_exec (Engineering — Executive)' },
  { value: 'sec_assoc', label: 'sec_assoc (Security — Associate)' },
  { value: 'sec_exec', label: 'sec_exec (Security — Executive)' },
  { value: 'val_assoc', label: 'val_assoc (Conveyance / Valet — Associate)' },
  { value: 'str_assoc', label: 'str_assoc (Stores — Associate)' },
  { value: 'kst_assoc', label: 'kst_assoc (Kitchen Stewarding — Associate)' },
  { value: 'adm_exec', label: 'adm_exec (Admin — Executive)' },
  { value: 'ops_exec', label: 'ops_exec (Operations — Executive)' },
  { value: 'lead_exec', label: 'lead_exec (Leadership — Executive)' },
];

function Section({ title, children }) {
  return (
    <section className="mt-5 first:mt-3">
      <h4 className="font-display text-[17px] font-semibold text-ink leading-tight border-b border-line pb-1.5">{title}</h4>
      {children}
    </section>
  );
}

function FieldError({ id, msg }) {
  if (!msg) return null;
  return <p id={id} className="field-err" role="alert">{msg}</p>;
}

/* `position` set → Edit that seat. Otherwise Add, and `template` (an existing seat)
   pre-fills the role's details so one more seat of the same role is a single Save.
   Only the role carries over: the new seat starts Vacant with no remarks of its own. */
export default function PositionModal({ position, template, grades, onClose, onSaved }) {
  const toast = useToast();
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmEliminate, setConfirmEliminate] = useState(false);
  const [fieldErrs, setFieldErrs] = useState({});
  const designationRef = useRef(null);
  const departmentRef = useRef(null);
  const [form, setForm] = useState(() => {
    const src = position || template;
    return {
      designation: src?.designation || '',
      job_family: src?.job_family || '',
      grade: src?.grade || (grades[0]?.code ?? 'C1'),
      department: src?.department || '',
      cost_centre: src?.cost_centre || '',
      reports_to: src?.reports_to || '',
      approver: src?.approver || 'General Manager',
      salary_min: src?.salary_min ?? '',
      salary_max: src?.salary_max ?? '',
      status: position?.status || 'Vacant',
      replacement_sla_days: src?.replacement_sla_days ?? 30,
      is_critical: !!src?.is_critical,
      is_revenue_generating: !!src?.is_revenue_generating,
      is_guest_facing: !!src?.is_guest_facing,
      competency_profile: src?.competency_profile || '',
      remarks: position?.remarks || '',
      job_description: src?.job_description || '',
    };
  });

  const set = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
  };

  /* A band whose max sits below its min would make every offer read "over band",
     so it is blocked at the source. Both ends optional; only the pair is checked. */
  const bandInverted =
    Number(form.salary_min) > 0 && Number(form.salary_max) > 0
    && Number(form.salary_max) < Number(form.salary_min);

  // Validate on blur, not on keystroke (guide).
  const validateField = (k, value) => {
    let msg = null;
    if (k === 'designation' && !value.trim()) msg = 'Designation is required';
    if (k === 'department' && !value.trim()) msg = 'Department is required';
    setFieldErrs((m) => ({ ...m, [k]: msg }));
    return !msg;
  };
  const blur = (k) => (e) => validateField(k, e.target.value);

  async function save() {
    setErr(null);
    const okDes = validateField('designation', form.designation);
    const okDep = validateField('department', form.department);
    if (!okDes || !okDep) {
      // Focus the first invalid field (guide).
      (!okDes ? designationRef : departmentRef).current?.focus();
      return;
    }
    if (bandInverted) {
      setErr('Salary Max must be at least Salary Min.');
      return;
    }
    const payload = {
      ...form,
      designation: form.designation.trim(),
      department: form.department.trim(),
      salary_min: Number(form.salary_min) || 0,
      salary_max: Number(form.salary_max) || 0,
      replacement_sla_days: Number(form.replacement_sla_days) || 0,
      competency_profile: form.competency_profile || null,
    };
    setBusy(true);
    try {
      if (position) {
        await api.patch(`/positions/${position.id}`, payload);
        toast('Position updated');
      } else {
        const data = await api.post('/positions', payload);
        toast(`Position created: ${data.position.pcn}`);
      }
      onSaved();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function eliminate() {
    setErr(null);
    setBusy(true);
    try {
      await api.post(`/positions/${position.id}/eliminate`);
      toast('Position eliminated');
      onSaved();
    } catch (e) {
      setConfirmEliminate(false);
      setErr(e.message); // e.g. "Cannot eliminate a filled position — separate the occupant first"
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-2xl" labelledBy="position-modal-title">
      <h3 id="position-modal-title" className="font-display text-[22px] font-semibold text-ink leading-tight mb-1.5">
        {position ? 'Edit Position' : template ? 'Add Seat' : 'Add Position'}
      </h3>
      {position ? (
        <p className="pcn">{position.pcn}</p>
      ) : template ? (
        <p className="hint">
          One more seat for <b>{template.designation}</b>, filled in from <span className="font-mono">{template.pcn}</span>.
          A new PCN is assigned on save. Keep Designation, Department and Grade as they are, so the Careers site counts this seat as one more opening for the same role.
        </p>
      ) : (
        <p className="hint">PCN auto-generated as CPA-DEPT-GRADE-SERIAL on save. The Careers site lists roles by designation, so seats sharing a department and grade still advertise separately.</p>
      )}

      <Section title="Identity">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2.5">
          <div>
            <label className="lbl" htmlFor="pos-designation">Designation <span className="text-brand-red">*</span></label>
            <input
              id="pos-designation"
              ref={designationRef}
              className={`inp ${fieldErrs.designation ? 'inp-err' : ''}`}
              value={form.designation}
              onChange={set('designation')}
              onBlur={blur('designation')}
              aria-invalid={!!fieldErrs.designation}
              aria-describedby={fieldErrs.designation ? 'pos-designation-err' : undefined}
            />
            <FieldError id="pos-designation-err" msg={fieldErrs.designation} />
          </div>
          <div>
            <label className="lbl" htmlFor="pos-family">Job Family</label>
            <input id="pos-family" className="inp" value={form.job_family} onChange={set('job_family')} />
          </div>
          <div>
            <label className="lbl" htmlFor="pos-grade">Corporate Grade</label>
            <select id="pos-grade" className="inp" value={form.grade} onChange={set('grade')}>
              {grades.map((g) => <option key={g.code} value={g.code}>{g.code} — {g.meaning}</option>)}
            </select>
          </div>
          <div>
            <label className="lbl" htmlFor="pos-department">Department <span className="text-brand-red">*</span></label>
            <input
              id="pos-department"
              ref={departmentRef}
              className={`inp ${fieldErrs.department ? 'inp-err' : ''}`}
              value={form.department}
              onChange={set('department')}
              onBlur={blur('department')}
              aria-invalid={!!fieldErrs.department}
              aria-describedby={fieldErrs.department ? 'pos-department-err' : undefined}
            />
            <FieldError id="pos-department-err" msg={fieldErrs.department} />
          </div>
        </div>
      </Section>

      <Section title="Reporting & salary band">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2.5">
          <div>
            <label className="lbl" htmlFor="pos-reports">Reports To</label>
            <input id="pos-reports" className="inp" value={form.reports_to} onChange={set('reports_to')} />
          </div>
          <div>
            <label className="lbl" htmlFor="pos-approver">Approval Authority</label>
            <input id="pos-approver" className="inp" value={form.approver} onChange={set('approver')} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-2.5">
          <div>
            <label className="lbl" htmlFor="pos-cc">Cost Centre</label>
            <input id="pos-cc" className="inp" value={form.cost_centre} onChange={set('cost_centre')} />
          </div>
          <div>
            <label className="lbl" htmlFor="pos-smin">Salary Min (₹/mo)</label>
            <input id="pos-smin" className="inp" type="number" inputMode="numeric" min="0" value={form.salary_min} onChange={set('salary_min')} />
          </div>
          <div>
            <label className="lbl" htmlFor="pos-smax">Salary Max (₹/mo)</label>
            <input
              id="pos-smax"
              className={`inp ${bandInverted ? 'inp-err' : ''}`}
              type="number"
              inputMode="numeric"
              min="0"
              value={form.salary_max}
              onChange={set('salary_max')}
              aria-invalid={bandInverted}
              aria-describedby={bandInverted ? 'pos-smax-err' : undefined}
            />
            <FieldError id="pos-smax-err" msg={bandInverted ? 'Maximum must be at least the minimum' : null} />
          </div>
        </div>
        <p className="hint">
          Offers are judged against this band — a hired salary shows as under, within or over it.
        </p>
      </Section>

      <Section title="Flags & SLA">
        <div className="flex gap-4 flex-wrap mt-3">
          <label className="flex items-center gap-1.5 text-[12.5px] font-medium">
            <input type="checkbox" checked={form.is_critical} onChange={set('is_critical')} /> Critical Position
          </label>
          <label className="flex items-center gap-1.5 text-[12.5px] font-medium">
            <input type="checkbox" checked={form.is_revenue_generating} onChange={set('is_revenue_generating')} /> Revenue Generating
          </label>
          <label className="flex items-center gap-1.5 text-[12.5px] font-medium">
            <input type="checkbox" checked={form.is_guest_facing} onChange={set('is_guest_facing')} /> Guest Facing
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-2.5">
          <div>
            <label className="lbl" htmlFor="pos-sla">Replacement SLA (days)</label>
            <input id="pos-sla" className="inp" type="number" inputMode="numeric" min="0" value={form.replacement_sla_days} onChange={set('replacement_sla_days')} />
          </div>
          <div>
            <label className="lbl" htmlFor="pos-status">Vacancy Status</label>
            <select id="pos-status" className="inp" value={form.status} onChange={set('status')}>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="lbl" htmlFor="pos-remarks">Remarks</label>
            <input id="pos-remarks" className="inp" value={form.remarks} onChange={set('remarks')} />
          </div>
        </div>
      </Section>

      <Section title="Public listing">
        <label className="lbl" htmlFor="pos-jd">Job Description</label>
        <textarea
          id="pos-jd"
          className="inp min-h-[160px] resize-y"
          value={form.job_description}
          onChange={set('job_description')}
          aria-describedby="pos-jd-hint"
          placeholder={'About the role\n\nWhat you will do\n• …\n\nWhat we look for\n• …'}
        />
        <p id="pos-jd-hint" className="hint">Shown publicly on the Careers site.</p>
        <label className="lbl" htmlFor="pos-profile">Competency Profile</label>
        <select id="pos-profile" className="inp" value={form.competency_profile} onChange={set('competency_profile')}>
          {PROFILE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <p className="hint">Decides which competency anchors the interview panel scores against.</p>
      </Section>

      <ErrorBox error={err} />

      <div className="flex gap-2 flex-wrap mt-4 items-center">
        <button type="button" className="btn btn-green" onClick={save} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        {position && (
          <button type="button" className="btn btn-red btn-sm ml-auto" onClick={() => setConfirmEliminate(true)} disabled={busy}>
            Eliminate
          </button>
        )}
      </div>

      {confirmEliminate && (
        <ConfirmDialog
          title="Eliminate position?"
          body={
            <>
              Mark <b className="font-mono">{position.pcn}</b> as Eliminated? The seat stops accepting recruitment and leaves the sanctioned strength. A filled seat cannot be eliminated.
            </>
          }
          confirmLabel="Eliminate"
          tone="danger"
          busy={busy}
          onCancel={() => setConfirmEliminate(false)}
          onConfirm={eliminate}
        />
      )}
    </Modal>
  );
}

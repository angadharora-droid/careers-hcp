import Position from '../models/Position.js';
import Application from '../models/Application.js';
import { joiningStatus } from './helpers.js';

/* The HRMS employee export, read and compared against our own records.

   Two halves:
     parseEmployeeReport  .xlsx bytes → clean rows (only the columns we use)
     reconcileReport      rows → per-employee verdict against the Position
                          Register and the applications, plus the Filled seats
                          the export does not account for.

   READ ONLY against the register: nothing in here writes to a seat or an
   application. The comparison is what HR reviews before anything is merged. */

export class ReportError extends Error {}

/* ===== Parsing ===== */

// Header text → field, matched after lower-casing and dropping everything but
// letters and digits, so "Emp ID", "EMP_ID" and "empid" all land on emp_id.
const HEADERS = {
  empid: 'emp_id', employeeid: 'emp_id', empcode: 'emp_id', employeecode: 'emp_id',
  empname: 'name', employeename: 'name', name: 'name',
  doj: 'doj', dateofjoining: 'doj', joiningdate: 'doj',
  gender: 'gender',
  emailid: 'email', email: 'email',
  phoneno: 'phone', phone: 'phone', phonenumber: 'phone', mobile: 'phone', mobileno: 'phone',
  status: 'probation_status',
  confirmationdate: 'confirmation_date',
  managerid: 'manager_id',
  managername: 'manager_name',
  employmentstatus: 'employment_status',
  lwd: 'lwd', lastworkingday: 'lwd', lastworkingdate: 'lwd',
  grade: 'grade',
  designation: 'designation',
  department: 'department',
  subdepartment: 'sub_department',
  company: 'company',
  positioncontrolnumberpcn: 'pcn', positioncontrolnumber: 'pcn', pcn: 'pcn',
};
const REQUIRED = { emp_id: 'Emp ID', name: 'Emp Name', pcn: 'Position Control Number (PCN)' };
const DATE_FIELDS = new Set(['doj', 'confirmation_date', 'lwd']);
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const headerKey = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

// A cell's value as a primitive (or Date): rich text, hyperlinks and formulas
// unwrapped to what the cell shows.
function cellValue(v) {
  if (v == null) return '';
  if (v instanceof Date || typeof v !== 'object') return v;
  if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
  if ('result' in v) return cellValue(v.result);
  if ('text' in v) return cellValue(v.text);
  return '';
}

/* Dates arrive however the HRMS felt like writing them: '1995-10-11',
   '06 Jun 1978', '12 JAN 2026', a real date cell, or an Excel serial number.
   All become 'YYYY-MM-DD'. Anything unrecognised is kept as written rather than
   guessed at. Slash/dash day-first dates are read the Indian way (DD-MM-YYYY). */
function isoDate(v) {
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? '' : iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  }
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) return isoDate(new Date(Math.round((v - 25569) * 86400000)));
    return String(v);
  }
  const s = String(v).trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return iso(m[1], m[2], m[3]);
  m = /^(\d{1,2})[\s\-/]+([A-Za-z]{3,})[\s\-/,]+(\d{4})$/.exec(s);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return iso(m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], m[1]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) return iso(m[3], m[2], m[1]);
  return s;
}

function readHeader(row) {
  const cols = new Map();
  const fields = new Set();
  row.eachCell({ includeEmpty: false }, (cell, col) => {
    const field = HEADERS[headerKey(cellValue(cell.value))];
    if (field && !fields.has(field)) {
      cols.set(col, field);
      fields.add(field);
    }
  });
  return { cols, fields };
}

export async function parseEmployeeReport(buffer) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new ReportError('This file could not be read as an Excel workbook (.xlsx).');
  }

  // The header is the first row (within the first ten, to allow for a title
  // block) carrying both Emp ID and Emp Name, on the first sheet that has one.
  let ws = null;
  let headerRow = 0;
  let header = null;
  for (const sheet of wb.worksheets) {
    for (let r = 1; r <= Math.min(10, sheet.rowCount); r++) {
      const h = readHeader(sheet.getRow(r));
      if (h.fields.has('emp_id') && h.fields.has('name')) {
        ws = sheet;
        headerRow = r;
        header = h;
        break;
      }
    }
    if (ws) break;
  }
  if (!ws) {
    throw new ReportError('No header row with "Emp ID" and "Emp Name" was found — is this the HRMS employee export?');
  }
  const missing = Object.entries(REQUIRED).filter(([f]) => !header.fields.has(f)).map(([, label]) => label);
  if (missing.length) throw new ReportError(`The file is missing the column(s): ${missing.join(', ')}.`);

  const rows = [];
  const skipped = [];
  const seenIds = new Map();
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const sheetRow = ws.getRow(r);
    const rec = { row: r };
    for (const [col, field] of header.cols) {
      const v = cellValue(sheetRow.getCell(col).value);
      rec[field] = DATE_FIELDS.has(field) || v instanceof Date ? isoDate(v) : String(v).trim();
    }
    if (Object.entries(rec).every(([k, v]) => k === 'row' || !v)) continue; // blank line
    rec.pcn = String(rec.pcn || '').replace(/\s+/g, '').toUpperCase();
    rec.emp_id = String(rec.emp_id || '').trim();
    if (!rec.emp_id) {
      skipped.push({ row: r, reason: `No Emp ID${rec.name ? ` (${rec.name})` : ''}` });
      continue;
    }
    const idKey = rec.emp_id.toUpperCase();
    if (seenIds.has(idKey)) {
      skipped.push({ row: r, reason: `Emp ID ${rec.emp_id} repeats row ${seenIds.get(idKey)}` });
      continue;
    }
    seenIds.set(idKey, r);
    rows.push(rec);
  }

  const units = [...new Set(rows.map((x) => /^([A-Z]+)-/.exec(x.pcn)?.[1]).filter(Boolean))].sort();
  const companies = [...new Set(rows.map((x) => x.company).filter(Boolean))].sort();
  return { rows, skipped, units, companies, sheet: ws.name };
}

/* ===== Matching ===== */

const nameTokens = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ').filter((t) => t.length > 1);

function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

// One spelling slip is forgiven on longer name parts: Vasudev / Vashudev,
// Sukhadeorao / Sukhadevrao — the HRMS and the application form are typed by
// different people.
const sameToken = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && editDistance(a, b) <= 1);

/* Same person by name: every part of the shorter name appears in the longer
   one, or at least two parts match. "Ranjeet" = "Ranjeet Bagel",
   "deepak soni DK" = "Deepak Kumar Soni", but "Akash Wanjari" ≠ "Akash Banait". */
export function sameName(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const pool = [...long];
  let hits = 0;
  for (const t of short) {
    const i = pool.findIndex((p) => sameToken(t, p));
    if (i >= 0) {
      hits += 1;
      pool.splice(i, 1);
    }
  }
  return hits === short.length || hits >= 2;
}

const codeKey = (s) => String(s || '').trim().toUpperCase();
const phoneKey = (s) => {
  const d = String(s || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};
const emailKey = (s) => {
  const e = String(s || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
};
// HRMS grades carry a kitchen suffix the register does not: C1FP, C2P → C1, C2.
const gradeBase = (g) => /^([A-Z]\d)/i.exec(String(g || '').trim())?.[1].toUpperCase() || '';

function groupBy(list, keyOf) {
  const m = new Map();
  for (const x of list) {
    const k = keyOf(x);
    if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

function todayIso() {
  const t = new Date();
  return iso(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

const fmtIso = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return String(s || '');
  const mon = Object.keys(MONTHS)[Number(m[2]) - 1] || m[2];
  return `${m[3]} ${mon[0].toUpperCase()}${mon.slice(1)} ${m[1]}`;
};

const LEFT = /resign|left|terminat|abscond|separat|inactive|exit|retire/i;

// The Employment Status column decides. Only when it is blank does a past last
// working day count as having left.
function hasLeft(r) {
  if (String(r.employment_status || '').trim()) return LEFT.test(r.employment_status);
  return Boolean(r.lwd) && /^\d{4}-\d{2}-\d{2}$/.test(r.lwd) && r.lwd <= todayIso();
}

export const OUTCOMES = [
  'matched', 'register_differs', 'pcn_conflict', 'unknown_pcn', 'no_pcn', 'left_seat_held', 'left_clear',
];

export async function reconcileReport(report) {
  const rows = (report.rows || []).map((r) => (r.toObject ? r.toObject() : { ...r }));
  const units = report.units || [];

  // The register side is limited to the units the export covers, so a unit
  // that sent no report is never reported as "missing from HRMS".
  const positions = await Position.find(
    units.length ? { pcn: { $regex: `^(${units.join('|')})-` } } : {},
    'pcn designation grade department status occupant_name'
  ).lean();
  const posByPcn = new Map(positions.map((p) => [p.pcn.toUpperCase(), p]));
  const posById = new Map(positions.map((p) => [String(p._id), p]));

  const apps = await Application.find(
    {},
    'reference_id candidate_name mobile email stage pcn position_id date_of_joining approval.employee_code applied_on'
  ).lean();
  const selected = apps.filter((a) => a.stage === 'Selected');
  const byCode = groupBy(apps, (a) => codeKey(a.approval?.employee_code));
  const byPhone = groupBy(apps, (a) => phoneKey(a.mobile));
  const byEmail = groupBy(apps, (a) => emailKey(a.email));

  // Several applications for one person (re-applied, moved roles): the live
  // selection wins, then the one on this PCN, then the most recent.
  const pick = (list, r) => [...list].sort((a, b) =>
    (b.stage === 'Selected') - (a.stage === 'Selected')
    || (b.pcn === r.pcn) - (a.pcn === r.pcn)
    || new Date(b.applied_on || 0) - new Date(a.applied_on || 0))[0];

  function findApplication(r) {
    const tries = [
      ['Employee code', byCode.get(codeKey(r.emp_id))],
      ['Phone', byPhone.get(phoneKey(r.phone))],
      ['Email', byEmail.get(emailKey(r.email))],
    ];
    for (const [basis, list] of tries) if (list?.length) return { app: pick(list, r), basis };
    // Name is the weakest key: Selected applications only, and only when it
    // points at exactly one person.
    const named = selected.filter((a) => sameName(a.candidate_name, r.name));
    const onSeat = named.filter((a) => a.pcn && a.pcn === r.pcn);
    if (onSeat.length === 1) return { app: onSeat[0], basis: 'Name + PCN' };
    if (named.length === 1) return { app: named[0], basis: 'Name' };
    return null;
  }

  const activeByPcn = groupBy(rows.filter((r) => !hasLeft(r)), (r) => r.pcn);

  const results = rows.map((r) => {
    const left = hasLeft(r);
    const seat = r.pcn ? posByPcn.get(r.pcn) || null : null;
    const found = findApplication(r);
    const app = found?.app || null;
    const issues = [];
    const add = (level, text) => issues.push({ level, text });
    const seatIsTheirs = Boolean(seat && seat.status === 'Filled' && sameName(seat.occupant_name, r.name));
    let outcome;

    if (left) {
      // Gone in HRMS — does our register still have them in a seat?
      const held = seatIsTheirs ? [seat] : [];
      if (app?.stage === 'Selected' && app.position_id) {
        const s = posById.get(String(app.position_id));
        if (s && s.status === 'Filled' && !held.includes(s)) held.push(s);
      }
      if (held.length) {
        outcome = 'left_seat_held';
        add('error', `Left${r.lwd ? ` on ${fmtIso(r.lwd)}` : ''}, but the register still has them on ${held.map((s) => s.pcn).join(', ')}`);
        if (app?.stage === 'Selected') add('warn', `Application ${app.reference_id} is still Selected`);
      } else {
        outcome = 'left_clear';
      }
    } else if (!r.pcn) {
      outcome = 'no_pcn';
      add('warn', 'No PCN on this employee in HRMS');
    } else if (!seat) {
      outcome = 'unknown_pcn';
      add('error', `${r.pcn} is not in the Position Register`);
    } else {
      const sharing = (activeByPcn.get(r.pcn) || []).filter((o) => o !== r);
      if (sharing.length) add('error', `HRMS also has ${sharing.map((o) => `${o.name} (${o.emp_id})`).join(', ')} on this PCN`);
      if (seat.status !== 'Filled') add('error', `Seat is ${seat.status} in the register`);
      else if (!seat.occupant_name) add('error', 'Seat is Filled in the register but no occupant is named');
      else if (!seatIsTheirs) add('error', `Register has ${seat.occupant_name} on this seat`);
      if (app?.stage === 'Selected' && app.pcn && app.pcn !== r.pcn) add('error', `Selected onto ${app.pcn} in the recruitment system`);
      outcome = sharing.length ? 'pcn_conflict' : issues.length ? 'register_differs' : 'matched';
    }

    if (!left) {
      if (seat) {
        const g = gradeBase(r.grade);
        if (g && seat.grade && g !== String(seat.grade).toUpperCase()) add('warn', `Grade differs — HRMS ${r.grade}, seat ${seat.grade}`);
      }
      if (r.lwd) add('warn', `Last working day ${fmtIso(r.lwd)} recorded, but status is ${r.employment_status || 'blank'}`);
      if (!app) add('info', 'No application found in the recruitment system');
    }
    if (app) {
      if (!left && app.stage !== 'Selected') add('warn', `Application ${app.reference_id} is at ${app.stage}, not Selected`);
      const code = app.approval?.employee_code || '';
      if (!code) add('info', 'Employee code not yet recorded on the application');
      else if (codeKey(code) !== codeKey(r.emp_id)) add('warn', `Application carries employee code ${code}`);
      if (r.doj && app.date_of_joining && r.doj !== app.date_of_joining) {
        add('info', `Joining date differs — HRMS ${fmtIso(r.doj)}, application ${fmtIso(app.date_of_joining)}`);
      }
    }

    return {
      row: r.row,
      emp_id: r.emp_id,
      name: r.name,
      doj: r.doj || '',
      email: r.email || '',
      phone: r.phone || '',
      employment_status: r.employment_status || '',
      probation_status: r.probation_status || '',
      lwd: r.lwd || '',
      grade: r.grade || '',
      designation: r.designation || '',
      department: r.department || '',
      sub_department: r.sub_department || '',
      manager_name: r.manager_name || '',
      pcn: r.pcn || '',
      active: !left,
      outcome,
      issues,
      seat: seat && {
        id: seat._id,
        pcn: seat.pcn,
        status: seat.status,
        occupant_name: seat.occupant_name || '',
        designation: seat.designation,
        grade: seat.grade,
        department: seat.department,
      },
      application: app && {
        id: app._id,
        reference_id: app.reference_id,
        candidate_name: app.candidate_name,
        stage: app.stage,
        pcn: app.pcn || '',
        date_of_joining: app.date_of_joining || '',
        joining_status: joiningStatus(app.date_of_joining),
        employee_code: app.approval?.employee_code || '',
        match_basis: found.basis,
      },
    };
  });

  /* The other direction: Filled seats no active employee in the export sits on.
     A selection still awaiting its joining date is expected to be missing — it
     is listed, but as a note rather than a discrepancy. */
  const activePcns = new Set(rows.filter((r) => !hasLeft(r) && r.pcn).map((r) => r.pcn));
  const appBySeat = new Map(selected.filter((a) => a.position_id).map((a) => [String(a.position_id), a]));
  const registerOnly = positions
    .filter((p) => p.status === 'Filled' && !activePcns.has(p.pcn.toUpperCase()))
    .sort((a, b) => a.pcn.localeCompare(b.pcn))
    .map((p) => {
      const a = appBySeat.get(String(p._id)) || null;
      const js = a ? joiningStatus(a.date_of_joining) : null;
      const seen = (a && results.find((x) => x.application && String(x.application.id) === String(a._id)))
        || (p.occupant_name && results.find((x) => sameName(x.name, p.occupant_name)))
        || null;
      let note;
      let level = 'error';
      if (seen && !seen.active) note = `${seen.name} (${seen.emp_id}) left${seen.lwd ? ` on ${fmtIso(seen.lwd)}` : ''}`;
      else if (seen) note = `HRMS has ${seen.name} (${seen.emp_id}) on ${seen.pcn || 'no PCN'}`;
      else if (js === 'Awaiting joining') {
        note = `Awaiting joining on ${fmtIso(a.date_of_joining)} — not expected in HRMS yet`;
        level = 'info';
      } else note = 'Occupant not found in the HRMS export';
      return {
        id: p._id,
        pcn: p.pcn,
        designation: p.designation,
        department: p.department,
        grade: p.grade,
        occupant_name: p.occupant_name || '',
        application: a && {
          id: a._id,
          reference_id: a.reference_id,
          candidate_name: a.candidate_name,
          date_of_joining: a.date_of_joining || '',
          joining_status: js,
          employee_code: a.approval?.employee_code || '',
        },
        level,
        note,
      };
    });

  const count = (o) => results.filter((x) => x.outcome === o).length;
  const summary = {
    rows: results.length,
    active: results.filter((x) => x.active).length,
    left: results.filter((x) => !x.active).length,
    ...Object.fromEntries(OUTCOMES.map((o) => [o, count(o)])),
    linked: results.filter((x) => x.application).length,
    register_only: registerOnly.filter((x) => x.level === 'error').length,
    register_only_awaiting: registerOnly.filter((x) => x.level === 'info').length,
  };

  return { summary, rows: results, register_only: registerOnly };
}

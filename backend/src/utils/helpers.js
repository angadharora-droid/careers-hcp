import Counter from '../models/Counter.js';
import Grade from '../models/Grade.js';
import Competency from '../models/Competency.js';

/* ===== Shared 5-level behavioural scale (Exceptional 100% … Not Suitable 20%) ===== */
export const LEVELS = [
  { label: 'Exceptional', pct: 1.0 },
  { label: 'Strong', pct: 0.8 },
  { label: 'Acceptable', pct: 0.6 },
  { label: 'Below Expectations', pct: 0.4 },
  { label: 'Not Suitable', pct: 0.2 },
];

export const RECRUITABLE_STATUSES = ['Vacant', 'Under Recruitment'];
export const recruitable = (p) => RECRUITABLE_STATUSES.includes(p.status);

// Job code = PCN minus the trailing seat serial: CPA-FO-C1-001 → CPA-FO-C1
export const jobCodeOf = (pcn) => String(pcn).replace(/-\d{3,}$/, '');

export const wordCount = (t) => {
  const s = String(t || '').trim();
  return s ? s.split(/\s+/).length : 0;
};

/* Days unfilled — counts while a seat sits in EITHER recruitable status.
   A seat under recruitment is still an empty seat: recruitment activity starts
   the search, it does not stop the ageing clock. Only a fill (or a freeze/hold/
   elimination) stops it. */
export function daysVacant(p) {
  if (!RECRUITABLE_STATUSES.includes(p.status) || !p.vacant_since) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const since = new Date(p.vacant_since);
  since.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((today - since) / 86400000));
}

export function slaBreached(p) {
  const dv = daysVacant(p);
  return dv != null && p.replacement_sla_days != null && dv > p.replacement_sla_days;
}

/* A selected candidate is committed to the seat from the day they are selected,
   but only occupies it from the day they join. No joining date on file yet reads
   as 'Joining date not set' rather than silently claiming either.

   The 'YYYY-MM-DD' string is parsed by hand: new Date('YYYY-MM-DD') reads UTC
   midnight, which lands on the previous local day west of Greenwich and would
   report tomorrow's joiner as already Joined. */
export function joiningStatus(dateOfJoining) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateOfJoining || '').trim());
  if (!m) return 'Joining date not set';
  const doj = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(doj.getTime())) return 'Joining date not set';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return doj > today ? 'Awaiting joining' : 'Joined';
}

/* Where an actual offer sits against the seat's sanctioned salary band.
   Returns null when the band was never set (min and max both 0), so callers can
   tell "no band on file" apart from "inside the band". */
export function bandStanding(offered, min, max) {
  if (offered == null || !Number.isFinite(Number(offered))) return null;
  const lo = Number(min) || 0;
  const hi = Number(max) || 0;
  if (lo <= 0 && hi <= 0) return null;
  const n = Number(offered);
  if (hi > 0 && n > hi) return 'Over band';
  if (lo > 0 && n < lo) return 'Under band';
  return 'Within band';
}

/* How well a candidate fits the post they applied to, as a 1-3 star rating.

   Deliberately built only from signals with a defensible reading — no invented
   thresholds for "enough experience", which vary by role and are nowhere on file:

     Panel verdict (50)  what the interviewers actually scored, once anyone has
                         interviewed them. The strongest signal by far, so it
                         carries half the weight the moment it exists.
     Affordability (25)  whether what they expect sits inside the sanctioned band.
                         Over the band is a nil, not a deduction — it is a real
                         blocker, not a preference.
     Relevance (25)      how much of their experience is the RIGHT experience:
                         hotel years over total years. A ratio, so it needs no
                         absolute threshold to be meaningful.

   Only the signals actually on file are scored, and the total is normalised over
   those — so a candidate rated before their interview is judged on screening
   evidence rather than punished for not having been interviewed yet. With NO
   signal on file the rating is null: an unrated row is honest, one star is a
   verdict nobody reached.

   A red flag from any panellist caps the rating at one star whatever the
   arithmetic says — that is the whole point of raising one. */
export function fitRating({
  panelAverage = null, roundsScored = 0, anyRedFlags = false,
  expectedSalary = null, bandMin = 0, bandMax = 0,
  totalExperience = null, relevantExperience = null,
} = {}) {
  let score = 0;
  let weight = 0;
  const basis = [];

  if (roundsScored > 0 && typeof panelAverage === 'number') {
    score += (panelAverage / 100) * 50;
    weight += 50;
    basis.push(`Panel scored ${panelAverage}/100`);
  }

  const standing = bandStanding(expectedSalary, bandMin, bandMax);
  if (standing) {
    score += (standing === 'Over band' ? 0 : 1) * 25;
    weight += 25;
    basis.push(standing === 'Over band'
      ? 'Expects more than the band allows'
      : `Salary expectation ${standing.toLowerCase()}`);
  }

  const total = Number(totalExperience);
  const relevant = Number(relevantExperience);
  if (Number.isFinite(total) && total > 0 && Number.isFinite(relevant) && relevant >= 0) {
    const ratio = Math.min(relevant / total, 1);
    score += ratio * 25;
    weight += 25;
    basis.push(`${relevant} of ${total} yrs in hotels`);
  }

  // Nothing on file to judge on — say so rather than inventing a verdict.
  if (!weight) return null;

  const pct = Math.round((score / weight) * 100);
  /* Three stars is a recommendation, so it is priced above the halfway-decent:
     a candidate affordable but with half their career outside hotels lands at
     75 and should read "possible", not "strong". 80 also matches the panel
     scale, where 80% is the 'Strong' anchor. */
  let stars = pct >= 80 ? 3 : pct >= 55 ? 2 : 1;
  if (anyRedFlags && stars > 1) {
    stars = 1;
    basis.push('Red flag raised by a panellist');
  }

  return {
    stars,
    score: pct,
    label: stars === 3 ? 'Strong fit' : stars === 2 ? 'Possible fit' : 'Weak fit',
    basis,
    // How much of the picture this rating actually saw, so the UI can flag a
    // rating resting on a single signal rather than presenting all alike.
    confidence: weight >= 75 ? 'high' : weight >= 50 ? 'medium' : 'low',
  };
}

/* Days a seat took to fill, measured from the day it fell vacant to the day a
   candidate was selected into it. Called at claim time, while vacant_since is
   still readable — it is cleared in the same update. */
export function daysToFill(vacantSince, filledOn = new Date()) {
  if (!vacantSince) return null;
  const a = new Date(vacantSince);
  const b = new Date(filledOn);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  a.setHours(0, 0, 0, 0);
  b.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((b - a) / 86400000));
}

export function recommendation(total) {
  if (total >= 85) return 'Strongly Recommend';
  if (total >= 70) return 'Recommend';
  if (total >= 55) return 'Hold';
  return 'Do Not Recommend';
}

// How many interview ROUNDS this grade runs. Grade.panel_size carries the number
// (3 for A-grades and above, 2 for B/C) — the same figure the workbook implies by
// filling PANEL 1/2/3 on senior rows and only PANEL 1/2 on junior ones.
export async function roundsForGrade(gradeCode) {
  const g = await Grade.findOne({ code: gradeCode });
  return g ? g.panel_size : 2;
}

/* ===== Fixed panel lookup (Interview_Panel.xlsx) =====
   Most specific match wins: an exact department rule beats the unit's '*' rule.
   Returns null when nothing matches, which leaves the panel for HR to set by hand. */
export async function resolvePanelRule(unitCode, gradeCode, department) {
  const PanelRule = (await import('../models/PanelRule.js')).default;
  const candidates = await PanelRule.find({
    unit_code: unitCode, grade: gradeCode, department: { $in: [department, '*'] },
  });
  if (!candidates.length) return null;
  return candidates.find((c) => c.department === department) || candidates.find((c) => c.department === '*');
}

// Writes the fixed panel onto an application. Rounds already scored are left alone
// so a re-run can never rewrite history; HR's manual picks survive unless `replace`.
export async function applyPanelRule(app, { assignedBy = null, replace = false } = {}) {
  const PanelAssignment = (await import('../models/PanelAssignment.js')).default;
  const rule = await resolvePanelRule(app.unit_code, app.grade, app.department);
  if (!rule) return { applied: 0, rule: null };

  const existing = await PanelAssignment.find({ application_id: app._id });
  const scoredRounds = new Set(existing.filter((e) => e.status === 'Scored').map((e) => e.round));
  const heldRounds = new Set(existing.map((e) => e.round));

  let applied = 0;
  for (const slot of rule.rounds) {
    if (scoredRounds.has(slot.round)) continue;
    if (!replace && heldRounds.has(slot.round)) continue;
    await PanelAssignment.findOneAndUpdate(
      { application_id: app._id, round: slot.round },
      {
        interviewer_user_id: slot.interviewer_user_id,
        panel_role: `Panel ${slot.round}`,
        assigned_by: assignedBy,
        auto_assigned: true,
        assigned_at: new Date(),
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
    applied += 1;
  }
  return { applied, rule };
}

// The public Career Panel identifies a role by its NAME (designation), never by
// job_code — the PCN scheme is fixed as UNIT-DEPT-GRADE-SERIAL, so two different
// roles in the same department and grade legitimately share a job_code
// (Admin Executive and Purchase Executive both sit under CPA-ADM-B1).
// This slug is the role's stable public key/URL segment.
export const roleSlugOf = (designation) =>
  String(designation).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// PCN generation is server-side and atomic so concurrent HR users can't collide.
// Format: UNIT-DEPT-GRADE-SERIAL, e.g. CPA-FO-C1-001
export async function nextPCN(unitAbbr, deptAbbr, grade) {
  const key = `${unitAbbr}-${deptAbbr}-${grade}`;
  const c = await Counter.findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `${key}-${String(c.seq).padStart(3, '0')}`;
}

export const DEPT_ABBR = {
  'Front Office': 'FO', 'F&B Service': 'FB', 'Kitchen': 'KIT', 'Housekeeping': 'HK',
  'Engineering': 'ENG', 'Security': 'SEC', 'Admin': 'ADM', 'Stores': 'STR',
  'Kitchen Stewarding': 'KST', 'Leadership': 'LDR', 'Operations': 'OPS',
};
export const deptAbbrOf = (dept) =>
  DEPT_ABBR[dept] || String(dept).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'GEN';

// Resolve the scoring form for a role: core Attitude block (60%) + the role's
// skills/knowledge profile, falling back to the generic placeholder profile.
export async function resolveCompetencies(profile) {
  const core = await Competency.find({ profile: 'core' }).sort('order');
  let rest = [];
  if (profile) rest = await Competency.find({ profile }).sort('order');
  if (!rest.length) rest = await Competency.find({ profile: 'generic' }).sort('order');
  return [...core, ...rest];
}

// The final recommendation is the average across all rounds, so an early round
// carries the same weight as the last one.
export function scoreSummary(scores, rounds) {
  if (!scores.length) {
    return {
      count: 0, needed: rounds, average: null, spread: 0, diverged: false,
      any_red_flags: false, recommendation: null, rounds_completed: [], next_round: 1,
    };
  }
  const totals = scores.map((s) => s.total_score);
  const average = Math.round(totals.reduce((a, b) => a + b, 0) / totals.length);
  const spread = totals.length > 1 ? Math.max(...totals) - Math.min(...totals) : 0;
  const done = [...new Set(scores.map((s) => s.round || 1))].sort((a, b) => a - b);
  return {
    count: scores.length,
    needed: rounds,
    average,
    spread,
    diverged: spread > 15, // >15-point divergence between rounds → HR should look, not average blindly
    any_red_flags: scores.some((s) => (s.red_flags || []).length > 0),
    recommendation: recommendation(average),
    rounds_completed: done,
    next_round: done.length >= rounds ? null : (done.length ? Math.max(...done) + 1 : 1),
  };
}

// Extra departments on a user account: trimmed, de-duplicated (case-insensitively),
// and never repeating the home department — membership itself covers that one.
export function cleanDepartments(list, primary = '') {
  const seen = new Set(String(primary).trim() ? [String(primary).trim().toLowerCase()] : []);
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    const t = String(d).trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

// A login is a 6-digit PIN or a password, both kept in password_hash. A PIN may not
// be one digit repeated or a straight run up or down (111111, 123456, 654321);
// anything else is a password of at least 6 characters. Returns '' when it may be set.
export function credentialProblem(value) {
  const v = String(value ?? '');
  if (/^\d{6}$/.test(v)) {
    const steps = new Set([...v].slice(1).map((d, i) => Number(d) - Number(v[i])));
    const step = steps.size === 1 ? [...steps][0] : null;
    return step === 0 || step === 1 || step === -1
      ? 'That PIN is too easy to guess — avoid the same digit repeated or a run like 123456'
      : '';
  }
  return v.length < 6 ? 'Password must be at least 6 characters (or use a 6-digit PIN)' : '';
}

// A login ID is set by whoever manages accounts so a person can sign in without
// typing their email. Kept trimmed and lower-case: 3-30 small letters, digits, dot,
// underscore or hyphen, starting with a letter, so it never looks like an email
// (no '@') or a phone number. Blank means "no login ID".
export const LOGIN_ID_RULE = 'Login ID: 3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter (for example rakesh.k).';
export const LOGIN_ID_TAKEN = 'That login ID is already taken.';
export const cleanLoginId = (value) => String(value ?? '').trim().toLowerCase();

// '' when the value may be set (blank included), otherwise what is wrong with it.
export function loginIdProblem(value) {
  const v = cleanLoginId(value);
  return v && !/^[a-z][a-z0-9._-]{2,29}$/.test(v) ? LOGIN_ID_RULE : '';
}

// A duplicate-key error on the users collection: the login ID index, or the email one.
export function duplicateUserMessage(err) {
  const onLoginId = Boolean(err?.keyPattern?.loginId) || /loginId/.test(String(err?.message || ''));
  return onLoginId ? LOGIN_ID_TAKEN : 'Email already registered';
}

export function makeReferenceId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `CPH-${s}`;
}

/* End-to-end smoke test against a RUNNING backend (npm start first).
   Exercises the full recruitment flow + the server-side business rules. */
const API = process.env.API || 'http://localhost:5000/api';

let passed = 0, failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name} ${extra}`); }
}

async function req(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, {
    method, headers,
    body: form ? form : body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

const formOf = (obj, { files = [] } = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(obj)) f.append(k, String(v));
  for (const name of files) {
    f.append('documents', new Blob(['%PDF-1.4 smoke-test document'], { type: 'application/pdf' }), name);
  }
  return f;
};

const omit = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

console.log(`Smoke-testing ${API} …\n`);

// health + public listing
const health = await req('GET', '/health');
ok('health endpoint', health.status === 200 && health.json.ok);

const pub = await req('GET', '/public/positions');
ok('public roles grouped by designation (26 roles)', pub.status === 200 && pub.json.roles.length === 26, `got ${pub.json?.roles?.length}`);
const foRole = pub.json.roles.find((r) => r.designation === 'Guest Service Associate — Front Office');
ok('FO associate role open with 3 openings', foRole && foRole.openings === 3);
ok('public payload hides PCN/budget/occupant', foRole && !('pcn' in foRole) && !('budgeted_salary' in foRole) && !('occupant_name' in foRole));
ok('public payload hides salary band', foRole && !('salary_min' in foRole) && !('salary_max' in foRole));

// Every field on the apply form is mandatory, so negative tests start from a
// complete payload and omit exactly one thing.
const CURRENT_EMPLOYMENT_FIELDS = [
  'current_employer', 'current_designation', 'years_in_current_firm', 'current_salary', 'notice_period',
];
const applicantOf = (over = {}) => ({
  designation: foRole.designation, candidate_name: 'Priya Sharma', mobile: '9876543210',
  email: 'priya@example.com', age: 24, gender: 'Female', qualification: 'BHM',
  total_experience_years: 2, relevant_hotel_experience_years: 1,
  current_employer: 'Hotel Prior', notice_period: '30 days',
  current_designation: 'Front Desk Associate',
  years_in_current_firm: 1.5, current_salary: 14000, expected_salary: 16000,
  willing_to_relocate: 'Yes', needs_accommodation: 'No', worked_at_cph_before: 'No', source: 'Walk-in',
  why_join: 'Guest service career',
  intro_note: 'Hospitality graduate with front desk internship experience.',
  ...over,
});

// public application — word-cap rule
const longIntro = Array(51).fill('word').join(' ');
const capped = await req('POST', '/public/applications', {
  form: formOf(applicantOf({ intro_note: longIntro }), { files: ['cv.pdf'] }),
});
ok('50-word intro cap enforced server-side', capped.status === 400);

// public application — mandatory fields
for (const field of [
  'designation', 'candidate_name', 'mobile', 'email', 'age', 'gender', 'qualification',
  'total_experience_years', 'expected_salary', 'willing_to_relocate',
  'needs_accommodation', 'worked_at_cph_before', 'source', 'why_join', 'intro_note',
]) {
  const r = await req('POST', '/public/applications', {
    form: formOf(omit(applicantOf(), field), { files: ['cv.pdf'] }),
  });
  ok(`missing "${field}" rejected`, r.status === 400, `got ${r.status}`);
}
for (const field of CURRENT_EMPLOYMENT_FIELDS) {
  const r = await req('POST', '/public/applications', {
    form: formOf(omit(applicantOf(), field), { files: ['cv.pdf'] }),
  });
  ok(`missing "${field}" rejected for an experienced candidate`, r.status === 400, `got ${r.status}`);
}
// documents are optional — an application with none is still accepted
const noDocs = await req('POST', '/public/applications', {
  form: formOf(applicantOf({ candidate_name: 'NoDocs Test', email: 'nodocs@example.com' })),
});
ok('application without a CV rejected', noDocs.status === 400 && /CV/.test(noDocs.json?.error || ''), `got ${noDocs.status}`);
const badDoc = await req('POST', '/public/applications', {
  form: formOf(applicantOf(), { files: ['cv.docx'] }),
});
ok('non-PDF document rejected', badDoc.status === 400 && /pdf/i.test(badDoc.json?.error || ''), JSON.stringify(badDoc.json));

// ...but a fresher has no current employer to describe
const fresher = await req('POST', '/public/applications', {
  form: formOf({
    ...omit(applicantOf(), ...CURRENT_EMPLOYMENT_FIELDS),
    total_experience_years: 0, relevant_hotel_experience_years: 0,
    candidate_name: 'Fresher Test', email: 'fresher@example.com',
  }, { files: ['cv.pdf'] }),
});
ok('fresher (0 years) exempt from current-employment fields', fresher.status === 201, JSON.stringify(fresher.json));

// real application
const applied = await req('POST', '/public/applications', {
  form: formOf(applicantOf(), { files: ['cv.pdf'] }),
});
ok('application accepted with reference id', applied.status === 201 && /^CPH-/.test(applied.json.reference_id), JSON.stringify(applied.json));

// auto-flip Vacant -> Under Recruitment
const hrLogin = await req('POST', '/auth/login', { body: { email: 'hr@cph.in', password: 'hr@2026' } });
ok('HR login', hrLogin.status === 200 && hrLogin.json.user.roles.includes('hr_admin'));
const hr = hrLogin.json.token;

// Parag, Rajkumar and the shared recruiter run recruitment AND sit on panels:
// one login has to open both panels.
const dual = await req('POST', '/auth/login', { body: { email: 'cso.nagpur@cpgh.in', password: 'panel@2026' } });
ok('dual-role login carries both roles',
  dual.status === 200 && dual.json.user.roles.includes('hr_admin') && dual.json.user.roles.includes('interviewer'),
  JSON.stringify(dual.json?.user?.roles));
const dualTok = dual.json.token;
ok('dual-role user reaches HR-only routes', (await req('GET', '/applications', { token: dualTok })).status === 200);
ok('dual-role user reaches interviewer-only routes', (await req('GET', '/interviewer/assignments', { token: dualTok })).status === 200);
const paragIsHr = await req('GET', '/users?role=hr_admin', { token: hr });
ok('HR directory lists the three panel-side HR people',
  ['cso.nagpur@cpgh.in', 'hr.units@cpgh.in', 'recruiter@cpgh.in']
    .every((e) => paragIsHr.json.users.some((u) => u.email === e)),
  JSON.stringify(paragIsHr.json?.users?.map((u) => u.email)));
// …and an interviewer-only account must still be refused HR routes
const plain = await req('POST', '/auth/login', { body: { email: 'arjun.arora@cpgh.in', password: 'panel@2026' } });
ok('interviewer-only account refused HR routes',
  (await req('GET', '/applications', { token: plain.json.token })).status === 403);

const foSeats = await req('GET', `/positions?q=${foRole.job_code}`, { token: hr });
const flipped = foSeats.json.positions.filter((p) => p.job_code === foRole.job_code);
ok('Vacant → Under Recruitment auto-flip on first application', flipped.every((p) => p.status === 'Under Recruitment'), JSON.stringify(flipped.map((p) => p.status)));

// wrong-role access checks
const noAuth = await req('GET', '/positions');
ok('positions require auth', noAuth.status === 401);

// find the application
const apps = await req('GET', '/applications?q=Priya', { token: hr });
const app = apps.json.applications[0];
ok('HR sees application with panel_size 2', app && app.panel_size === 2);
ok('uploaded document stored on application', app && app.documents.length === 1 && app.documents[0].original_name === 'cv.pdf', JSON.stringify(app?.documents));

// documents live in MongoDB (not local disk) — they must download back intact
const docRes = await fetch(`${API}/files/${encodeURIComponent(app.documents[0].filename)}`, {
  headers: { Authorization: `Bearer ${hr}` },
});
const docText = docRes.ok ? await docRes.text() : '';
ok('uploaded CV downloads back from the database', docRes.status === 200 && docText.includes('%PDF-1.4 smoke-test document'), `got ${docRes.status}`);

// a file that no longer exists (pre-database uploads lost on redeploy) explains itself
const gone = await req('GET', '/files/1700000000000-000000-gone.pdf', { token: hr });
ok('missing document returns a clear 404', gone.status === 404 && /resend/i.test(gone.json?.error || ''), JSON.stringify(gone.json));

// HR can attach a document the candidate sent directly (e.g. a re-sent CV)
const attach = await req('POST', `/applications/${app.id}/documents`, {
  token: hr, form: formOf({}, { files: ['resent-cv.pdf'] }),
});
ok('HR attaches a re-sent document', attach.status === 200 && attach.json.application?.documents?.length === 2, JSON.stringify(attach.json));
const attachBad = await req('POST', `/applications/${app.id}/documents`, {
  token: hr, form: formOf({}, { files: ['cv.docx'] }),
});
ok('HR attach rejects non-PDF', attachBad.status === 400, `got ${attachBad.status}`);
ok('worked-at-CPH answer stored on application', app && app.worked_at_cph_before === 'No', `got ${app?.worked_at_cph_before}`);

// screening review resolves to explicit stages — no reason needed either way
const shortl = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Shortlisted' } });
ok('stage → Shortlisted', shortl.status === 200 && shortl.json.application.stage === 'Shortlisted');
const notShortl = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Not Shortlisted' } });
ok('stage → Not Shortlisted (no reason required)', notShortl.status === 200 && notShortl.json.application.stage === 'Not Shortlisted');
await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Applied' } });

// rejection requires reason
const rejNoReason = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Rejected' } });
ok('rejection without reason blocked', rejNoReason.status === 400);

// rejection reason must be one of the standard reasons
const rejBad = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Rejected', rejection_reason: 'Did not like the CV font' } });
ok('non-standard rejection reason blocked', rejBad.status === 400);
const rejStd = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Rejected', rejection_reason: 'Weak communication skills' } });
ok('standard rejection reason accepted', rejStd.status === 200 && rejStd.json.application.rejection_reason === 'Weak communication skills');
await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Applied' } });
const rejOther = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Rejected', rejection_reason: 'Other: Candidate withdrew from the process' } });
ok('"Other: <text>" rejection reason accepted', rejOther.status === 200 && rejOther.json.application.rejection_reason === 'Other: Candidate withdrew from the process');
const rejOtherEmpty = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Rejected', rejection_reason: 'Other:   ' } });
ok('"Other:" with no text blocked', rejOtherEmpty.status === 400);

// Talent Bank: a not-selected candidate can be parked for a future vacancy
const bank = await req('POST', `/applications/${app.id}/talent-bank`, { token: hr, body: { note: 'Good attitude — revisit next drive' } });
ok('rejected candidate parked in Talent Bank', bank.status === 200 && bank.json.application.in_talent_bank === true, bank.json?.error || '');
const bankDup = await req('POST', `/applications/${app.id}/talent-bank`, { token: hr, body: {} });
ok('double-banking blocked', bankDup.status === 400);
const bankList = await req('GET', '/applications?talent_bank=true', { token: hr });
ok('talent bank list carries the candidate', bankList.status === 200 && bankList.json.applications.some((a) => a.id === app.id));

const backIn = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Applied' } }); // restore for the rest of the flow
ok('re-entering the pipeline lifts the Talent Bank flag', backIn.status === 200 && backIn.json.application.in_talent_bank === false);
const bankEarly = await req('POST', `/applications/${app.id}/talent-bank`, { token: hr, body: {} });
ok('banking blocked while the candidate is live', bankEarly.status === 400);

// selection gate: no scores yet
const selEarly = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Selected' } });
ok('selection blocked with 0/2 scores', selEarly.status === 400);

// the fixed panel from Interview_Panel.xlsx covers this role before HR touches it
const rulePreview = await req('GET', `/applications/${app.id}/panel-rule`, { token: hr });
ok('fixed panel rule found for CPA / C1 / Front Office',
  rulePreview.status === 200 && rulePreview.json.rule?.rounds?.length === 2,
  JSON.stringify(rulePreview.json?.rule));
ok('round 2 of a C1 interview is the shared HR recruiter',
  rulePreview.json.rule?.rounds?.[1]?.interviewer?.email === 'recruiter@cpgh.in',
  rulePreview.json.rule?.rounds?.[1]?.interviewer?.email);

// appoint panel — rounds, not simultaneous slots. The fixed panel only ranks the
// picker's suggestions; ANY registered interviewer may be appointed via search.
const users = await req('GET', '/users?role=interviewer', { token: hr });
const slotOf = (n) => rulePreview.json.rule.rounds.find((r) => r.round === n).interviewer;
const i1 = { id: slotOf(1)._id, email: slotOf(1).email };
const i2 = { id: slotOf(2)._id, email: slotOf(2).email };

// someone who holds the interviewer role but is not named on THIS job's panel
const eligibleIds = rulePreview.json.rule.rounds
  .flatMap((r) => [r.interviewer, ...(r.alternates || [])])
  .map((u) => String(u._id));
const notOnPanel = users.json.users.find((u) => !eligibleIds.includes(String(u.id)));
const offPanel = await req('POST', `/applications/${app.id}/assign-panel`, {
  token: hr,
  body: { assignments: [{ interviewer_user_id: notOnPanel.id, round: 1 }] },
});
ok('interviewer outside the fixed panel can be appointed (searchable directory)',
  offPanel.status === 200, JSON.stringify(offPanel.json));

// …but only registered interviewer accounts qualify
const hrOnly = paragIsHr.json.users.find((u) => !(u.roles || []).includes('interviewer'));
if (hrOnly) {
  const badAcct = await req('POST', `/applications/${app.id}/assign-panel`, {
    token: hr,
    body: { assignments: [{ interviewer_user_id: hrOnly.id, round: 1 }] },
  });
  ok('non-interviewer account still rejected from panels', badAcct.status === 400, `got ${badAcct.status}`);
}

// extra departments: a person added to another department is stored and served back,
// duplicates of the home department are dropped
const extra = (notOnPanel.department || '').toLowerCase() === 'front office' ? 'Kitchen' : 'Front Office';
const extraDept = await req('PATCH', `/users/${notOnPanel.id}`, {
  token: hr,
  body: { departments: [extra, notOnPanel.department, extra] },
});
ok('extra departments saved (deduped, home dept dropped)',
  extraDept.status === 200 && JSON.stringify(extraDept.json.user.departments) === JSON.stringify([extra]),
  JSON.stringify(extraDept.json?.user?.departments));
await req('PATCH', `/users/${notOnPanel.id}`, { token: hr, body: { departments: [] } }); // restore

const assign = await req('POST', `/applications/${app.id}/assign-panel`, {
  token: hr,
  body: { assignments: [
    { interviewer_user_id: i1.id, round: 1 },
    { interviewer_user_id: i2.id, round: 2 },
  ] },
});
ok('panel assigned (2 rounds)', assign.status === 200 && assign.json.application.panel_assignments.length === 2, assign.json?.error);
ok('assignments carry round numbers',
  assign.json.application.panel_assignments.map((a) => a.round).join(',') === '1,2');

// two people cannot share a round
const clash = await req('POST', `/applications/${app.id}/assign-panel`, {
  token: hr,
  body: { assignments: [{ interviewer_user_id: i1.id, round: 1 }, { interviewer_user_id: i2.id, round: 1 }] },
});
ok('two panellists in the same round rejected', clash.status === 400);

// schedule interview — HR's manual picks must survive the auto-assign
const sched = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Interview Scheduled', interview_date: '20 Jul 2026, 11:00 AM' } });
ok('stage → Interview Scheduled', sched.status === 200);
ok('auto-assign does not overwrite HR\'s manual panel',
  sched.json.application.panel_assignments.every((a) => a.auto_assigned === false));

// interviewer 1 scores
const int1 = await req('POST', '/auth/login', { body: { email: i1.email, password: 'panel@2026' } });
const t1 = int1.json.token;
const queue1 = await req('GET', '/interviewer/assignments', { token: t1 });
ok('interviewer sees only assigned candidate', queue1.json.assignments.length === 1 && queue1.json.assignments[0].candidate_name === 'Priya Sharma');

const detail = await req('GET', `/interviewer/applications/${app.id}`, { token: t1 });
// 4 core attitude + 3 skills (practical, incident/report, grooming) + 2 knowledge
ok('scoring form resolves FO associate competencies (9)', detail.json.competencies.length === 9, `got ${detail.json?.competencies?.length}`);
ok('competency weights sum to 100', detail.json.competencies.reduce((s, c) => s + c.weight, 0) === 100);
ok('round 1 is open for its interviewer', detail.json.panel.active_round === 1 && !detail.json.panel.locked_reason);

// round 2 is locked until round 1 is in
const int2early = await req('POST', '/auth/login', { body: { email: i2.email, password: 'panel@2026' } });
const early = await req('POST', `/interviewer/applications/${app.id}/score`, {
  token: int2early.json.token,
  body: { competency_selections: detail.json.competencies.map((c) => ({ key: c.key, level_index: 1 })) },
});
ok('panel 2 blocked while panel 1 is unscored', early.status === 400 && /opens once panel 1/.test(early.json?.error || ''), early.json?.error);

const allStrong = detail.json.competencies.map((c) => ({ key: c.key, level_index: 1 })); // Strong = 80%
const score1 = await req('POST', `/interviewer/applications/${app.id}/score`, {
  token: t1,
  body: { competency_selections: allStrong, evidence_notes: 'Handled mock check-in well.', strengths: 'Warm', concerns: '', red_flags: [] },
});
ok('score 1 submitted, server total = 80', score1.status === 201 && score1.json.score.total_score === 80, `got ${score1.json?.score?.total_score}`);

// an interviewer who holds no round on this candidate is locked out
const outsider = users.json.users.find((u) => u.id !== i1.id && u.id !== i2.id);
const int3 = await req('POST', '/auth/login', { body: { email: outsider.email, password: 'panel@2026' } });
ok('seeded panellist can log in', int3.status === 200 && !!int3.json.token, outsider.email);
const locked = await req('GET', `/interviewer/applications/${app.id}`, { token: int3.json.token });
ok('unassigned interviewer gets 403', locked.status === 403);

// selection still blocked at 1/2
const selHalf = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Selected' } });
ok('selection blocked with 1/2 scores', selHalf.status === 400);

// interviewer 2 scores with a red flag
const int2 = await req('POST', '/auth/login', { body: { email: i2.email, password: 'panel@2026' } });
const t2 = int2.json.token;
const detail2 = await req('GET', `/interviewer/applications/${app.id}`, { token: t2 });
const mixed = detail2.json.competencies.map((c) => ({ key: c.key, level_index: 2 })); // Acceptable = 60%
const score2 = await req('POST', `/interviewer/applications/${app.id}/score`, {
  token: t2,
  body: { competency_selections: mixed, evidence_notes: 'Hesitant on upsell.', strengths: '', concerns: 'Confidence', red_flags: ['Poor Communication'] },
});
ok('score 2 submitted, server total = 60', score2.status === 201 && score2.json.score.total_score === 60);

// panel comparison
const cmp = await req('GET', `/applications/${app.id}/scores`, { token: hr });
ok('panel comparison: avg 70, spread 20, diverged', cmp.json.summary.average === 70 && cmp.json.summary.spread === 20 && cmp.json.summary.diverged === true);
ok('red flag surfaces in summary', cmp.json.summary.any_red_flags === true);

// red-flag queue
const flaggedQ = await req('GET', '/applications?red_flag=true', { token: hr });
ok('red-flag HR queue contains candidate', flaggedQ.json.applications.some((a) => a.id === app.id));

// select — gate now open (2/2 scored)
const sel = await req('PATCH', `/applications/${app.id}/stage`, { token: hr, body: { stage: 'Selected' } });
ok('selection succeeds with full panel', sel.status === 200 && !!sel.json.filled_pcn, JSON.stringify(sel.json));

// seat flipped to Filled with occupant, transactionally
const seat = await req('GET', `/positions?status=Filled`, { token: hr });
const filledSeat = seat.json.positions.find((p) => p.pcn === sel.json.filled_pcn);
ok('seat Filled with occupant recorded', filledSeat && filledSeat.occupant_name === 'Priya Sharma');

// offer letter — gated until date of joining + salary are set
const offerEarly = await req('GET', `/applications/${app.id}/offer-letter`, { token: hr });
ok('offer letter blocked before terms set', offerEarly.status === 400);
const offerSet = await req('PATCH', `/applications/${app.id}/offer`, { token: hr, body: { date_of_joining: '2026-08-01', offered_salary: 16000 } });
ok('offer terms saved', offerSet.status === 200 && offerSet.json.application.offered_salary === 16000 && offerSet.json.application.date_of_joining === '2026-08-01');
const offerDoc = await req('GET', `/applications/${app.id}/offer-letter`, { token: hr });
ok('offer letter generates once terms set (HTML 200)', offerDoc.status === 200);

// joining calendar feed — every Selected candidate with their DOJ and status
const joinings = await req('GET', '/applications/joinings', { token: hr });
const joinRow = joinings.json?.joinings?.find((j) => String(j.id) === String(app.id));
ok('joining calendar feed lists the selected candidate',
  joinings.status === 200 && joinRow?.date_of_joining === '2026-08-01'
    && ['Awaiting joining', 'Joined'].includes(joinRow?.joining_status),
  JSON.stringify(joinRow));

// aging vacancies now cover every unfilled seat — Under Recruitment included
const dashAging = await req('GET', '/dashboard/summary', { token: hr });
ok('aging vacancies include Under Recruitment seats',
  dashAging.status === 200 && (dashAging.json.aging_vacancies || []).some((v) => v.status === 'Under Recruitment'),
  `statuses: ${[...new Set((dashAging.json?.aging_vacancies || []).map((v) => v.status))].join(',')}`);
const offerMail = await req('POST', `/applications/${app.id}/send-offer`, { token: hr, body: {} });
ok('send-offer without SMTP returns email_configured:false', offerMail.status === 400 && offerMail.json.email_configured === false);

// PCN generation: new position gets next serial atomically
const newPos = await req('POST', '/positions', { token: hr, body: { designation: 'Guest Service Associate — Front Office', department: 'Front Office', grade: 'C1', job_family: 'Front Office', salary_min: 13000, salary_max: 18000, budgeted_salary: 18000 } });
ok('new PCN server-generated with next serial', newPos.status === 201 && /^CPA-FO-C1-\d{3}$/.test(newPos.json.position.pcn), newPos.json?.position?.pcn);

// The PCN/job_code scheme is fixed (UNIT-DEPT-GRADE-SERIAL): a second designation
// in the same dept+grade SHARES the job_code, but the Careers site lists roles by
// NAME, so the two must never merge into one card.
const purchase = await req('POST', '/positions', { token: hr, body: { designation: 'Purchase Executive', department: 'Admin', grade: 'B1', salary_min: 15000, salary_max: 21500, budgeted_salary: 21500 } });
ok('new designation in same dept+grade keeps the fixed PCN scheme (shared job_code)',
  purchase.status === 201 && /^CPA-ADM-B1-\d{3}$/.test(purchase.json.position.pcn) && purchase.json.position.job_code === 'CPA-ADM-B1',
  purchase.json?.position?.pcn);
const purchase2 = await req('POST', '/positions', { token: hr, body: { designation: 'Purchase Executive', department: 'Admin', grade: 'B1' } });
ok('second Purchase Executive seat shares the code too',
  purchase2.status === 201 && purchase2.json.position.job_code === 'CPA-ADM-B1',
  purchase2.json?.position?.job_code);

const pubAfter = await req('GET', '/public/positions');
const adminCard = pubAfter.json.roles.find((r) => r.designation === 'Admin Executive');
const purchaseCard = pubAfter.json.roles.find((r) => r.designation === 'Purchase Executive');
ok('careers lists Purchase Executive as its own card (2 openings)', purchaseCard?.openings === 2, JSON.stringify(purchaseCard));
ok('Admin Executive card not inflated by the shared job_code (2 openings)', adminCard?.openings === 2, JSON.stringify(adminCard));
const bySlug = await req('GET', `/public/positions/${purchaseCard?.slug}`);
ok('role detail resolves by name slug', bySlug.status === 200 && bySlug.json.role?.designation === 'Purchase Executive', purchaseCard?.slug);

// applying to Purchase Executive must not drag Admin Executive into recruitment
const purchaseApp = await req('POST', '/public/applications', {
  form: formOf(applicantOf({ designation: 'Purchase Executive', candidate_name: 'Purchase Applicant', email: 'purchase@example.com' }), { files: ['cv.pdf'] }),
});
ok('application to Purchase Executive accepted', purchaseApp.status === 201, JSON.stringify(purchaseApp.json));
const admB1 = await req('GET', '/positions?q=CPA-ADM-B1', { token: hr });
const purStatuses = admB1.json.positions.filter((p) => p.designation === 'Purchase Executive').map((p) => p.status);
const admStatuses = admB1.json.positions.filter((p) => p.designation === 'Admin Executive').map((p) => p.status);
ok('only Purchase Executive seats flip to Under Recruitment', purStatuses.length === 2 && purStatuses.every((s) => s === 'Under Recruitment'), JSON.stringify(purStatuses));
ok('Admin Executive seats stay Vacant despite the shared job_code', admStatuses.length === 2 && admStatuses.every((s) => s === 'Vacant'), JSON.stringify(admStatuses));

// dashboard
const dash = await req('GET', '/dashboard/summary', { token: hr });
ok('dashboard: SLA/aging computed', dash.status === 200 && dash.json.positions_total >= 67 && Array.isArray(dash.json.aging_vacancies));
ok('dashboard: red flag queue count = 1', dash.json.red_flag_queue_count === 1);

// Login ID: set by whoever manages accounts (HR on /users, the administrator on
// /admin/users); sign-in takes it in place of the email, in any case.
const LOGIN_ID_RULE = 'Login ID: 3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter (for example rakesh.k).';
const LOGIN_ID_TAKEN = 'That login ID is already taken.';
const adminLogin = await req('POST', '/auth/login', { body: { email: 'siteadmin@cph.in', password: 'admin@2026' } });
ok('site admin login', adminLogin.status === 200 && adminLogin.json.user.roles.includes('admin'));
const admin = adminLogin.json.token;

const rakesh = await req('POST', '/users', {
  token: hr,
  body: { name: 'Rakesh K', email: 'rakesh.k@example.com', loginId: '  Rakesh.K ', password: 'panel@2026', roles: ['interviewer'] },
});
ok('HR sets a login ID on a new account, stored trimmed + lower-case',
  rakesh.status === 201 && rakesh.json.user.loginId === 'rakesh.k', JSON.stringify(rakesh.json));
const rakeshId = rakesh.json?.user?.id;

const byId = await req('POST', '/auth/login', { body: { email: 'RAKESH.K', password: 'panel@2026' } });
ok('sign in with the login ID in any case',
  byId.status === 200 && byId.json.user.id === rakeshId && byId.json.user.roles.includes('interviewer'), JSON.stringify(byId.json));
ok('login-ID sign-in token works', (await req('GET', '/auth/me', { token: byId.json?.token })).status === 200);
const byEmail = await req('POST', '/auth/login', { body: { email: 'Rakesh.K@example.com', password: 'panel@2026' } });
ok('email sign-in still works on an account with a login ID', byEmail.status === 200 && byEmail.json.user.id === rakeshId);

const noSuchId = await req('POST', '/auth/login', { body: { email: 'nobody.here', password: 'panel@2026' } });
const noSuchEmail = await req('POST', '/auth/login', { body: { email: 'nobody@example.com', password: 'panel@2026' } });
ok('wrong login ID gets the same failure as a wrong email',
  noSuchId.status === 401 && noSuchEmail.status === 401 && noSuchId.json.error === noSuchEmail.json.error,
  JSON.stringify([noSuchId.json, noSuchEmail.json]));
const wrongPin = await req('POST', '/auth/login', { body: { email: 'rakesh.k', password: '482913' } });
ok('wrong PIN with a login ID gets the same failure', wrongPin.status === 401 && wrongPin.json.error === noSuchEmail.json.error);

ok('login ID shown in the HR account list',
  (await req('GET', '/users', { token: hr })).json.users.some((u) => u.id === rakeshId && u.loginId === 'rakesh.k'));
ok('login ID shown in the admin account list',
  (await req('GET', '/admin/users', { token: admin })).json.users.some((u) => u.id === rakeshId && u.loginId === 'rakesh.k'));

const dupHr = await req('POST', '/users', {
  token: hr,
  body: { name: 'Rakesh Two', email: 'rakesh.two@example.com', loginId: 'RAKESH.K', password: 'panel@2026', roles: ['interviewer'] },
});
ok('duplicate login ID refused on HR create', dupHr.status === 409 && dupHr.json.error === LOGIN_ID_TAKEN, JSON.stringify(dupHr.json));
const dupAdmin = await req('POST', '/admin/users', {
  token: admin,
  body: { name: 'Rakesh Three', email: 'rakesh.three@example.com', loginId: 'rakesh.k', password: 'panel@2026', roles: ['interviewer'] },
});
ok('duplicate login ID refused on admin create', dupAdmin.status === 409 && dupAdmin.json.error === LOGIN_ID_TAKEN, JSON.stringify(dupAdmin.json));

for (const bad of ['ab', '1rakesh', 'rakesh@k', 'rakesh k', '_rakesh', 'a'.repeat(31), '9876543210']) {
  const r = await req('POST', '/users', {
    token: hr,
    body: { name: 'Bad Id', email: 'bad.id@example.com', loginId: bad, password: 'panel@2026', roles: ['interviewer'] },
  });
  ok(`bad login ID "${bad}" refused on create`, r.status === 400 && r.json.error === LOGIN_ID_RULE, JSON.stringify(r.json));
}

// Two accounts with no login ID (and one created without the field at all) must
// not collide on the unique index.
const meena = await req('POST', '/admin/users', {
  token: admin,
  body: { name: 'Meena S', email: 'meena.s@example.com', loginId: '', password: 'panel@2026', roles: ['interviewer'] },
});
const sunil = await req('POST', '/admin/users', {
  token: admin,
  body: { name: 'Sunil P', email: 'sunil.p@example.com', password: 'panel@2026', roles: ['interviewer'] },
});
ok('accounts without a login ID are created side by side',
  meena.status === 201 && sunil.status === 201 && meena.json.user.loginId === '' && sunil.json.user.loginId === '',
  JSON.stringify([meena.json, sunil.json]));
const meenaId = meena.json?.user?.id;
const sunilId = sunil.json?.user?.id;

const badEdit = await req('PATCH', `/admin/users/${meenaId}`, { token: admin, body: { loginId: 'meena@s' } });
ok('bad login ID refused on edit', badEdit.status === 400 && badEdit.json.error === LOGIN_ID_RULE, JSON.stringify(badEdit.json));
const dupEdit = await req('PATCH', `/admin/users/${meenaId}`, { token: admin, body: { loginId: 'Rakesh.K' } });
ok('duplicate login ID refused on admin edit', dupEdit.status === 409 && dupEdit.json.error === LOGIN_ID_TAKEN, JSON.stringify(dupEdit.json));
const dupHrEdit = await req('PATCH', `/users/${sunilId}`, { token: hr, body: { loginId: 'rakesh.k' } });
ok('duplicate login ID refused on HR edit', dupHrEdit.status === 409 && dupHrEdit.json.error === LOGIN_ID_TAKEN, JSON.stringify(dupHrEdit.json));

const setMeena = await req('PATCH', `/admin/users/${meenaId}`, { token: admin, body: { loginId: 'Meena_S' } });
ok('admin sets a login ID on edit', setMeena.status === 200 && setMeena.json.user.loginId === 'meena_s', JSON.stringify(setMeena.json));
const keepMeena = await req('PATCH', `/admin/users/${meenaId}`, { token: admin, body: { loginId: 'meena_s', designation: 'Chef' } });
ok('saving an account with its own login ID is not a duplicate', keepMeena.status === 200 && keepMeena.json.user.loginId === 'meena_s');
const changeMeena = await req('PATCH', `/admin/users/${meenaId}`, { token: admin, body: { loginId: 'meena-s2' } });
ok('admin changes a login ID', changeMeena.status === 200 && changeMeena.json.user.loginId === 'meena-s2');
ok('old login ID no longer signs in',
  (await req('POST', '/auth/login', { body: { email: 'meena_s', password: 'panel@2026' } })).status === 401);
ok('new login ID signs in',
  (await req('POST', '/auth/login', { body: { email: 'meena-s2', password: 'panel@2026' } })).status === 200);
const reuse = await req('PATCH', `/users/${sunilId}`, { token: hr, body: { loginId: 'meena_s' } });
ok('a login ID freed by a change can be given to someone else', reuse.status === 200 && reuse.json.user.loginId === 'meena_s');

const clearMeena = await req('PATCH', `/admin/users/${meenaId}`, { token: admin, body: { loginId: '' } });
ok('admin clears a login ID', clearMeena.status === 200 && clearMeena.json.user.loginId === '', JSON.stringify(clearMeena.json));
const clearSunil = await req('PATCH', `/users/${sunilId}`, { token: hr, body: { loginId: '   ' } });
ok('HR clears a login ID (blank after trimming)', clearSunil.status === 200 && clearSunil.json.user.loginId === '');
ok('cleared login ID no longer signs in',
  (await req('POST', '/auth/login', { body: { email: 'meena-s2', password: 'panel@2026' } })).status === 401);
ok('email still signs in after the login ID is cleared',
  (await req('POST', '/auth/login', { body: { email: 'meena.s@example.com', password: 'panel@2026' } })).status === 200);
const untouched = await req('PATCH', `/admin/users/${rakeshId}`, { token: admin, body: { designation: 'Steward' } });
ok('an edit that does not send a login ID keeps it', untouched.status === 200 && untouched.json.user.loginId === 'rakesh.k');

// The existing sign-in rules hold for login-ID sign-ins too.
await req('PATCH', `/admin/users/${sunilId}`, { token: admin, body: { loginId: 'sunil.p', active: false } });
const disabledById = await req('POST', '/auth/login', { body: { email: 'sunil.p', password: 'panel@2026' } });
ok('disabled account refused by login ID', disabledById.status === 403, JSON.stringify(disabledById.json));
for (let i = 0; i < 5; i++) await req('POST', '/auth/login', { body: { email: 'rakesh.k', password: 'wrong-pass' } });
const lockedById = await req('POST', '/auth/login', { body: { email: 'rakesh.k', password: 'panel@2026' } });
ok('wrong tries by login ID lock the account', lockedById.status === 423, JSON.stringify(lockedById.json));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

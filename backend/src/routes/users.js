import { Router } from 'express';
import bcrypt from 'bcryptjs';
import User, { HR_GRANTABLE_ROLES as ROLES } from '../models/User.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  cleanDepartments, credentialProblem, cleanLoginId, loginIdProblem, LOGIN_ID_TAKEN, duplicateUserMessage,
} from '../utils/helpers.js';

/* HR's account screen. It grants the HR and interviewer roles only — the site
   administrator role, the report-upload permission and disabling an account all
   live under /admin (routes/admin.js). */
const router = Router();
router.use(requireAuth, requireRole('hr_admin'));

// GET /api/users?role=interviewer — interviewer directory for panel appointment.
// Matches anyone HOLDING that role, so dual-role staff appear in both directories.
router.get('/', async (req, res) => {
  // A role lookup feeds a picker, so disabled accounts stay out of it.
  const filter = req.query.role ? { roles: req.query.role, active: { $ne: false } } : {};
  const users = await User.find(filter).sort('name');
  res.json({ users: users.map((u) => u.toSafeJSON()) });
});

// POST /api/users — create an interviewer, an HR admin, or someone who is both.
// Accepts `roles: ['hr_admin','interviewer']`, or a single `role` for older clients.
router.post('/', async (req, res) => {
  try {
    const { name, email, loginId, password, role, roles, department, departments, designation } = req.body || {};
    if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and PIN or password required' });
    const problem = credentialProblem(password);
    if (problem) return res.status(400).json({ error: problem });
    const login = cleanLoginId(loginId);
    const idProblem = loginIdProblem(login);
    if (idProblem) return res.status(400).json({ error: idProblem });
    if (login && (await User.exists({ loginId: login }))) return res.status(409).json({ error: LOGIN_ID_TAKEN });
    const wanted = (Array.isArray(roles) && roles.length ? roles : [role])
      .filter((r) => ROLES.includes(r));
    const user = await User.create({
      name, email, department, designation,
      ...(login ? { loginId: login } : {}),
      departments: cleanDepartments(departments, department),
      roles: wanted.length ? [...new Set(wanted)] : ['interviewer'],
      password_hash: await bcrypt.hash(password, 10),
    });
    res.status(201).json({ user: user.toSafeJSON() });
  } catch (err) {
    res.status(err.code === 11000 ? 409 : 400).json({ error: err.code === 11000 ? duplicateUserMessage(err) : err.message });
  }
});

// PATCH /api/users/:id — edit a registered account. Every field is optional; only
// what is sent is changed. `password` re-hashes the login, everything else is profile.
router.patch('/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'Account not found' });
    // Otherwise an HR admin could reset the administrator's password and sign in as them.
    if (user.hasRole('admin') && !req.user.hasRole('admin')) {
      return res.status(403).json({ error: 'This account is managed under Admin (/admin)' });
    }
    const { name, email, loginId, password, role, roles, department, departments, designation } = req.body || {};

    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: 'Name cannot be empty' });
      user.name = String(name).trim();
    }
    if (email !== undefined) {
      if (!String(email).trim()) return res.status(400).json({ error: 'Email cannot be empty' });
      user.email = String(email).trim().toLowerCase();
    }
    // A blank login ID removes it (the field is unset, never stored as '').
    if (loginId !== undefined) {
      const login = cleanLoginId(loginId);
      const idProblem = loginIdProblem(login);
      if (idProblem) return res.status(400).json({ error: idProblem });
      if (login && login !== user.loginId && (await User.exists({ loginId: login, _id: { $ne: user._id } }))) {
        return res.status(409).json({ error: LOGIN_ID_TAKEN });
      }
      user.loginId = login || undefined;
    }
    if (department !== undefined) user.department = String(department).trim();
    if (departments !== undefined) user.departments = cleanDepartments(departments, department !== undefined ? department : user.department);
    if (designation !== undefined) user.designation = String(designation).trim();

    if (roles !== undefined || role !== undefined) {
      const wanted = [...new Set((Array.isArray(roles) && roles.length ? roles : [role]).filter((r) => ROLES.includes(r)))];
      if (!wanted.length) return res.status(400).json({ error: `Role must be one of: ${ROLES.join(', ')}` });
      // Two lockout guards. Dropping your own HR access logs you out of the panel you
      // are standing in; dropping the last one locks *everybody* out for good.
      const losingHr = user.roles.includes('hr_admin') && !wanted.includes('hr_admin');
      if (losingHr && String(user._id) === String(req.user._id)) {
        return res.status(400).json({ error: 'You cannot remove your own HR admin access' });
      }
      if (losingHr && (await User.countDocuments({ roles: 'hr_admin' })) <= 1) {
        return res.status(400).json({ error: 'This is the last HR admin account — grant HR admin to someone else first' });
      }
      // HR cannot see or set the admin role here, so an edit must not drop it either.
      user.roles = user.hasRole('admin') ? [...wanted, 'admin'] : wanted;
    }

    // A new PIN/password also lifts a sign-in lock.
    if (password !== undefined && String(password) !== '') {
      const problem = credentialProblem(password);
      if (problem) return res.status(400).json({ error: problem });
      user.password_hash = await bcrypt.hash(String(password), 10);
      user.failedAttempts = 0;
      user.lockedUntil = null;
    }

    await user.save();
    res.json({ user: user.toSafeJSON() });
  } catch (err) {
    res.status(err.code === 11000 ? 409 : 400).json({ error: err.code === 11000 ? duplicateUserMessage(err) : err.message });
  }
});

export default router;

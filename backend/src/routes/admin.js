import { Router } from 'express';
import bcrypt from 'bcryptjs';
import User, { ROLES } from '../models/User.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  cleanDepartments, credentialProblem, cleanLoginId, loginIdProblem, LOGIN_ID_TAKEN, duplicateUserMessage,
} from '../utils/helpers.js';

/* Account management behind the HR panel's /admin section. Unlike HR's account screen
   (routes/users.js) this can grant every role including 'admin', set who may
   upload the HRMS employee report, and disable a login. */
const router = Router();
router.use(requireAuth, requireRole('admin'));

// Roles in their canonical order, so the primary role (roles[0]) stays the
// panel a person mainly works in rather than whichever box was ticked first.
const cleanRoles = (list) => ROLES.filter((r) => (Array.isArray(list) ? list : []).includes(r));

// GET /api/admin/users — every account, disabled ones included.
router.get('/users', async (_req, res) => {
  const users = await User.find().sort('name');
  res.json({
    users: users.map((u) => ({ ...u.toSafeJSON(), created_at: u.created_at })),
  });
});

// POST /api/admin/users
router.post('/users', async (req, res) => {
  try {
    const {
      name, email, loginId, password, roles, department, departments, designation, can_upload_reports,
    } = req.body || {};
    if (!String(name || '').trim() || !String(email || '').trim() || !password) {
      return res.status(400).json({ error: 'Name, email and PIN or password required' });
    }
    const problem = credentialProblem(password);
    if (problem) return res.status(400).json({ error: problem });
    const wanted = cleanRoles(roles);
    if (!wanted.length) return res.status(400).json({ error: 'Give the account at least one kind of access' });
    const login = cleanLoginId(loginId);
    const idProblem = loginIdProblem(login);
    if (idProblem) return res.status(400).json({ error: idProblem });
    if (login && (await User.exists({ loginId: login }))) return res.status(409).json({ error: LOGIN_ID_TAKEN });
    const user = await User.create({
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      ...(login ? { loginId: login } : {}),
      department: String(department || '').trim(),
      designation: String(designation || '').trim(),
      departments: cleanDepartments(departments, department),
      roles: wanted,
      can_upload_reports: can_upload_reports === true,
      password_hash: await bcrypt.hash(String(password), 10),
    });
    res.status(201).json({ user: user.toSafeJSON() });
  } catch (err) {
    res.status(err.code === 11000 ? 409 : 400).json({ error: err.code === 11000 ? duplicateUserMessage(err) : err.message });
  }
});

// PATCH /api/admin/users/:id — every field optional; only what is sent changes.
router.patch('/users/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'Account not found' });
    const {
      name, email, loginId, password, roles, department, departments, designation, can_upload_reports, active,
    } = req.body || {};
    const self = String(user._id) === String(req.user._id);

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
    if (can_upload_reports !== undefined) user.can_upload_reports = can_upload_reports === true;

    // The lockout guards count only accounts that can still sign in.
    const othersWith = (role) => User.countDocuments({ _id: { $ne: user._id }, roles: role, active: { $ne: false } });

    if (roles !== undefined) {
      const wanted = cleanRoles(roles);
      if (!wanted.length) return res.status(400).json({ error: 'Give the account at least one kind of access' });
      const losingAdmin = user.hasRole('admin') && !wanted.includes('admin');
      if (losingAdmin && self) return res.status(400).json({ error: 'You cannot remove your own admin access' });
      if (losingAdmin && !(await othersWith('admin'))) {
        return res.status(400).json({ error: 'This is the last administrator — make someone else an admin first' });
      }
      const losingHr = user.hasRole('hr_admin') && !wanted.includes('hr_admin');
      if (losingHr && !(await othersWith('hr_admin'))) {
        return res.status(400).json({ error: 'This is the last HR admin account — grant HR admin to someone else first' });
      }
      user.roles = wanted;
    }

    if (active !== undefined) {
      const disabling = active === false && user.active !== false;
      if (disabling && self) return res.status(400).json({ error: 'You cannot disable your own account' });
      if (disabling && user.hasRole('admin') && !(await othersWith('admin'))) {
        return res.status(400).json({ error: 'This is the last administrator — it cannot be disabled' });
      }
      if (disabling && user.hasRole('hr_admin') && !(await othersWith('hr_admin'))) {
        return res.status(400).json({ error: 'This is the last HR admin account — it cannot be disabled' });
      }
      user.active = active !== false;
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

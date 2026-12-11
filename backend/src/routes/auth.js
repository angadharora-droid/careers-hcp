import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../models/User.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { isSsoApp, verifySsoToken } from '../lib/ssoClient.js';
import { cleanLoginId } from '../utils/helpers.js';

const router = Router();

// Wrong PIN/password tries in a row before the account locks, and for how long.
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

// POST /api/auth/login  { email, password } → { token, user }
// `email` is the account's email or its login ID: with an '@' it is looked up as an
// email, otherwise as a login ID (lower-cased). `password` is the account's PIN or
// password — both are checked against password_hash.
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and PIN or password required' });
  const who = String(email);
  const user = await User.findOne(who.includes('@') ? { email: who.toLowerCase() } : { loginId: cleanLoginId(who) });
  if (!user) return res.status(401).json({ error: 'Invalid email or PIN/password' });
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    return res.status(423).json({ error: `Too many attempts. Try again in ${minutes} minute(s)` });
  }
  if (!(await bcrypt.compare(String(password), user.password_hash))) {
    const after = await User.findOneAndUpdate({ _id: user._id }, { $inc: { failedAttempts: 1 } }, { new: true });
    if (after && after.failedAttempts >= MAX_ATTEMPTS) {
      await User.updateOne(
        { _id: user._id },
        { $set: { failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } }
      );
    }
    return res.status(401).json({ error: 'Invalid email or PIN/password' });
  }
  if (user.failedAttempts || user.lockedUntil) {
    await User.updateOne({ _id: user._id }, { $set: { failedAttempts: 0, lockedUntil: null } });
  }
  if (user.active === false) {
    return res.status(403).json({ error: 'This account has been disabled — contact the administrator' });
  }
  res.json({ token: signToken(user), user: user.toSafeJSON() });
});

// POST /api/auth/sso  { token, app } → { token, user } — central sign-on from the
// CPG portal. `app` is the calling panel's portal key (hr-recruitment or
// interview); the hand-off token is accepted only if the auth service verifies
// it for that app. The response matches /login, so each panel's own role gate
// still applies. No-op until AUTH_SERVICE_URL is set; /login is unchanged.
router.post('/sso', async (req, res, next) => {
  try {
    const { token, app } = req.body || {};
    if (!token || !app) return res.status(400).json({ error: 'token and app required' });
    if (!isSsoApp(String(app))) return res.status(400).json({ error: 'Unknown app' });

    const verified = await verifySsoToken(String(token), String(app));
    if (!verified) return res.status(401).json({ error: 'SSO sign-in failed' });

    // The link table stores this app's Mongo _id; anything else can't match.
    const user = mongoose.isValidObjectId(verified.localUserId)
      ? await User.findById(verified.localUserId)
      : null;
    if (!user) return res.status(404).json({ error: 'No account linked' });
    if (user.active === false) return res.status(403).json({ error: 'This account has been disabled' });

    res.json({ token: signToken(user), user: user.toSafeJSON() });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => res.json({ user: req.user.toSafeJSON() }));

export default router;

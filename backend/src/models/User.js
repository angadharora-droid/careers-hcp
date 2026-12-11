import mongoose from 'mongoose';

/* 'admin' is the site administrator who runs the HR panel's /admin section: manages every
   account and decides who may upload the HRMS employee report. It is granted
   only from /admin — HR's Interviewers screen can hand out the
   other two roles but never this one, so HR cannot promote itself. */
export const ROLES = ['hr_admin', 'interviewer', 'admin'];
export const HR_GRANTABLE_ROLES = ['hr_admin', 'interviewer'];

// A person can hold both roles on one login: Parag chairs interview rounds AND runs
// the HR panel. `roles` is the source of truth; `role` survives as the primary role
// for display and for any client still reading a single value.
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    // Optional sign-in name set by whoever manages accounts (loginIdProblem in
    // utils/helpers.js). Left unset rather than '' when there is none, so the unique
    // index below covers only accounts that have one.
    loginId: { type: String, trim: true, lowercase: true },
    roles: {
      type: [String],
      enum: ROLES,
      required: true,
      validate: { validator: (v) => v.length > 0, message: 'A user needs at least one role' },
    },
    department: { type: String, default: '' }, // home department, for interviewers
    // Extra departments this person also serves on panels for — a Leadership chair
    // who interviews for Corporate lists Corporate here and shows up in its picker.
    departments: { type: [String], default: [] },
    designation: { type: String, default: '' },
    // A password or a 6-digit PIN — both hashed the same way (credentialProblem in utils/helpers.js).
    password_hash: { type: String, required: true },
    // Wrong sign-in tries in a row, and the lock they set (routes/auth.js). Kept on the
    // account so the lock holds across restarts; a PIN/password reset clears both.
    failedAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    // Set by the administrator: this person may upload the HRMS employee report
    // from the HR panel. Admins can always upload.
    can_upload_reports: { type: Boolean, default: false },
    // A disabled account keeps its history (panel assignments, scores, uploads)
    // but can no longer sign in — deleting it would orphan those records.
    active: { type: Boolean, default: true },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

// Unique among accounts that have a login ID; accounts without one stay out of the index.
userSchema.index({ loginId: 1 }, { unique: true, partialFilterExpression: { loginId: { $gt: '' } } });

userSchema.virtual('role').get(function () {
  return this.roles?.[0] || null;
});

userSchema.methods.hasRole = function (...roles) {
  return roles.some((r) => this.roles.includes(r));
};

userSchema.methods.canUploadReports = function () {
  return this.hasRole('admin') || this.can_upload_reports === true;
};

userSchema.methods.toSafeJSON = function () {
  return {
    id: this._id,
    name: this.name,
    email: this.email,
    loginId: this.loginId || '',
    role: this.role,   // primary role
    roles: this.roles,
    department: this.department,
    departments: this.departments || [],
    designation: this.designation,
    // The flag as set — an admin can upload whether or not it is ticked.
    can_upload_reports: this.can_upload_reports === true,
    active: this.active !== false,
  };
};

/* Backfills `roles` on documents written before the field existed, and drops the
   old single `role` key. Safe to run on every boot — it only touches stragglers. */
export async function migrateRoles() {
  const legacy = await mongoose.connection.collection('users')
    .find({ roles: { $exists: false } }, { projection: { role: 1 } }).toArray();
  if (!legacy.length) return 0;
  for (const u of legacy) {
    await mongoose.connection.collection('users').updateOne(
      { _id: u._id },
      { $set: { roles: [u.role || 'interviewer'] }, $unset: { role: '' } }
    );
  }
  console.log(`Migrated ${legacy.length} user account(s) to multi-role.`);
  return legacy.length;
}

export default mongoose.model('User', userSchema);

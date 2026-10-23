import mongoose from 'mongoose';

/* One uploaded HRMS employee export (the "ag-grid" report HR pulls from the
   payroll system). It is a STAGING record: rows are kept as the file gave them
   and compared against the Position Register and applications on every read
   (utils/employeeReport.js). Nothing here is written back to seats or
   applications — merging is a separate, later step.

   Only the columns the comparison uses are kept. PAN, UAN, date of birth and
   blood group are in the export but are never stored. */
const rowSchema = new mongoose.Schema(
  {
    row: Number,                 // sheet row number, to point HR back at the file
    emp_id: String,
    name: String,
    doj: String,                 // ISO 'YYYY-MM-DD'
    gender: String,
    email: String,
    phone: String,
    probation_status: String,    // the export's "Status": Confirmed / Probation
    confirmation_date: String,
    manager_id: String,
    manager_name: String,
    employment_status: String,   // Active / Resigned
    lwd: String,                 // last working day, ISO
    grade: String,
    designation: String,
    department: String,
    sub_department: String,
    company: String,
    pcn: String,
  },
  { _id: false }
);

const employeeReportSchema = new mongoose.Schema(
  {
    original_name: { type: String, default: '' },
    uploaded_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    uploaded_by_name: { type: String, default: '' },
    row_count: { type: Number, default: 0 },
    // Unit codes the report covers, read off its PCN prefixes (CPA-… → CPA).
    // The register side of the comparison is limited to these units.
    units: { type: [String], default: [] },
    companies: { type: [String], default: [] },
    rows: { type: [rowSchema], default: [] },
    // Rows the parser could not use, with why.
    skipped: [{ row: Number, reason: String, _id: false }],
    // Outcome counts as they stood at upload, for the history list. The full
    // comparison is always recomputed live, so it follows later register changes.
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

export default mongoose.model('EmployeeReport', employeeReportSchema);

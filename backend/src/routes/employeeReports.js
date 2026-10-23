import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import EmployeeReport from '../models/EmployeeReport.js';
import { requireAuth, requireRole, requireReportUploader } from '../middleware/auth.js';
import { parseEmployeeReport, reconcileReport, ReportError } from '../utils/employeeReport.js';

/* HRMS employee report uploads — staged and compared, never merged from here.
   HR and the administrator can read; uploading needs the admin's "can upload"
   permission (or the admin role itself); only the admin deletes an upload. */
const router = Router();
router.use(requireAuth);

const reportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.xlsx$/i.test(file.originalname);
    cb(ok ? null : new Error('Upload the HRMS export as an .xlsx file'), ok);
  },
});

const listItem = (r) => ({
  id: r._id,
  original_name: r.original_name,
  uploaded_by_name: r.uploaded_by_name,
  uploaded_at: r.created_at,
  row_count: r.row_count,
  units: r.units || [],
  companies: r.companies || [],
  skipped_count: (r.skipped || []).length,
  summary: r.summary || {},
});

// GET /api/employee-reports — upload history, newest first (rows left out).
router.get('/', requireRole('hr_admin', 'admin'), async (_req, res, next) => {
  try {
    const reports = await EmployeeReport.find({}, '-rows').sort('-created_at').limit(100);
    res.json({ reports: reports.map(listItem) });
  } catch (err) {
    next(err);
  }
});

// GET /api/employee-reports/:id — the report compared against the register as
// it stands right now, so a fix made in the register shows on the next load.
router.get('/:id', requireRole('hr_admin', 'admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Report not found' });
    const report = await EmployeeReport.findById(req.params.id);
    if (!report) return res.status(404).json({ error: 'Report not found' });
    const result = await reconcileReport(report);
    res.json({ report: { ...listItem(report), skipped: report.skipped || [] }, ...result, checked_at: new Date() });
  } catch (err) {
    next(err);
  }
});

// POST /api/employee-reports  multipart: file=<.xlsx>
router.post('/', requireReportUploader, reportUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose the HRMS export (.xlsx) to upload' });
    const parsed = await parseEmployeeReport(req.file.buffer);
    if (!parsed.rows.length) return res.status(400).json({ error: 'No employee rows were found in this file' });
    const report = new EmployeeReport({
      original_name: req.file.originalname,
      uploaded_by: req.user._id,
      uploaded_by_name: req.user.name,
      row_count: parsed.rows.length,
      units: parsed.units,
      companies: parsed.companies,
      rows: parsed.rows,
      skipped: parsed.skipped,
    });
    const { summary } = await reconcileReport(report);
    report.summary = summary;
    await report.save();
    res.status(201).json({ report: listItem(report), summary });
  } catch (err) {
    if (err instanceof ReportError) return res.status(400).json({ error: err.message });
    next(err);
  }
});

// DELETE /api/employee-reports/:id — remove an upload made in error.
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Report not found' });
    const gone = await EmployeeReport.findByIdAndDelete(req.params.id);
    if (!gone) return res.status(404).json({ error: 'Report not found' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;

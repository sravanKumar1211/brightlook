import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { In } from 'typeorm';
import { getManager, withTx } from '../../config/database.js';
import {
  ApprovalActionEntity,
  ApprovalRequestEntity,
  FileEntity,
  NotificationEntity,
  VendorBillAttachmentEntity,
  VendorBillEntity,
  VendorBillReviewEntity,
  VendorBillVersionEntity,
} from '../../entities/index.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { pageMeta } from '../../utils/helpers.js';
import { recordAudit } from '../../services/auditLog.service.js';
import { notify, adminIds, projectUserIds } from '../../services/notification.service.js';
import { saveUploadedFile, saveMany, storage } from '../../services/fileStorage.service.js';
import { requireProjectAccess } from '../../services/projectAccess.js';
import { BILL_CATEGORIES } from '../../constants/billCategories.js';
import * as approvals from '../approvals/approvals.repository.js';
import * as repo from './bills.repository.js';

const OPEN = ['PENDING_ADMIN_REVIEW', 'RESUBMITTED'];
const EDITABLE_BY_PM = ['PENDING_ADMIN_REVIEW', 'RESUBMITTED', 'CLARIFICATION_REQUIRED'];
const DELETABLE_BY_PM = ['PENDING_ADMIN_REVIEW', 'CLARIFICATION_REQUIRED'];
const autoInvoiceNumber = (billDate) => `BILL-${String(billDate || '').replace(/-/g, '') || 'ENTRY'}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
const fileOpts = (ctx, projectId) => ({
  category: 'vendor-bills',
  uploadedBy: ctx.user.id,
  projectId,
  visibility: 'INTERNAL',
  storeRawInCloudinary: true,
  allowedPrefixes: ['image/', 'application/pdf'],
  invalidTypeMessage: 'Only PDF or image documents (JPEG, PNG, WebP) are allowed for vendor bills',
});

async function loadForUser(exec, user, id, { lock = false } = {}) {
  const bill = await repo.getRaw(exec, id, lock);
  if (!bill) throw notFound('Bill');
  if (user.role === 'CUSTOMER') throw forbidden('Customers cannot access vendor bills');
  await requireProjectAccess(exec, user, bill.projectId);
  return bill;
}

export async function createBill(ctx, body, files = {}) {
  const main = files.file?.[0] ?? null;
  return withTx(async (tx) => {
    const project = await requireProjectAccess(tx, ctx.user, body.projectId, { roles: ['PROJECT_MANAGER'] });
    const invoiceNumber = body.invoiceNumber || autoInvoiceNumber(body.billDate);
    const bill = await repo.insert(tx, { ...body, invoiceNumber, submittedBy: ctx.user.id });
    const file = main ? await saveUploadedFile(tx, main, fileOpts(ctx, project.id)) : null;
    await repo.insertVersion(tx, bill.id, 1, file?.id ?? null, bill.amount, 'Initial submission', ctx.user.id);
    for (const f of await saveMany(tx, files.attachments, fileOpts(ctx, project.id))) await repo.insertAttachment(tx, bill.id, 1, f.id);
    await repo.insertReview(tx, bill.id, 1, ctx.user.id, 'SUBMITTED', null, null, 'PENDING_ADMIN_REVIEW');
    await approvals.create(tx, { projectId: project.id, requesterId: ctx.user.id, type: 'BILL_REVIEW', entityType: 'vendor_bill', entityId: bill.id, title: `Bill ${bill.invoiceNumber} — ${bill.vendorName}`, summary: `₹${bill.amount} for ${project.name}` });
    await recordAudit(tx, ctx, { action: 'BILL_SUBMITTED', module: 'BILLS', entityType: 'vendor_bill', entityId: bill.id, projectId: project.id, next: { invoiceNumber: bill.invoiceNumber, vendor: bill.vendorName, amount: bill.amount, status: bill.status }, description: `Bill ${bill.invoiceNumber} submitted` });
    await notify(tx, { recipientIds: await adminIds(tx), projectId: project.id, type: 'BILL_SUBMITTED', title: 'New bill awaiting review', message: `${bill.vendorName} — ${bill.invoiceNumber}`, entityType: 'vendor_bill', entityId: bill.id });
    return repo.getDetail(tx, bill.id);
  });
}

export async function listCategories(user) {
  if (user.role === 'CUSTOMER') throw forbidden('Customers cannot access vendor bills');
  const existing = await repo.listCustomCategories(getManager(), user);
  const seen = new Set();
  const base = BILL_CATEGORIES.filter((c) => c !== 'Other');
  const result = [];
  for (const name of [...base, ...existing]) {
    const trimmed = String(name || '').trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || key === 'other' || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  result.push('Other');
  return result;
}

export async function listBills(user, query) {
  if (user.role === 'CUSTOMER') throw forbidden('Customers cannot access vendor bills');
  const { rows, total } = await repo.list(getManager(), { user, ...query });
  return { data: rows, meta: pageMeta(query.page, query.limit, total) };
}

const INR_FMT = '₹#,##0.00';
const XLSX_BORDER = { style: 'thin', color: { argb: 'FFD9D9D9' } };
const XLSX_BOX = { top: XLSX_BORDER, left: XLSX_BORDER, bottom: XLSX_BORDER, right: XLSX_BORDER };
const statusLabel = (s) => (s ? s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '—');
const safeSlug = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export async function exportBillsXlsx(user, query) {
  if (user.role === 'CUSTOMER') throw forbidden('Customers cannot access vendor bills');
  const rows = await repo.listAll(getManager(), { user, ...query });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Brightlook Homes CRM';
  const ws = wb.addWorksheet('Bills', {
    views: [{ state: 'frozen', ySplit: 5 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  ws.columns = [
    { width: 22 }, // Project
    { width: 22 }, // Item
    { width: 20 }, // Invoice #
    { width: 16 }, // Amount
    { width: 14 }, // Date
    { width: 34 }, // NotePoint
    { width: 18 }, // Mode of payment
    { width: 22 }, // Payment details
    { width: 18 }, // Category
    { width: 20 }, // Status
    { width: 26 }, // Media
  ];

  const uniqueProjects = [...new Set(rows.map((r) => r.projectName).filter(Boolean))];
  const scopeLabel = query.projectId
    ? (uniqueProjects[0] || 'Selected Project')
    : 'All Assigned Projects';
  const catLabel = query.category || 'All categories';
  const today = new Date().toISOString().slice(0, 10);

  ws.mergeCells('A1:K1');
  ws.getCell('A1').value = 'Brightlook Homes — Bills & Expenses Sheet';
  ws.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF171717' } };
  ws.mergeCells('A2:K2');
  ws.getCell('A2').value = `Project: ${scopeLabel}   |   Category: ${catLabel}`;
  ws.getCell('A2').font = { bold: true, size: 11 };
  ws.mergeCells('A3:K3');
  ws.getCell('A3').value = `Total rows: ${rows.length}   |   Generated: ${today}`;
  ws.getCell('A3').font = { size: 10, color: { argb: 'FF746F69' } };

  const head = ws.getRow(5);
  head.values = ['Project', 'Item', 'Invoice #', 'Amount', 'Date', 'NotePoint', 'Mode of payment', 'Payment details', 'Category', 'Status', 'Media'];
  head.height = 24;
  head.eachCell((c, i) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF20B9D4' } };
    c.alignment = { vertical: 'middle', horizontal: i === 4 ? 'right' : 'left', wrapText: true };
    c.border = XLSX_BOX;
  });

  let totalSum = 0;
  for (const b of rows) {
    const amt = Number(b.amount || 0);
    totalSum += amt;
    const dateVal = b.billDate ? new Date(`${String(b.billDate).slice(0, 10)}T00:00:00Z`) : '';
    const r = ws.addRow([
      b.projectName || '',
      b.vendorName || '',
      b.invoiceNumber || '',
      amt,
      dateVal,
      b.description || '',
      b.paymentMode ? (MODE_LABEL[b.paymentMode] || b.paymentMode) : '',
      b.paymentReference || '',
      b.category || '',
      statusLabel(b.status),
      b.currentFileUrl || b.currentFileName || '',
    ]);
    r.eachCell({ includeEmpty: true }, (c, i) => {
      c.border = XLSX_BOX;
      c.font = { size: 10 };
      c.alignment = { vertical: 'top', horizontal: i === 4 ? 'right' : 'left', wrapText: i === 6 || i === 11 };
      if (i === 4) c.numFmt = INR_FMT;
      if (i === 5 && dateVal) c.numFmt = 'dd-mmm-yyyy';
    });
  }

  const lastDataRow = ws.rowCount;
  const totalRow = ws.addRow([
    '',
    'Total',
    '',
    rows.length ? { formula: `SUM(D6:D${lastDataRow})`, result: totalSum } : 0,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ]);
  totalRow.eachCell({ includeEmpty: true }, (c, i) => {
    c.border = XLSX_BOX;
    c.font = { bold: true, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE4F6FA' } };
    c.alignment = { vertical: 'middle', horizontal: i === 4 ? 'right' : 'left' };
    if (i === 4) c.numFmt = INR_FMT;
  });

  const parts = ['brightlook-bills'];
  if (query.projectId && uniqueProjects[0]) parts.push(safeSlug(uniqueProjects[0]));
  if (query.category) parts.push(safeSlug(query.category));
  parts.push(today);
  const buffer = await wb.xlsx.writeBuffer();
  return { buffer, filename: `${parts.filter(Boolean).join('-')}.xlsx` };
}

export async function getBill(user, id) {
  const exec = getManager();
  await loadForUser(exec, user, id);
  return repo.getDetail(exec, id);
}

export async function getHistory(user, id) {
  const exec = getManager();
  await loadForUser(exec, user, id);
  return repo.history(exec, id);
}

export async function editBill(ctx, id, body, files = {}) {
  return withTx(async (tx) => {
    const bill = await loadForUser(tx, ctx.user, id, { lock: true });
    if (ctx.user.role !== 'ADMIN' && (ctx.user.role !== 'PROJECT_MANAGER' || bill.submittedBy !== ctx.user.id)) {
      throw forbidden('Only the submitting project manager or admin can edit this bill');
    }
    if (!EDITABLE_BY_PM.includes(bill.status)) throw new AppError(409, 'Approved, paid, or rejected bills cannot be edited');
    const patch = { ...body };
    const replacement = files?.file?.[0];
    if (replacement) {
      const nextVersion = bill.currentVersion + 1;
      const uploaded = await saveUploadedFile(tx, replacement, fileOpts(ctx, bill.projectId));
      await repo.insertVersion(tx, id, nextVersion, uploaded.id, patch.amount ?? bill.amount, 'Updated document', ctx.user.id);
      await repo.setStatus(tx, id, bill.status, { currentVersion: nextVersion });
    }
    await repo.updateFields(tx, id, patch);
    await recordAudit(tx, ctx, { action: 'BILL_UPDATED', module: 'BILLS', entityType: 'vendor_bill', entityId: id, projectId: bill.projectId, previous: { amount: bill.amount, vendor: bill.vendorName, invoiceNumber: bill.invoiceNumber, paymentMode: bill.paymentMode, paymentReference: bill.paymentReference }, next: patch, description: `Bill ${bill.invoiceNumber} edited` });
    return repo.getDetail(tx, id);
  });
}

export async function deleteBill(ctx, id) {
  let filesToRemove = [];
  await withTx(async (tx) => {
    const bill = await loadForUser(tx, ctx.user, id, { lock: true });
    if (ctx.user.role !== 'PROJECT_MANAGER' || bill.submittedBy !== ctx.user.id) throw forbidden('Only the submitting project manager can delete this bill');
    if (!DELETABLE_BY_PM.includes(bill.status)) throw new AppError(409, 'Only pending or clarification-required bills can be deleted');

    const [versionFiles, attachFiles] = await Promise.all([
      tx.getRepository(VendorBillVersionEntity).find({ select: { fileId: true }, where: { billId: id } }),
      tx.getRepository(VendorBillAttachmentEntity).find({ select: { fileId: true }, where: { billId: id } }),
    ]);
    const fileIds = [...new Set([...versionFiles.map((v) => v.fileId), ...attachFiles.map((a) => a.fileId)].filter(Boolean))];
    filesToRemove = fileIds.length
      ? await tx.getRepository(FileEntity).find({
        select: { id: true, relativePath: true, storedName: true, storageProvider: true, resourceType: true, mimeType: true },
        where: { id: In(fileIds) },
      })
      : [];

    const approvalRows = await tx.getRepository(ApprovalRequestEntity).find({
      select: { id: true },
      where: { entityType: 'vendor_bill', entityId: id },
    });
    if (approvalRows.length) {
      await tx.getRepository(ApprovalActionEntity).delete({ approvalId: In(approvalRows.map((r) => r.id)) });
    }
    await tx.getRepository(ApprovalRequestEntity).delete({ entityType: 'vendor_bill', entityId: id });
    await tx.getRepository(VendorBillReviewEntity).delete({ billId: id });
    await tx.getRepository(VendorBillAttachmentEntity).delete({ billId: id });
    await tx.getRepository(VendorBillVersionEntity).delete({ billId: id });
    await tx.getRepository(VendorBillEntity).delete(id);
    if (fileIds.length) await tx.getRepository(FileEntity).delete({ id: In(fileIds) });
    await tx.getRepository(NotificationEntity).delete({ entityType: 'vendor_bill', entityId: id });

    await recordAudit(tx, ctx, {
      action: 'BILL_DELETED', module: 'BILLS', entityType: 'vendor_bill', entityId: id, projectId: bill.projectId,
      previous: { invoiceNumber: bill.invoiceNumber, vendor: bill.vendorName, amount: bill.amount, status: bill.status },
      description: `Bill ${bill.invoiceNumber} deleted by submitter`,
    });
  });
  for (const f of filesToRemove) await storage.removeFile(f).catch(() => {});
}

export async function resubmit(ctx, id, { note, amount }, files = {}) {
  return withTx(async (tx) => {
    const bill = await loadForUser(tx, ctx.user, id, { lock: true });
    if (ctx.user.role !== 'PROJECT_MANAGER') throw forbidden('Only project managers can resubmit bills');
    if (bill.status !== 'CLARIFICATION_REQUIRED') throw new AppError(409, 'Only bills awaiting clarification can be resubmitted');
    const version = bill.currentVersion + 1;
    const revised = files.file?.[0];
    let fileId;
    if (revised) {
      fileId = (await saveUploadedFile(tx, revised, fileOpts(ctx, bill.projectId))).id;
    } else {
      const prev = await tx.getRepository(VendorBillVersionEntity).findOne({
        select: { fileId: true },
        where: { billId: id, versionNo: bill.currentVersion },
      });
      fileId = prev?.fileId ?? null;
    }
    const newAmount = amount ?? bill.amount;
    await repo.insertVersion(tx, id, version, fileId, newAmount, note, ctx.user.id);
    for (const f of await saveMany(tx, files.attachments, fileOpts(ctx, bill.projectId))) await repo.insertAttachment(tx, id, version, f.id);
    await repo.updateFields(tx, id, { amount: newAmount });
    await repo.setStatus(tx, id, 'PENDING_ADMIN_REVIEW', { currentVersion: version });
    await repo.insertReview(tx, id, version, ctx.user.id, 'RESUBMITTED', note, bill.status, 'PENDING_ADMIN_REVIEW');
    await approvals.transitionForEntity(tx, { entityType: 'vendor_bill', entityId: id, status: 'PENDING', actorId: ctx.user.id, action: 'RESUBMITTED', comment: note });
    await recordAudit(tx, ctx, { action: 'BILL_RESUBMITTED', module: 'BILLS', entityType: 'vendor_bill', entityId: id, projectId: bill.projectId, previous: { status: bill.status, version: bill.currentVersion, amount: bill.amount }, next: { status: 'PENDING_ADMIN_REVIEW', version, amount: newAmount }, description: `Revised bill ${bill.invoiceNumber} submitted (v${version})` });
    await notify(tx, { recipientIds: await adminIds(tx), projectId: bill.projectId, type: 'BILL_RESUBMITTED', title: 'Revised bill awaiting review', message: `${bill.vendorName} — ${bill.invoiceNumber} (v${version})`, entityType: 'vendor_bill', entityId: id });
    return repo.getDetail(tx, id);
  });
}

const REVIEW = {
  APPROVE: { status: 'APPROVED', approval: 'APPROVED', audit: 'BILL_APPROVED', note: false },
  REJECT: { status: 'REJECTED', approval: 'REJECTED', audit: 'BILL_REJECTED', note: true },
  REQUEST_CLARIFICATION: { status: 'CLARIFICATION_REQUIRED', approval: 'CLARIFICATION_REQUIRED', audit: 'BILL_CLARIFICATION_REQUESTED', note: true },
};

const MODE_LABEL = { CASH: 'Cash', UPI: 'UPI', CHEQUE: 'Cheque', NET_BANKING: 'Net banking', NEFT: 'NEFT', RTGS: 'RTGS', IMPS: 'IMPS', OTHER: 'Other' };

export async function review(ctx, id, action, comment, { paymentMode, paymentReference } = {}) {
  const rule = REVIEW[action];
  if (!rule) throw new AppError(400, 'Invalid review action');
  if (rule.note && !comment) throw new AppError(400, 'A comment is required for this action');
  return withTx(async (tx) => {
    const bill = await loadForUser(tx, ctx.user, id, { lock: true });
    if (ctx.user.role !== 'ADMIN') throw forbidden('Only admins can review bills');
    if (bill.submittedBy === ctx.user.id) throw forbidden('You cannot review your own bill');
    if (!OPEN.includes(bill.status)) throw new AppError(409, `Bill is ${bill.status.toLowerCase().replace(/_/g, ' ')} and cannot be reviewed`);
    let extra = {};
    let reviewComment = comment;
    if (action === 'APPROVE') {
      const resolvedMode = paymentMode || bill.paymentMode || null;
      const resolvedRef = paymentReference ?? bill.paymentReference ?? null;
      extra = {
        approvedAt: new Date(),
        ...(resolvedMode ? { paymentMode: resolvedMode } : {}),
        ...(resolvedRef ? { paymentReference: resolvedRef } : {}),
      };
      reviewComment = [
        comment,
        resolvedMode ? `Payment via ${MODE_LABEL[resolvedMode] ?? resolvedMode}${resolvedRef ? ` (${resolvedRef})` : ''}` : null,
      ].filter(Boolean).join(' — ') || 'Approved';
    }
    await repo.setStatus(tx, id, rule.status, extra);
    await repo.insertReview(tx, id, bill.currentVersion, ctx.user.id, action, reviewComment, bill.status, rule.status);
    await approvals.transitionForEntity(tx, { entityType: 'vendor_bill', entityId: id, status: rule.approval, actorId: ctx.user.id, action, comment });
    await recordAudit(tx, ctx, { action: rule.audit, module: 'BILLS', entityType: 'vendor_bill', entityId: id, projectId: bill.projectId, previous: { status: bill.status }, next: { status: rule.status, comment, ...(paymentMode ? { paymentMode, paymentReference } : {}) }, description: `Bill ${bill.invoiceNumber}: ${rule.status.toLowerCase().replace(/_/g, ' ')}` });
    await notify(tx, { recipientIds: [bill.submittedBy, ...(await projectUserIds(tx, bill.projectId, 'PROJECT_MANAGER'))], projectId: bill.projectId, type: rule.audit, title: `Bill ${bill.invoiceNumber} ${rule.status.toLowerCase().replace(/_/g, ' ')}`, message: comment, entityType: 'vendor_bill', entityId: id });
    return repo.getDetail(tx, id);
  });
}

export async function markPaid(ctx, id, { paymentReference, paidDate }) {
  return withTx(async (tx) => {
    const bill = await loadForUser(tx, ctx.user, id, { lock: true });
    if (ctx.user.role !== 'ADMIN') throw forbidden('Only admins can settle bills');
    if (bill.status !== 'APPROVED') throw new AppError(409, 'Only approved bills can be marked as paid');
    const reference = paymentReference ?? bill.paymentReference;
    if (!reference && bill.paymentMode !== 'CASH') throw new AppError(400, 'Payment reference is required');
    await repo.setStatus(tx, id, 'PAID', { paidAt: paidDate ?? new Date(), paymentReference: reference ?? null });
    await repo.insertReview(tx, id, bill.currentVersion, ctx.user.id, 'MARK_PAID', reference, bill.status, 'PAID');
    await recordAudit(tx, ctx, { action: 'BILL_PAID', module: 'BILLS', entityType: 'vendor_bill', entityId: id, projectId: bill.projectId, previous: { status: 'APPROVED' }, next: { status: 'PAID', paymentReference: reference, paymentMode: bill.paymentMode }, description: `Bill ${bill.invoiceNumber} marked paid` });
    await notify(tx, { recipientIds: [bill.submittedBy], projectId: bill.projectId, type: 'BILL_PAID', title: `Bill ${bill.invoiceNumber} paid`, entityType: 'vendor_bill', entityId: id });
    return repo.getDetail(tx, id);
  });
}

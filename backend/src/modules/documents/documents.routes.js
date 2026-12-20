import { Router } from 'express';
import { z } from 'zod';
import { authorize } from '../../middleware/auth.js';
import { validate, uploadFields } from '../../middleware/common.js';
import { uuid, opt } from '../../validators/common.js';
import { asyncHandler, send } from '../../utils/helpers.js';
import { getManager, withTx } from '../../config/database.js';
import { FileEntity, ProjectDocumentEntity } from '../../entities/index.js';
import { AppError, notFound } from '../../utils/errors.js';
import { recordAudit } from '../../services/auditLog.service.js';
import { notify, projectUserIds } from '../../services/notification.service.js';
import { requireProjectAccess } from '../../services/projectAccess.js';
import { saveUploadedFile, storage } from '../../services/fileStorage.service.js';

export const DOC_TYPES = ['MAIN_QUOTATION', 'UPDATED_QUOTATION', 'EXTRA_WORK_DOC', 'OTHER'];
const DOC_LABELS = {
  MAIN_QUOTATION: 'Main Quotation',
  UPDATED_QUOTATION: 'Updated Quotation',
  EXTRA_WORK_DOC: 'Extra Work Doc',
  OTHER: 'Other Document',
};
const ALLOWED_DOC_MIMES = [
  'application/pdf',
  'image/',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const createBody = z.object({
  docType: z.enum(DOC_TYPES, { errorMap: () => ({ message: 'Select a document type' }) }),
  title: z.string().trim().min(2, 'Title is required').max(200),
  notes: opt(z.string().trim().max(2000)),
});

const listQuery = z.object({
  docType: opt(z.enum(DOC_TYPES)),
});

export async function listDocuments(user, projectId, { docType } = {}) {
  const exec = getManager();
  await requireProjectAccess(exec, user, projectId);
  const qb = exec.getRepository(ProjectDocumentEntity)
    .createQueryBuilder('d')
    .innerJoinAndSelect('d.file', 'f')
    .leftJoinAndSelect('d.uploadedByUser', 'u')
    .where('d.project_id = :projectId', { projectId });
  if (docType) qb.andWhere('d.doc_type = :docType', { docType });
  const rows = await qb.orderBy('d.createdAt', 'DESC').getMany();
  return rows.map((d) => ({
    id: d.id,
    projectId: d.projectId,
    docType: d.docType,
    title: d.title,
    notes: d.notes,
    fileId: d.fileId,
    fileName: d.file?.originalName ?? null,
    mimeType: d.file?.mimeType ?? null,
    fileSize: d.file ? Number(d.file.fileSize) : 0,
    fileUrl: d.file?.externalUrl ?? null,
    uploadedByName: d.uploadedByUser?.fullName ?? null,
    createdAt: d.createdAt,
  }));
}

export async function uploadDocument(ctx, projectId, body, files = {}) {
  const uploaded = files?.file?.[0];
  if (!uploaded) throw new AppError(400, 'Select a document file (PDF, Word, Excel, or image)');
  return withTx(async (tx) => {
    const project = await requireProjectAccess(tx, ctx.user, projectId, { roles: ['ADMIN'] });
    const file = await saveUploadedFile(tx, uploaded, {
      category: 'documents',
      uploadedBy: ctx.user.id,
      projectId: project.id,
      visibility: 'PROJECT',
      allowedPrefixes: ALLOWED_DOC_MIMES,
      invalidTypeMessage: 'Only PDF, Word (.docx), Excel (.xlsx), or image files are allowed for documents',
      storeRawInCloudinary: true,
    });
    const repo = tx.getRepository(ProjectDocumentEntity);
    const saved = await repo.save(repo.create({
      projectId: project.id,
      docType: body.docType,
      title: body.title,
      notes: body.notes ?? null,
      fileId: file.id,
      uploadedBy: ctx.user.id,
    }));
    await recordAudit(tx, ctx, {
      action: 'DOCUMENT_UPLOADED',
      module: 'PROJECTS',
      entityType: 'project_document',
      entityId: saved.id,
      projectId: project.id,
      next: { docType: saved.docType, title: saved.title, fileName: file.originalName },
      description: `${DOC_LABELS[saved.docType] ?? saved.docType} uploaded: ${saved.title}`,
    });
    await notify(tx, {
      recipientIds: await projectUserIds(tx, project.id, 'CUSTOMER'),
      projectId: project.id,
      type: 'DOCUMENT_UPLOADED',
      title: `New ${DOC_LABELS[saved.docType] ?? 'document'}`,
      message: saved.title,
      entityType: 'project_document',
      entityId: saved.id,
    });
    return {
      id: saved.id,
      projectId: saved.projectId,
      docType: saved.docType,
      title: saved.title,
      notes: saved.notes,
      fileId: file.id,
      fileName: file.originalName,
      mimeType: file.mimeType,
      fileSize: Number(file.fileSize),
      fileUrl: file.externalUrl ?? null,
      uploadedByName: ctx.user.fullName ?? null,
      createdAt: saved.createdAt,
    };
  });
}

export async function deleteDocument(ctx, projectId, docId) {
  let fileToRemove = null;
  await withTx(async (tx) => {
    await requireProjectAccess(tx, ctx.user, projectId, { roles: ['ADMIN'] });
    const repo = tx.getRepository(ProjectDocumentEntity);
    const doc = await repo.findOne({ where: { id: docId, projectId } });
    if (!doc) throw notFound('Document');
    fileToRemove = await tx.getRepository(FileEntity).findOne({
      select: { id: true, relativePath: true, storedName: true, storageProvider: true, resourceType: true, mimeType: true },
      where: { id: doc.fileId },
    });
    await repo.delete(doc.id);
    if (fileToRemove) await tx.getRepository(FileEntity).delete(fileToRemove.id);
    await recordAudit(tx, ctx, {
      action: 'DOCUMENT_DELETED',
      module: 'PROJECTS',
      entityType: 'project_document',
      entityId: doc.id,
      projectId,
      previous: { docType: doc.docType, title: doc.title },
      description: `Document deleted: ${doc.title}`,
    });
  });
  if (fileToRemove) await storage.removeFile(fileToRemove).catch(() => {});
}

const router = Router({ mergeParams: true });
router.get('/', validate({ params: z.object({ id: uuid }), query: listQuery }), asyncHandler(async (req, res) =>
  send(res, 'Documents retrieved', await listDocuments(req.user, req.valid.params.id, req.valid.query))));
router.post('/', authorize('ADMIN'), uploadFields([{ name: 'file', maxCount: 1 }]), validate({ params: z.object({ id: uuid }), body: createBody }), asyncHandler(async (req, res) =>
  send(res, 'Document uploaded', await uploadDocument(req.ctx, req.valid.params.id, req.valid.body, req.files), undefined, 201)));
router.delete('/:docId', authorize('ADMIN'), validate({ params: z.object({ id: uuid, docId: uuid }) }), asyncHandler(async (req, res) => {
  await deleteDocument(req.ctx, req.valid.params.id, req.valid.params.docId);
  send(res, 'Document deleted');
}));
export default router;

import { EntitySchema } from 'typeorm';

export const ProjectDocumentEntity = new EntitySchema({
  name: 'ProjectDocument',
  tableName: 'project_documents',
  columns: {
    id: { type: 'uuid', primary: true, generated: 'uuid' },
    projectId: { name: 'project_id', type: 'uuid' },
    docType: { name: 'doc_type', type: 'text' },
    title: { type: 'text' },
    notes: { type: 'text', nullable: true },
    fileId: { name: 'file_id', type: 'uuid' },
    uploadedBy: { name: 'uploaded_by', type: 'uuid', nullable: true },
    createdAt: { name: 'created_at', type: 'timestamptz', createDate: true },
  },
  relations: {
    project: { target: 'Project', type: 'many-to-one', joinColumn: { name: 'project_id' } },
    file: { target: 'File', type: 'many-to-one', joinColumn: { name: 'file_id' } },
    uploadedByUser: { target: 'User', type: 'many-to-one', joinColumn: { name: 'uploaded_by' } },
  },
});

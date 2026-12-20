-- Project documents uploaded by Admin (Main Quotation, Updated Quotation, Extra Work Doc) for Customer access.
CREATE TABLE project_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  doc_type text NOT NULL CHECK (doc_type IN ('MAIN_QUOTATION', 'UPDATED_QUOTATION', 'EXTRA_WORK_DOC', 'OTHER')),
  title text NOT NULL,
  notes text,
  file_id uuid NOT NULL REFERENCES files(id),
  uploaded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_project_documents_project ON project_documents (project_id, created_at DESC);

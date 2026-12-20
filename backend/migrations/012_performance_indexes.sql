-- Additive performance indexes for faster dashboard, bills, documents, and ledger queries.
CREATE INDEX IF NOT EXISTS idx_bills_project_category ON vendor_bills (project_id, lower(category), created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bill_reviews_clarification ON vendor_bill_reviews (bill_id, created_at DESC) WHERE action = 'REQUEST_CLARIFICATION';
CREATE INDEX IF NOT EXISTS idx_project_documents_type ON project_documents (project_id, doc_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);
CREATE INDEX IF NOT EXISTS idx_payments_project_created ON customer_payments (project_id, created_at);

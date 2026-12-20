-- Allow vendor bills to be saved without an uploaded image or PDF.
ALTER TABLE vendor_bill_versions ALTER COLUMN file_id DROP NOT NULL;

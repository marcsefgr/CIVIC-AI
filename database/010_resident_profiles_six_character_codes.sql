USE civicai_app;

ALTER TABLE resident_registry
  ADD COLUMN given_name VARCHAR(60) NOT NULL DEFAULT '' AFTER name,
  ADD COLUMN middle_name VARCHAR(60) NULL AFTER given_name,
  ADD COLUMN last_name VARCHAR(60) NOT NULL DEFAULT '' AFTER middle_name,
  ADD COLUMN date_of_birth DATE NULL AFTER last_name,
  ADD COLUMN sex VARCHAR(24) NULL AFTER date_of_birth,
  ADD COLUMN civil_status VARCHAR(24) NULL AFTER sex,
  ADD COLUMN contact_number VARCHAR(32) NULL AFTER civil_status,
  ADD COLUMN contact_email VARCHAR(190) NULL AFTER contact_number,
  ADD COLUMN purok VARCHAR(80) NOT NULL DEFAULT '' AFTER contact_email,
  ADD UNIQUE KEY uq_resident_identity_dob (name, date_of_birth),
  ADD UNIQUE KEY uq_resident_contact_email (contact_email),
  ADD INDEX idx_resident_registry_name_dob (last_name, given_name, date_of_birth);

ALTER TABLE resident_registration_codes
  ADD COLUMN code_ciphertext VARBINARY(64) NULL AFTER code_hash,
  ADD COLUMN code_nonce VARBINARY(12) NULL AFTER code_ciphertext,
  ADD COLUMN code_tag VARBINARY(16) NULL AFTER code_nonce;

-- Registration codes are issued by PHP so they can be encrypted with the
-- deployment secret while their one-way hashes remain suitable for validation.
DROP TRIGGER IF EXISTS resident_registry_issue_code;

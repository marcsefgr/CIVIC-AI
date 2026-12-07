USE civicai_app;

ALTER TABLE users
  ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER role;

ALTER TABLE reports
  ADD COLUMN is_synthetic TINYINT(1) NOT NULL DEFAULT 0 AFTER needs_verification;

CREATE TABLE IF NOT EXISTS resident_registry (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  permanent_address VARCHAR(255) NOT NULL,
  account_user_id INT UNSIGNED NULL UNIQUE,
  is_synthetic TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_resident_registry_account FOREIGN KEY (account_user_id)
    REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_resident_registry_name (name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS resident_registration_codes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  resident_id INT UNSIGNED NOT NULL UNIQUE,
  code_hash CHAR(64) NOT NULL UNIQUE,
  status ENUM('available','used','revoked') NOT NULL DEFAULT 'available',
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  issued_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_registration_code_resident FOREIGN KEY (resident_id)
    REFERENCES resident_registry(id) ON DELETE CASCADE,
  CONSTRAINT fk_registration_code_issuer FOREIGN KEY (issued_by)
    REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS resident_registry_audit (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  resident_id INT UNSIGNED NOT NULL,
  actor_user_id INT UNSIGNED NOT NULL,
  action VARCHAR(32) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_registry_audit_resident FOREIGN KEY (resident_id)
    REFERENCES resident_registry(id) ON DELETE CASCADE,
  CONSTRAINT fk_registry_audit_actor FOREIGN KEY (actor_user_id)
    REFERENCES users(id),
  INDEX idx_registry_audit_resident (resident_id, id)
) ENGINE=InnoDB;

DROP TRIGGER IF EXISTS resident_registry_issue_code;
CREATE TRIGGER resident_registry_issue_code
AFTER INSERT ON resident_registry FOR EACH ROW
INSERT INTO resident_registration_codes (resident_id, code_hash, expires_at)
VALUES (NEW.id, SHA2(RANDOM_BYTES(32), 256), DATE_ADD(NOW(), INTERVAL 7 DAY));

INSERT INTO resident_registry (name, permanent_address, account_user_id, created_at, updated_at)
SELECT u.name, COALESCE(u.permanent_address, ''), u.id, u.created_at, u.created_at
FROM users u
WHERE u.role = 'resident'
  AND NOT EXISTS (
    SELECT 1 FROM resident_registry rr WHERE rr.account_user_id = u.id
  );

UPDATE resident_registration_codes c
JOIN resident_registry rr ON rr.id = c.resident_id
SET c.status = 'used', c.used_at = COALESCE(c.used_at, NOW())
WHERE rr.account_user_id IS NOT NULL AND c.status = 'available';

CREATE TABLE IF NOT EXISTS assistance_requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  report_id INT UNSIGNED NOT NULL UNIQUE,
  user_id INT UNSIGNED NOT NULL,
  status ENUM('Pending Review','Under Assessment','For Barangay Assistance','Referred to Lupon','Referred to Appropriate Office','Awaiting Follow-up','Resolved','Closed') NOT NULL DEFAULT 'Pending Review',
  request_text VARCHAR(1000) NOT NULL,
  resident_update VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_assistance_report FOREIGN KEY (report_id)
    REFERENCES reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_assistance_resident FOREIGN KEY (user_id)
    REFERENCES users(id),
  INDEX idx_assistance_user (user_id, updated_at),
  INDEX idx_assistance_status (status, updated_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS assistance_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  assistance_id INT UNSIGNED NOT NULL,
  actor_user_id INT UNSIGNED NOT NULL,
  visibility ENUM('resident','internal') NOT NULL,
  event_type VARCHAR(32) NOT NULL,
  message VARCHAR(1000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_assistance_event_request FOREIGN KEY (assistance_id)
    REFERENCES assistance_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_assistance_event_actor FOREIGN KEY (actor_user_id)
    REFERENCES users(id),
  INDEX idx_assistance_event_request (assistance_id, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS assistance_referrals (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  assistance_id INT UNSIGNED NOT NULL,
  referral_type ENUM('lupon','office') NOT NULL,
  destination VARCHAR(190) NOT NULL,
  referred_at DATE NOT NULL,
  responsible_user_id INT UNSIGNED NOT NULL,
  follow_up_status VARCHAR(120) NOT NULL DEFAULT 'Awaiting Follow-up',
  outcome VARCHAR(1000) NULL,
  internal_notes VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_referral_assistance FOREIGN KEY (assistance_id)
    REFERENCES assistance_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_referral_responsible FOREIGN KEY (responsible_user_id)
    REFERENCES users(id),
  INDEX idx_assistance_referral_request (assistance_id, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  event_key VARCHAR(190) NOT NULL UNIQUE,
  report_id INT UNSIGNED NULL,
  assistance_id INT UNSIGNED NULL,
  title VARCHAR(120) NOT NULL,
  message VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at DATETIME NULL,
  CONSTRAINT fk_notification_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_notification_report FOREIGN KEY (report_id)
    REFERENCES reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_notification_assistance FOREIGN KEY (assistance_id)
    REFERENCES assistance_requests(id) ON DELETE CASCADE,
  INDEX idx_notification_inbox (user_id, read_at, created_at)
) ENGINE=InnoDB;

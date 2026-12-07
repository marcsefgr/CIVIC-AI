USE civicai_app;

-- Assistance data has been backed up outside the project before this migration.
-- Only Assistance-linked notifications are removed; report notifications remain.
DELETE FROM notifications WHERE assistance_id IS NOT NULL;

ALTER TABLE notifications
  DROP FOREIGN KEY fk_notification_assistance,
  DROP COLUMN assistance_id;

DROP TABLE assistance_referrals;
DROP TABLE assistance_events;
DROP TABLE assistance_requests;

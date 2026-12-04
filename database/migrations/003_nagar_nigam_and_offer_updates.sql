-- Migration 003: Add Nagar Nigam Name on candidates and terms_confirmed on offers
-- Non-destructive migration: preserves all existing MySQL records and QR URLs.

SET @col_exists_nagar := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'candidates'
    AND COLUMN_NAME = 'nagar_nigam_name'
);

SET @sql_add_nagar := IF(
  @col_exists_nagar = 0,
  'ALTER TABLE candidates ADD COLUMN nagar_nigam_name VARCHAR(160) NOT NULL DEFAULT '''' AFTER ward_number',
  'SELECT 1'
);
PREPARE stmt_nagar FROM @sql_add_nagar;
EXECUTE stmt_nagar;
DEALLOCATE PREPARE stmt_nagar;

UPDATE candidates
SET nagar_nigam_name = city_name
WHERE nagar_nigam_name = '' AND city_name <> '';

SET @col_exists_terms := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'offers'
    AND COLUMN_NAME = 'terms_confirmed'
);

SET @sql_add_terms := IF(
  @col_exists_terms = 0,
  'ALTER TABLE offers ADD COLUMN terms_confirmed TINYINT(1) NOT NULL DEFAULT 1 AFTER max_claims',
  'SELECT 1'
);
PREPARE stmt_terms FROM @sql_add_terms;
EXECUTE stmt_terms;
DEALLOCATE PREPARE stmt_terms;

INSERT IGNORE INTO schema_migrations (version) VALUES ('003_nagar_nigam_and_offer_updates');

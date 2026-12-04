-- Migration 004: Add Political Party field on candidates
-- Non-destructive migration: preserves all existing MySQL records and leaves existing party NULL.

SET @col_exists_party := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'candidates'
    AND COLUMN_NAME = 'political_party'
);

SET @sql_add_party := IF(
  @col_exists_party = 0,
  'ALTER TABLE candidates ADD COLUMN political_party VARCHAR(160) NULL DEFAULT NULL AFTER nagar_nigam_name',
  'SELECT 1'
);
PREPARE stmt_party FROM @sql_add_party;
EXECUTE stmt_party;
DEALLOCATE PREPARE stmt_party;

INSERT IGNORE INTO schema_migrations (version) VALUES ('004_candidate_political_party');

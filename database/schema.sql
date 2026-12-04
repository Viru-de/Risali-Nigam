-- Klyia Scan & Connect — Complete MySQL 8 InnoDB Schema
-- Developed by Klyia Technology
-- Safe to import on production: uses CREATE TABLE IF NOT EXISTS and never drops existing data.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 1;

CREATE TABLE IF NOT EXISTS admin_users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(190) NOT NULL,
  name VARCHAR(120) NOT NULL DEFAULT 'Klyia Super Admin',
  password_hash VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admin_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS candidates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(160) NOT NULL,
  slug VARCHAR(180) NOT NULL,
  ward_number VARCHAR(64) NOT NULL,
  nagar_nigam_name VARCHAR(160) NOT NULL DEFAULT '',
  political_party VARCHAR(160) NULL DEFAULT NULL,
  city_name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL,
  photo_path VARCHAR(255) NULL,
  video_path VARCHAR(255) NULL,
  video_duration_sec DECIMAL(6,2) NULL,
  video_size_bytes BIGINT UNSIGNED NULL,
  video_mime VARCHAR(80) NULL,
  public_phone VARCHAR(24) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_candidate_slug (slug),
  KEY idx_candidate_ward_city (ward_number, city_name),
  KEY idx_candidate_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS campaigns (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  candidate_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL DEFAULT '2026-12-23',
  status ENUM('active', 'paused', 'ended') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_campaign_candidate (candidate_id),
  KEY idx_campaign_dates (start_date, end_date, status),
  CONSTRAINT fk_campaigns_candidate FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS qr_codes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  qr_uid VARCHAR(64) NOT NULL,
  candidate_id BIGINT UNSIGNED NOT NULL,
  campaign_id BIGINT UNSIGNED NOT NULL,
  target_slug VARCHAR(180) NOT NULL,
  public_url VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_qr_uid (qr_uid),
  UNIQUE KEY uq_qr_candidate (candidate_id),
  UNIQUE KEY uq_qr_target_slug (target_slug),
  KEY idx_qr_campaign (campaign_id),
  CONSTRAINT fk_qr_candidate FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_qr_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS merchant_shops (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_name VARCHAR(160) NOT NULL,
  shop_address VARCHAR(255) NOT NULL,
  contact_phone VARCHAR(24) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_merchant_shop_name (shop_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS offers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id BIGINT UNSIGNED NOT NULL,
  candidate_id BIGINT UNSIGNED NOT NULL,
  merchant_shop_id BIGINT UNSIGNED NOT NULL,
  product_name VARCHAR(160) NULL,
  discount_type ENUM('percentage', 'fixed') NOT NULL DEFAULT 'percentage',
  discount_value DECIMAL(10,2) NOT NULL,
  is_direct_shop_visit TINYINT(1) NOT NULL DEFAULT 0,
  terms TEXT NULL,
  validity_text VARCHAR(160) NULL,
  max_claims INT UNSIGNED NOT NULL DEFAULT 500,
  terms_confirmed TINYINT(1) NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_offers_campaign_active (campaign_id, is_active),
  KEY idx_offers_candidate (candidate_id),
  KEY idx_offers_shop (merchant_shop_id),
  CONSTRAINT fk_offers_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_offers_candidate FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_offers_shop FOREIGN KEY (merchant_shop_id) REFERENCES merchant_shops (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS scan_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  qr_code_id BIGINT UNSIGNED NOT NULL,
  campaign_id BIGINT UNSIGNED NOT NULL,
  candidate_id BIGINT UNSIGNED NOT NULL,
  ward_number VARCHAR(64) NOT NULL,
  visitor_hash CHAR(64) NOT NULL,
  user_agent VARCHAR(255) NULL,
  device_type VARCHAR(32) NOT NULL DEFAULT 'mobile',
  scanned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_scan_candidate_time (candidate_id, scanned_at),
  KEY idx_scan_campaign_visitor (campaign_id, visitor_hash),
  KEY idx_scan_qr (qr_code_id),
  CONSTRAINT fk_scan_qr FOREIGN KEY (qr_code_id) REFERENCES qr_codes (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_scan_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_scan_candidate FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS coupon_claims (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id BIGINT UNSIGNED NOT NULL,
  candidate_id BIGINT UNSIGNED NOT NULL,
  offer_id BIGINT UNSIGNED NOT NULL,
  ward_number VARCHAR(64) NOT NULL,
  mobile_number VARCHAR(15) NOT NULL,
  consent_given TINYINT(1) NOT NULL DEFAULT 1,
  claimed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_claim_campaign_mobile (campaign_id, mobile_number),
  KEY idx_claim_candidate (candidate_id, claimed_at),
  KEY idx_claim_offer (offer_id),
  CONSTRAINT fk_claim_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_claim_candidate FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_claim_offer FOREIGN KEY (offer_id) REFERENCES offers (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS coupons (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  coupon_code VARCHAR(32) NOT NULL,
  claim_id BIGINT UNSIGNED NOT NULL,
  offer_id BIGINT UNSIGNED NOT NULL,
  campaign_id BIGINT UNSIGNED NOT NULL,
  candidate_id BIGINT UNSIGNED NOT NULL,
  status ENUM('issued', 'redeemed', 'expired') NOT NULL DEFAULT 'issued',
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  redeemed_at DATETIME NULL,
  redeemed_by_admin_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_coupon_code (coupon_code),
  UNIQUE KEY uq_coupon_claim (claim_id),
  KEY idx_coupon_campaign_status (campaign_id, status),
  KEY idx_coupon_candidate_status (candidate_id, status),
  CONSTRAINT fk_coupon_claim FOREIGN KEY (claim_id) REFERENCES coupon_claims (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_coupon_offer FOREIGN KEY (offer_id) REFERENCES offers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_coupon_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_coupon_candidate FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_coupon_admin FOREIGN KEY (redeemed_by_admin_id) REFERENCES admin_users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  admin_user_id BIGINT UNSIGNED NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(64) NULL,
  details_json TEXT NULL,
  ip_address VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_audit_created (created_at),
  KEY idx_audit_admin (admin_user_id),
  CONSTRAINT fk_audit_admin FOREIGN KEY (admin_user_id) REFERENCES admin_users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

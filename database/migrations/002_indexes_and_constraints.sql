-- Migration 002: Reporting & Lookup Indexes for MySQL 8

CREATE INDEX idx_m2_candidate_ward_city ON candidates (ward_number, city_name);
CREATE INDEX idx_m2_campaign_dates ON campaigns (start_date, end_date, status);
CREATE INDEX idx_m2_offers_campaign_active ON offers (campaign_id, is_active);
CREATE INDEX idx_m2_scan_candidate_time ON scan_events (candidate_id, scanned_at);
CREATE INDEX idx_m2_scan_campaign_visitor ON scan_events (campaign_id, visitor_hash);
CREATE INDEX idx_m2_claim_candidate_time ON coupon_claims (candidate_id, claimed_at);
CREATE INDEX idx_m2_coupon_campaign_status ON coupons (campaign_id, status);
CREATE INDEX idx_m2_audit_created ON audit_logs (created_at);

INSERT IGNORE INTO schema_migrations (version) VALUES ('002_indexes_and_constraints');

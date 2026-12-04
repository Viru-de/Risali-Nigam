export type CampaignEffectiveStatus = 'active' | 'paused' | 'scheduled' | 'expired' | 'ended';

export interface AdminUser {
  id: number;
  email: string;
  name: string;
}

export interface AuthStatus {
  envManaged: boolean;
  needsBootstrap: boolean;
  istDate: string;
  istTime: string;
  dialect: 'mysql' | 'sqlite';
}

export interface OverviewMetrics {
  totalCandidates: number;
  activeCampaigns: number;
  totalScans: number;
  uniqueVisits: number;
  totalClaims: number;
  totalRedeemed: number;
  expiredCampaigns: number;
}

export interface CandidateRecord {
  id: number;
  full_name: string;
  slug: string;
  ward_number: string;
  nagar_nigam_name: string;
  political_party: string | null;
  city_name: string;
  description: string;
  photo_path: string | null;
  video_path: string | null;
  video_duration_sec: number | null;
  video_size_bytes: number | null;
  video_mime: string | null;
  public_phone: string | null;
  is_active: boolean;
  created_at: string;
  campaign_id: number;
  campaign_title: string;
  start_date: string;
  end_date: string;
  campaign_status: 'active' | 'paused' | 'ended';
  effective_status: CampaignEffectiveStatus;
  is_expired: boolean;
  qr_id: number;
  qr_uid: string;
  public_url: string;
  stable_path: string;
  resolved_public_url: string;
  scan_count: number;
  unique_visits: number;
  claim_count: number;
  redeem_count: number;
  active_offers: number;
  total_offers: number;
}

export interface OfferRecord {
  id: number;
  campaign_id: number;
  candidate_id: number;
  merchant_shop_id: number;
  product_name: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  is_direct_shop_visit: boolean;
  terms: string | null;
  validity_text: string | null;
  max_claims: number;
  terms_confirmed: boolean;
  is_active: boolean;
  created_at: string;
  shop_name: string;
  shop_address: string;
  contact_phone: string | null;
  candidate_name: string;
  ward_number: string;
  nagar_nigam_name: string;
  city_name: string;
  end_date: string;
  claimed_count: number;
}

export interface ClaimRecord {
  id: number;
  coupon_code: string;
  status: 'issued' | 'redeemed' | 'expired';
  issued_at: string;
  redeemed_at: string | null;
  mobile_number: string;
  ward_number: string;
  claimed_at: string;
  candidate_id: number;
  candidate_name: string;
  nagar_nigam_name: string;
  city_name: string;
  qr_uid: string;
  merchant_shop_id: number;
  shop_name: string;
  shop_address: string;
  product_name: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  is_direct_shop_visit: boolean;
}

export interface CandidateReportRow {
  candidate_id: number;
  full_name: string;
  ward_number: string;
  nagar_nigam_name: string;
  city_name: string;
  slug: string;
  qr_uid: string;
  start_date: string;
  end_date: string;
  effective_status: CampaignEffectiveStatus;
  scan_count: number;
  unique_visits: number;
  claim_count: number;
  redemption_count: number;
}

export interface ScanEventRow {
  id: number;
  candidate_id: number;
  candidate_name: string;
  ward_number: string;
  nagar_nigam_name: string;
  city_name: string;
  qr_uid: string;
  device_type: string;
  scanned_at: string;
}

export interface AuditLogRow {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details_json: string | null;
  ip_address: string | null;
  created_at: string;
  admin_email: string | null;
}

export interface PublicOffer {
  id: number;
  shop_name: string;
  shop_address: string;
  product_name: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  is_direct_shop_visit: boolean;
  terms: string | null;
  validity_text: string | null;
  max_claims: number;
  remaining_claims: number;
  sold_out: boolean;
}

export interface PublicCampaignPayload {
  status: 'active' | 'expired' | 'paused' | 'scheduled';
  message?: string;
  istDate?: string;
  candidate: {
    candidate_id?: number;
    full_name: string;
    slug?: string;
    ward_number: string;
    nagar_nigam_name: string;
    political_party?: string | null;
    city_name: string;
    description?: string;
    photo_path?: string | null;
    video_path?: string | null;
    video_duration_sec?: number | null;
    public_phone?: string | null;
    start_date?: string;
    end_date?: string;
    qr_uid?: string;
  };
  offers: PublicOffer[];
}

export interface IssuedCouponPass {
  coupon_code: string;
  status: string;
  issued_at: string;
  shop_name: string;
  shop_address: string;
  product_name: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  is_direct_shop_visit: boolean;
  terms: string | null;
  validity_text: string | null;
  candidate_name: string;
  ward_number: string;
  nagar_nigam_name: string;
  city_name: string;
  end_date: string;
}

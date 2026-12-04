import type {
  AdminUser,
  AuditLogRow,
  AuthStatus,
  CandidateRecord,
  CandidateReportRow,
  ClaimRecord,
  IssuedCouponPass,
  OfferRecord,
  OverviewMetrics,
  PublicCampaignPayload,
  ScanEventRow,
} from './types';

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(res.statusText || 'Invalid server response');
  }
  if (!res.ok) {
    throw new Error(String(data.error || `Request failed (${res.status})`));
  }
  return data as T;
}

function authHeaders(token: string, json = true): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (json) headers['Content-Type'] = 'application/json';
  return headers;
}

export const api = {
  // Auth
  async getAuthStatus(): Promise<AuthStatus> {
    const res = await fetch('/api/admin/auth-status');
    return parseJsonResponse<AuthStatus>(res);
  },
  async bootstrapAdmin(payload: {
    email: string;
    name: string;
    password: string;
  }): Promise<{ token: string; admin: AdminUser }> {
    const res = await fetch('/api/admin/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonResponse(res);
  },
  async loginAdmin(payload: {
    email: string;
    password: string;
  }): Promise<{ token: string; admin: AdminUser }> {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonResponse(res);
  },
  async changePassword(token: string, currentPassword: string, newPassword: string): Promise<void> {
    const res = await fetch('/api/admin/change-password', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    await parseJsonResponse(res);
  },

  // Overview
  async getOverview(token: string): Promise<{
    metrics: OverviewMetrics;
    recentScans: Array<{
      id: number;
      candidate_name: string;
      ward_number: string;
      nagar_nigam_name: string;
      city_name: string;
      device_type: string;
      scanned_at: string;
    }>;
    recentClaims: Array<{
      id: number;
      coupon_code: string;
      status: string;
      candidate_name: string;
      ward_number: string;
      shop_name: string;
      masked_mobile: string;
      claimed_at: string;
    }>;
    istDate: string;
    istTime: string;
  }> {
    const res = await fetch('/api/admin/overview', { headers: authHeaders(token, false) });
    return parseJsonResponse(res);
  },

  // Candidates
  async getCandidates(token: string): Promise<{ candidates: CandidateRecord[] }> {
    const res = await fetch('/api/admin/candidates', { headers: authHeaders(token, false) });
    return parseJsonResponse(res);
  },
  async createCandidate(token: string, formData: FormData): Promise<{
    candidateId: number;
    qrUid: string;
    slug: string;
    publicUrl: string;
  }> {
    const res = await fetch('/api/admin/candidates', {
      method: 'POST',
      headers: authHeaders(token, false),
      body: formData,
    });
    return parseJsonResponse(res);
  },
  async updateCandidate(token: string, id: number, formData: FormData): Promise<void> {
    const res = await fetch(`/api/admin/candidates/${id}`, {
      method: 'PUT',
      headers: authHeaders(token, false),
      body: formData,
    });
    await parseJsonResponse(res);
  },
  async setCandidateStatus(
    token: string,
    id: number,
    status: 'active' | 'paused' | 'ended'
  ): Promise<void> {
    const res = await fetch(`/api/admin/candidates/${id}/status`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({ status }),
    });
    await parseJsonResponse(res);
  },
  async optimizeVideo(token: string, candidateId: number): Promise<{
    video_path: string;
    video_size_bytes: number;
    video_duration_sec: number | null;
  }> {
    const res = await fetch(`/api/admin/videos/${candidateId}/optimize`, {
      method: 'POST',
      headers: authHeaders(token, false),
    });
    return parseJsonResponse(res);
  },

  // QR
  async getQrPreview(
    token: string,
    candidateId: number
  ): Promise<{ qrUid: string; publicUrl: string; dataUrl: string }> {
    const res = await fetch(`/api/admin/qr/${candidateId}/data-url`, {
      headers: authHeaders(token, false),
    });
    return parseJsonResponse(res);
  },
  async downloadQrPng(token: string, candidateId: number, slug: string): Promise<void> {
    const res = await fetch(`/api/admin/qr/${candidateId}/download`, {
      headers: authHeaders(token, false),
    });
    if (!res.ok) throw new Error('Failed to download QR PNG');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `klyia-qr-${slug}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  // Offers
  async getOffers(token: string, candidateId?: number): Promise<{ offers: OfferRecord[] }> {
    const q = candidateId ? `?candidateId=${candidateId}` : '';
    const res = await fetch(`/api/admin/offers${q}`, { headers: authHeaders(token, false) });
    return parseJsonResponse(res);
  },
  async createOffer(
    token: string,
    payload: {
      candidate_id: number;
      shop_name: string;
      shop_address: string;
      contact_phone?: string;
      product_name?: string;
      discount_type: 'percentage' | 'fixed';
      discount_value: number;
      is_direct_shop_visit: boolean;
      terms?: string;
      validity_text?: string;
      max_claims: number;
      terms_confirmed: boolean;
      is_active: boolean;
    }
  ): Promise<void> {
    const res = await fetch('/api/admin/offers', {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify(payload),
    });
    await parseJsonResponse(res);
  },
  async updateOffer(
    token: string,
    id: number,
    payload: {
      candidate_id: number;
      shop_name: string;
      shop_address: string;
      contact_phone?: string;
      product_name?: string;
      discount_type: 'percentage' | 'fixed';
      discount_value: number;
      is_direct_shop_visit: boolean;
      terms?: string;
      validity_text?: string;
      max_claims: number;
      terms_confirmed: boolean;
      is_active: boolean;
    }
  ): Promise<void> {
    const res = await fetch(`/api/admin/offers/${id}`, {
      method: 'PUT',
      headers: authHeaders(token),
      body: JSON.stringify(payload),
    });
    await parseJsonResponse(res);
  },
  async toggleOffer(token: string, id: number): Promise<void> {
    const res = await fetch(`/api/admin/offers/${id}/toggle`, {
      method: 'PATCH',
      headers: authHeaders(token, false),
    });
    await parseJsonResponse(res);
  },

  // Claims & Redemption
  async getClaims(
    token: string,
    filters?: {
      candidateId?: number;
      merchantShopId?: number;
      dateFrom?: string;
      dateTo?: string;
      status?: string;
      search?: string;
    }
  ): Promise<{ claims: ClaimRecord[]; merchants: Array<{ id: number; shop_name: string }> }> {
    const params = new URLSearchParams();
    if (filters?.candidateId) params.set('candidateId', String(filters.candidateId));
    if (filters?.merchantShopId) params.set('merchantShopId', String(filters.merchantShopId));
    if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
    if (filters?.dateTo) params.set('dateTo', filters.dateTo);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.search) params.set('search', filters.search);
    const q = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`/api/admin/claims${q}`, { headers: authHeaders(token, false) });
    return parseJsonResponse(res);
  },
  async lookupCoupon(
    token: string,
    code: string
  ): Promise<{
    coupon: {
      id: number;
      coupon_code: string;
      status: 'issued' | 'redeemed' | 'expired';
      issued_at: string;
      redeemed_at: string | null;
      mobile_number: string;
      ward_number: string;
      candidate_id: number;
      candidate_name: string;
      nagar_nigam_name: string;
      city_name: string;
      end_date: string;
      shop_name: string;
      shop_address: string;
      product_name: string | null;
      discount_type: 'percentage' | 'fixed';
      discount_value: number;
      is_direct_shop_visit: number;
      terms: string | null;
      validity_text: string | null;
    };
  }> {
    const res = await fetch(`/api/admin/coupons/lookup?code=${encodeURIComponent(code)}`, {
      headers: authHeaders(token, false),
    });
    return parseJsonResponse(res);
  },
  async redeemCoupon(token: string, code: string): Promise<{ status: string; redeemed_at: string }> {
    const res = await fetch(`/api/admin/coupons/${encodeURIComponent(code)}/redeem`, {
      method: 'POST',
      headers: authHeaders(token, false),
    });
    return parseJsonResponse(res);
  },

  // Reports, Audit, Backup
  async getCandidateReports(token: string): Promise<{ report: CandidateReportRow[] }> {
    const res = await fetch('/api/admin/reports/candidates', {
      headers: authHeaders(token, false),
    });
    return parseJsonResponse(res);
  },
  async getScanReports(token: string, candidateId?: number): Promise<{ scans: ScanEventRow[] }> {
    const q = candidateId ? `?candidateId=${candidateId}` : '';
    const res = await fetch(`/api/admin/reports/scans${q}`, { headers: authHeaders(token, false) });
    return parseJsonResponse(res);
  },
  async getAuditLogs(token: string): Promise<{ logs: AuditLogRow[] }> {
    const res = await fetch('/api/admin/audit-logs', { headers: authHeaders(token, false) });
    return parseJsonResponse(res);
  },
  async downloadBackup(token: string): Promise<void> {
    const res = await fetch('/api/admin/backup', { headers: authHeaders(token, false) });
    if (!res.ok) throw new Error('Backup export failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `klyia-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  // Public Visitor Endpoints
  async getPublicCampaign(slug: string): Promise<PublicCampaignPayload> {
    const res = await fetch(`/api/public/p/${encodeURIComponent(slug)}`);
    return parseJsonResponse(res);
  },
  async recordPublicScan(slug: string): Promise<void> {
    await fetch(`/api/public/p/${encodeURIComponent(slug)}/scan`, { method: 'POST' });
  },
  async claimPublicCoupon(
    slug: string,
    payload: { offer_id: number; mobile_number: string; consent_given: boolean }
  ): Promise<{ alreadyClaimed: boolean; coupon: IssuedCouponPass }> {
    const res = await fetch(`/api/public/p/${encodeURIComponent(slug)}/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonResponse(res);
  },
};

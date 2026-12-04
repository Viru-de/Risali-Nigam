import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Film,
  LayoutDashboard,
  LogOut,
  Menu,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  QrCode,
  Search,
  Settings,
  Shield,
  Store,
  Tag,
  TicketCheck,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AdminUser,
  AuditLogRow,
  AuthStatus,
  CandidateRecord,
  CandidateReportRow,
  ClaimRecord,
  OfferRecord,
  OverviewMetrics,
  ScanEventRow,
} from '../types';
import { CandidateModal, OfferModal } from './AdminModals';
import { PosterPrintModal } from './PosterPrintModal';

type AdminModule =
  | 'overview'
  | 'candidates'
  | 'videos'
  | 'qrcodes'
  | 'offers'
  | 'claims'
  | 'redemption'
  | 'scans'
  | 'candidate-reports'
  | 'campaigns'
  | 'settings';

const NAV_ITEMS: Array<{ id: AdminModule; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Dashboard Overview', icon: LayoutDashboard },
  { id: 'candidates', label: 'Candidate Profiles', icon: Users },
  { id: 'videos', label: 'Video Management', icon: Film },
  { id: 'qrcodes', label: 'QR Code Management', icon: QrCode },
  { id: 'offers', label: 'Merchant & Shop Offers', icon: Store },
  { id: 'claims', label: 'Coupon Customers / Mobile Numbers', icon: Tag },
  { id: 'redemption', label: 'Coupon Redemption', icon: TicketCheck },
  { id: 'scans', label: 'Scan Reports', icon: Activity },
  { id: 'candidate-reports', label: 'Candidate-Wise Reports', icon: BarChart3 },
  { id: 'campaigns', label: 'Campaign Status', icon: Shield },
  { id: 'settings', label: 'Admin Settings', icon: Settings },
];

interface AdminDashboardProps {
  token: string;
  admin: AdminUser;
  authStatus: AuthStatus;
  onLogout: () => void;
  onNavigateVisitor: (slug: string) => void;
}

function StatusLabel({ status }: { status: string }) {
  const map: Record<string, { text: string; color: string }> = {
    active: { text: 'Active', color: 'text-emerald-700' },
    issued: { text: 'Issued', color: 'text-blue-700' },
    redeemed: { text: 'Redeemed', color: 'text-emerald-700' },
    paused: { text: 'Paused', color: 'text-amber-700' },
    scheduled: { text: 'Scheduled', color: 'text-slate-700' },
    expired: { text: 'Expired', color: 'text-red-700' },
    ended: { text: 'Ended', color: 'text-red-700' },
  };
  const info = map[status] || { text: status, color: 'text-slate-700' };
  return <span className={`text-xs font-semibold ${info.color}`}>{info.text}</span>;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (v: string | number) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function AdminDashboard({
  token,
  admin,
  authStatus,
  onLogout,
  onNavigateVisitor,
}: AdminDashboardProps) {
  const [activeModule, setActiveModule] = useState<AdminModule>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<OverviewMetrics>({
    totalCandidates: 0,
    activeCampaigns: 0,
    totalScans: 0,
    uniqueVisits: 0,
    totalClaims: 0,
    totalRedeemed: 0,
    expiredCampaigns: 0,
  });
  const [recentScans, setRecentScans] = useState<
    Array<{
      id: number;
      candidate_name: string;
      ward_number: string;
      nagar_nigam_name: string;
      city_name: string;
      device_type: string;
      scanned_at: string;
    }>
  >([]);
  const [recentClaims, setRecentClaims] = useState<
    Array<{
      id: number;
      coupon_code: string;
      status: string;
      candidate_name: string;
      ward_number: string;
      shop_name: string;
      masked_mobile: string;
      claimed_at: string;
    }>
  >([]);

  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [offers, setOffers] = useState<OfferRecord[]>([]);
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [claimMerchants, setClaimMerchants] = useState<Array<{ id: number; shop_name: string }>>([]);
  const [candidateReports, setCandidateReports] = useState<CandidateReportRow[]>([]);
  const [scanEvents, setScanEvents] = useState<ScanEventRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [qrPreviews, setQrPreviews] = useState<Record<number, { dataUrl: string; publicUrl: string }>>({});

  // Modals & Filters
  const [candidateModalOpen, setCandidateModalOpen] = useState(false);
  const [editingCandidate, setEditingCandidate] = useState<CandidateRecord | null>(null);
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<OfferRecord | null>(null);
  const [posterCandidate, setPosterCandidate] = useState<CandidateRecord | null>(null);

  const [candidateSearch, setCandidateSearch] = useState('');
  const [offerCandidateFilter, setOfferCandidateFilter] = useState<number | ''>('');
  const [claimsCandidateFilter, setClaimsCandidateFilter] = useState<number | ''>('');
  const [claimsMerchantFilter, setClaimsMerchantFilter] = useState<number | ''>('');
  const [claimsDateFrom, setClaimsDateFrom] = useState('');
  const [claimsDateTo, setClaimsDateTo] = useState('');
  const [claimsStatusFilter, setClaimsStatusFilter] = useState<string>('');
  const [claimsSearch, setClaimsSearch] = useState('');
  const [scansCandidateFilter, setScansCandidateFilter] = useState<number | ''>('');

  // Redemption Desk
  const [lookupCode, setLookupCode] = useState('');
  const [lookupResult, setLookupResult] = useState<Awaited<
    ReturnType<typeof api.lookupCoupon>
  >['coupon'] | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [redeeming, setRedeeming] = useState(false);

  // Settings password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [optimizingId, setOptimizingId] = useState<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  const refreshCoreData = useCallback(async () => {
    setBannerError(null);
    try {
      const [ov, candRes, offRes, repRes] = await Promise.all([
        api.getOverview(token),
        api.getCandidates(token),
        api.getOffers(token),
        api.getCandidateReports(token),
      ]);
      setMetrics(ov.metrics);
      setRecentScans(ov.recentScans);
      setRecentClaims(ov.recentClaims);
      setCandidates(candRes.candidates);
      setOffers(offRes.offers);
      setCandidateReports(repRes.report);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refreshCoreData();
  }, [refreshCoreData]);

  useEffect(() => {
    if (activeModule === 'qrcodes' && candidates.length > 0) {
      candidates.forEach((c) => {
        if (!qrPreviews[c.id]) {
          void api
            .getQrPreview(token, c.id)
            .then((res) => {
              setQrPreviews((prev) => ({
                ...prev,
                [c.id]: { dataUrl: res.dataUrl, publicUrl: res.publicUrl },
              }));
            })
            .catch(() => {});
        }
      });
    }
  }, [activeModule, candidates, qrPreviews, token]);

  const loadClaims = useCallback(async () => {
    try {
      const res = await api.getClaims(token, {
        candidateId: claimsCandidateFilter ? Number(claimsCandidateFilter) : undefined,
        merchantShopId: claimsMerchantFilter ? Number(claimsMerchantFilter) : undefined,
        dateFrom: claimsDateFrom || undefined,
        dateTo: claimsDateTo || undefined,
        status: claimsStatusFilter || undefined,
        search: claimsSearch.trim() || undefined,
      });
      setClaims(res.claims);
      setClaimMerchants(res.merchants || []);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load coupon customers.');
    }
  }, [
    token,
    claimsCandidateFilter,
    claimsMerchantFilter,
    claimsDateFrom,
    claimsDateTo,
    claimsStatusFilter,
    claimsSearch,
  ]);

  useEffect(() => {
    if (activeModule === 'claims') {
      void loadClaims();
    }
  }, [activeModule, loadClaims]);

  const loadScans = useCallback(async () => {
    try {
      const res = await api.getScanReports(
        token,
        scansCandidateFilter ? Number(scansCandidateFilter) : undefined
      );
      setScanEvents(res.scans);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load scan events.');
    }
  }, [token, scansCandidateFilter]);

  useEffect(() => {
    if (activeModule === 'scans') {
      void loadScans();
    }
  }, [activeModule, loadScans]);

  useEffect(() => {
    if (activeModule === 'settings') {
      void api
        .getAuditLogs(token)
        .then((res) => setAuditLogs(res.logs))
        .catch(() => {});
    }
  }, [activeModule, token]);

  const filteredCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.ward_number.toLowerCase().includes(q) ||
        (c.nagar_nigam_name || '').toLowerCase().includes(q) ||
        (c.political_party || '').toLowerCase().includes(q) ||
        c.city_name.toLowerCase().includes(q) ||
        c.qr_uid.toLowerCase().includes(q)
    );
  }, [candidates, candidateSearch]);

  const filteredOffers = useMemo(() => {
    if (!offerCandidateFilter) return offers;
    return offers.filter((o) => o.candidate_id === Number(offerCandidateFilter));
  }, [offers, offerCandidateFilter]);

  async function handleCopyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      showToast('Permanent QR URL copied to clipboard.');
    } catch {
      showToast('Copy failed — please select and copy the URL.');
    }
  }

  async function handleToggleCandidateStatus(cand: CandidateRecord, target: 'active' | 'paused' | 'ended') {
    try {
      await api.setCandidateStatus(token, cand.id, target);
      showToast(`Campaign status updated to ${target}.`);
      await refreshCoreData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Status update failed.');
    }
  }

  async function handleOptimizeVideo(candidateId: number) {
    setOptimizingId(candidateId);
    try {
      const res = await api.optimizeVideo(token, candidateId);
      showToast(
        `Video optimized to MP4 (${(res.video_size_bytes / (1024 * 1024)).toFixed(1)} MB).`
      );
      await refreshCoreData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Video optimization failed.');
    } finally {
      setOptimizingId(null);
    }
  }

  async function handleLookupCoupon(e?: React.FormEvent, codeOverride?: string) {
    if (e) e.preventDefault();
    const targetCode = (codeOverride ?? lookupCode).trim().toUpperCase();
    if (!targetCode) return;
    setLookupError(null);
    setLookupResult(null);
    try {
      const res = await api.lookupCoupon(token, targetCode);
      setLookupResult(res.coupon);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Coupon not found.');
    }
  }

  async function handleRedeemCoupon(code: string) {
    setRedeeming(true);
    setLookupError(null);
    try {
      await api.redeemCoupon(token, code);
      showToast(`Coupon ${code} marked as redeemed.`);
      await refreshCoreData();
      if (activeModule === 'claims') await loadClaims();
      if (lookupResult?.coupon_code === code) {
        const refreshed = await api.lookupCoupon(token, code);
        setLookupResult(refreshed.coupon);
      }
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Failed to redeem coupon.');
    } finally {
      setRedeeming(false);
    }
  }

  async function handlePasswordUpdate(e: React.FormEvent) {
    e.preventDefault();
    setPasswordStatus(null);
    try {
      await api.changePassword(token, currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setPasswordStatus('Admin password updated successfully.');
    } catch (err) {
      setPasswordStatus(err instanceof Error ? err.message : 'Failed to update password.');
    }
  }

  const currentModuleTitle = NAV_ITEMS.find((n) => n.id === activeModule)?.label || 'Overview';

  return (
    <>
      <div
        className={
          posterCandidate
            ? 'min-h-screen bg-slate-50 text-slate-900 flex no-print'
            : 'min-h-screen bg-slate-50 text-slate-900 flex'
        }
      >
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-base tracking-tight text-slate-900 whitespace-nowrap">
            Klyia Scan &amp; Connect
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200">
          <div className="text-xs font-medium text-slate-900 truncate">{admin.name}</div>
          <div className="text-xs text-slate-500 truncate">{admin.email}</div>
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="px-4 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="font-display font-bold text-base text-slate-900">
                Klyia Scan &amp; Connect
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="w-10 h-10 flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={onLogout}
                className="w-full h-10 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden w-10 h-10 -ml-2 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-xs text-slate-500 truncate">
                Super Admin Console · {authStatus.istDate} IST
              </div>
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                {currentModuleTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeModule === 'offers' ? (
              <button
                type="button"
                disabled={candidates.length === 0}
                onClick={() => {
                  setEditingOffer(null);
                  setOfferModalOpen(true);
                }}
                className="h-10 px-4 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 disabled:opacity-50 flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Merchant Offer</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setEditingCandidate(null);
                  setCandidateModalOpen(true);
                }}
                className="h-10 px-4 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>New Candidate</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {toastMessage && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between">
              <span>{toastMessage}</span>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                className="text-emerald-700 hover:text-emerald-900 ml-4"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {bannerError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between">
              <span>{bannerError}</span>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                className="text-red-600 hover:text-red-900 ml-4"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <>
              {/* 1. DASHBOARD OVERVIEW */}
              {activeModule === 'overview' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                    {[
                      { label: 'Total Candidates', value: metrics.totalCandidates },
                      { label: 'Active Campaigns', value: metrics.activeCampaigns },
                      { label: 'Total QR Scans', value: metrics.totalScans },
                      { label: 'Estimated Unique Visits', value: metrics.uniqueVisits },
                      { label: 'Total Coupon Claims', value: metrics.totalClaims },
                      { label: 'Total Coupons Redeemed', value: metrics.totalRedeemed },
                      { label: 'Expired Campaigns', value: metrics.expiredCampaigns },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5"
                      >
                        <div className="text-xs font-medium text-slate-500">{stat.label}</div>
                        <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                          {stat.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {candidates.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        No campaigns created yet
                      </h2>
                      <p className="mt-2 text-sm text-slate-600 max-w-lg mx-auto">
                        Create your first candidate profile with photograph and introduction video to
                        generate a permanent QR code and attach local merchant offers.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCandidate(null);
                          setCandidateModalOpen(true);
                        }}
                        className="mt-5 h-10 px-5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Create First Candidate</span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                          <h2 className="font-display text-sm font-bold text-slate-900">
                            Recent QR Scans
                          </h2>
                          <button
                            type="button"
                            onClick={() => setActiveModule('scans')}
                            className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                          >
                            View all
                          </button>
                        </div>
                        {recentScans.length === 0 ? (
                          <p className="p-6 text-sm text-slate-500">No QR scans recorded yet.</p>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {recentScans.map((s) => (
                              <div
                                key={s.id}
                                className="px-5 py-3 flex items-center justify-between gap-4 text-sm"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900 truncate">
                                    {s.candidate_name}
                                  </div>
                                  <div className="text-xs text-slate-500">
                                    Ward {s.ward_number} · {s.nagar_nigam_name || s.city_name} · {s.device_type}
                                  </div>
                                </div>
                                <span className="text-xs text-slate-500 font-mono tabular-nums shrink-0">
                                  {s.scanned_at}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                          <h2 className="font-display text-sm font-bold text-slate-900">
                            Recent Coupon Claims
                          </h2>
                          <button
                            type="button"
                            onClick={() => setActiveModule('claims')}
                            className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                          >
                            View all
                          </button>
                        </div>
                        {recentClaims.length === 0 ? (
                          <p className="p-6 text-sm text-slate-500">No coupon claims submitted yet.</p>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {recentClaims.map((cl) => (
                              <div
                                key={cl.id}
                                className="px-5 py-3 flex items-center justify-between gap-4 text-sm"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono text-xs font-semibold text-slate-900">
                                    {cl.coupon_code}
                                  </div>
                                  <div className="text-xs text-slate-500 truncate">
                                    {cl.shop_name} · {cl.candidate_name} (Ward {cl.ward_number})
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <StatusLabel status={cl.status} />
                                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                                    {cl.masked_mobile}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 2. CANDIDATE PROFILES */}
              {activeModule === 'candidates' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative max-w-sm w-full">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={candidateSearch}
                        onChange={(e) => setCandidateSearch(e.target.value)}
                        placeholder="Search candidate, ward, Nagar Nigam, QR ID..."
                        className="w-full h-10 pl-10 pr-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <span className="text-xs text-slate-500 tabular-nums">
                      Showing {filteredCandidates.length} of {candidates.length} candidates
                    </span>
                  </div>

                  {filteredCandidates.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No matching candidate profiles found.
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="py-3 px-4">Candidate</th>
                            <th className="py-3 px-4">Ward &amp; Nagar Nigam</th>
                            <th className="py-3 px-4">QR ID</th>
                            <th className="py-3 px-4">Campaign Dates</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Scans / Claims</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {filteredCandidates.map((c) => (
                            <tr key={c.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-3">
                                  {c.photo_path ? (
                                    <img
                                      src={c.photo_path}
                                      alt={c.full_name}
                                      className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                                    />
                                  ) : (
                                    <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center text-xs font-bold shrink-0">
                                      {c.full_name.slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 truncate max-w-[220px]">
                                      {c.full_name}
                                    </div>
                                    {c.political_party && (
                                      <div className="text-xs font-medium text-amber-800 truncate max-w-[220px]">
                                        {c.political_party}
                                      </div>
                                    )}
                                    <div className="text-xs text-slate-500">
                                      {c.active_offers} active offers
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                                <div className="font-medium text-slate-900">Ward {c.ward_number}</div>
                                <div className="text-xs text-slate-500">
                                  {c.nagar_nigam_name || c.city_name}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                                {c.qr_uid}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                {c.start_date} to {c.end_date}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <StatusLabel status={c.effective_status} />
                              </td>
                              <td className="py-3 px-4 text-right tabular-nums text-xs text-slate-700 whitespace-nowrap">
                                {c.scan_count} scans / {c.claim_count} claims
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCandidate(c);
                                      setCandidateModalOpen(true);
                                    }}
                                    className="px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPosterCandidate(c)}
                                    className="px-2.5 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-xs font-medium text-amber-900 hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                    <span>Print Candidate Poster</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleToggleCandidateStatus(
                                        c,
                                        c.effective_status === 'active' ? 'paused' : 'active'
                                      )
                                    }
                                    className="px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    {c.effective_status === 'active' ? 'Pause' : 'Activate'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onNavigateVisitor(c.slug)}
                                    className="px-2.5 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <span>View Page</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 3. VIDEO MANAGEMENT */}
              {activeModule === 'videos' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {candidates.length === 0 ? (
                    <div className="col-span-full bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      Create a candidate profile to upload and manage introduction videos.
                    </div>
                  ) : (
                    candidates.map((c) => (
                      <div
                        key={c.id}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                      >
                        <div className="aspect-video bg-slate-950 flex items-center justify-center">
                          {c.video_path ? (
                            <video
                              src={c.video_path}
                              controls
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <span className="text-xs text-slate-400">No introduction video uploaded</span>
                          )}
                        </div>
                        <div className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="font-display font-bold text-slate-900">{c.full_name}</h3>
                              <p className="text-xs text-slate-500">
                                Ward {c.ward_number} · {c.nagar_nigam_name || c.city_name}
                              </p>
                            </div>
                            <StatusLabel status={c.effective_status} />
                          </div>
                          <div className="text-xs text-slate-600 tabular-nums">
                            Duration: {c.video_duration_sec ? `${c.video_duration_sec}s (Max 60s)` : '—'} ·
                            Size:{' '}
                            {c.video_size_bytes
                              ? `${(c.video_size_bytes / (1024 * 1024)).toFixed(2)} MB`
                              : '—'}{' '}
                            · Format: {c.video_mime || '—'}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCandidate(c);
                                setCandidateModalOpen(true);
                              }}
                              className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              {c.video_path ? 'Replace Video' : 'Upload Video'}
                            </button>
                            {c.video_path && (
                              <button
                                type="button"
                                disabled={optimizingId === c.id}
                                onClick={() => handleOptimizeVideo(c.id)}
                                className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                              >
                                {optimizingId === c.id ? 'Optimizing...' : 'Optimize MP4 Bandwidth'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* 4. QR CODE MANAGEMENT */}
              {activeModule === 'qrcodes' && (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 text-sm text-slate-700">
                    Each candidate has one permanent QR ID and public URL. Updating candidate details,
                    videos, or adding new merchant offers automatically reflects on the existing QR.
                  </div>

                  {candidates.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No QR codes generated yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {candidates.map((c) => {
                        const preview = qrPreviews[c.id];
                        const liveUrl = preview?.publicUrl || c.resolved_public_url;
                        return (
                          <div
                            key={c.id}
                            className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3 className="font-display font-bold text-slate-900 truncate">
                                  {c.full_name}
                                </h3>
                                <p className="text-xs text-slate-500">
                                  Ward {c.ward_number} · {c.nagar_nigam_name || c.city_name}
                                </p>
                              </div>
                              <StatusLabel status={c.effective_status} />
                            </div>

                            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex items-center justify-center">
                              {preview?.dataUrl ? (
                                <img
                                  src={preview.dataUrl}
                                  alt={`Permanent QR for ${c.full_name}`}
                                  className="w-44 h-44 object-contain"
                                />
                              ) : (
                                <div className="w-44 h-44 flex items-center justify-center text-xs text-slate-400">
                                  Generating QR...
                                </div>
                              )}
                            </div>

                            <div className="space-y-2 text-xs">
                              <div className="flex items-center justify-between text-slate-600">
                                <span>QR ID</span>
                                <span className="font-mono font-semibold text-slate-900">
                                  {c.qr_uid}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-slate-600 tabular-nums">
                                <span>Scans / Unique</span>
                                <span className="font-semibold text-slate-900">
                                  {c.scan_count} / {c.unique_visits}
                                </span>
                              </div>
                              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 break-all">
                                {liveUrl}
                              </div>
                            </div>

                            <div className="space-y-2 pt-2 border-t border-slate-100">
                              <div className="grid grid-cols-3 gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleCopyUrl(liveUrl)}
                                  className="h-9 px-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => api.downloadQrPng(token, c.id, c.slug)}
                                  className="h-9 px-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>PNG</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onNavigateVisitor(c.slug)}
                                  className="h-9 px-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>Open</span>
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => setPosterCandidate(c)}
                                className="w-full h-9 px-3 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>Print Candidate Poster</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 5. MERCHANT & SHOP OFFERS */}
              {activeModule === 'offers' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <select
                      value={offerCandidateFilter}
                      onChange={(e) =>
                        setOfferCandidateFilter(e.target.value ? Number(e.target.value) : '')
                      }
                      className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 max-w-xs"
                    >
                      <option value="">All Candidates</option>
                      {candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name} — Ward {c.ward_number} · {c.nagar_nigam_name || c.city_name}
                        </option>
                      ))}
                    </select>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {filteredOffers.length} merchant offers
                    </span>
                  </div>

                  {filteredOffers.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No merchant offers added yet. Add offers under any candidate to display them
                      immediately on their permanent QR page.
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="py-3 px-4">Shop &amp; Address</th>
                            <th className="py-3 px-4">Candidate / Ward / Nagar Nigam</th>
                            <th className="py-3 px-4">Discount</th>
                            <th className="py-3 px-4">Claims</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {filteredOffers.map((o) => (
                            <tr key={o.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-slate-900">{o.shop_name}</div>
                                <div className="text-xs text-slate-500">{o.shop_address}</div>
                                {o.product_name && (
                                  <div className="text-xs text-slate-600 mt-0.5">
                                    Product: {o.product_name}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                                <div className="font-medium text-slate-900">{o.candidate_name}</div>
                                <div>
                                  Ward {o.ward_number} · {o.nagar_nigam_name || o.city_name}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                {o.discount_type === 'percentage'
                                  ? `${o.discount_value}% OFF`
                                  : `₹${o.discount_value} OFF`}
                                {o.is_direct_shop_visit && (
                                  <div className="text-xs font-normal text-slate-500">
                                    Direct shop visit
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 tabular-nums text-xs text-slate-700 whitespace-nowrap">
                                {o.claimed_count} / {o.max_claims}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <StatusLabel status={o.is_active ? 'active' : 'paused'} />
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingOffer(o);
                                      setOfferModalOpen(true);
                                    }}
                                    className="px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await api.toggleOffer(token, o.id);
                                      await refreshCoreData();
                                    }}
                                    className="px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    {o.is_active ? 'Deactivate' : 'Activate'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 6. COUPON CUSTOMERS / MOBILE NUMBERS */}
              {activeModule === 'claims' && (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-slate-600 tabular-nums">
                        Showing <span className="font-semibold text-slate-900">{claims.length}</span>{' '}
                        coupon {claims.length === 1 ? 'customer' : 'customers'} (strictly private — never
                        exposed publicly)
                      </div>

                      <div className="flex items-center gap-2">
                        {(claimsCandidateFilter ||
                          claimsMerchantFilter ||
                          claimsDateFrom ||
                          claimsDateTo ||
                          claimsStatusFilter ||
                          claimsSearch) && (
                          <button
                            type="button"
                            onClick={() => {
                              setClaimsCandidateFilter('');
                              setClaimsMerchantFilter('');
                              setClaimsDateFrom('');
                              setClaimsDateTo('');
                              setClaimsStatusFilter('');
                              setClaimsSearch('');
                            }}
                            className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                          >
                            Reset Filters
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={claims.length === 0}
                          onClick={() =>
                            downloadCsv(
                              'klyia-coupon-customers.csv',
                              [
                                'Mobile Number',
                                'Candidate Name',
                                'Ward Number',
                                'Nagar Nigam',
                                'Candidate QR ID',
                                'Merchant / Shop Name',
                                'Discount Details',
                                'Coupon Code',
                                'Claim Date & Time',
                                'Coupon Status',
                                'Redeemed At',
                              ],
                              claims.map((cl) => [
                                cl.mobile_number,
                                cl.candidate_name,
                                cl.ward_number,
                                cl.nagar_nigam_name || cl.city_name,
                                cl.qr_uid || '',
                                cl.shop_name,
                                `${
                                  cl.discount_type === 'percentage'
                                    ? `${cl.discount_value}% OFF`
                                    : `INR ${cl.discount_value} OFF`
                                }${cl.product_name ? ` (${cl.product_name})` : ''}`,
                                cl.coupon_code,
                                cl.claimed_at,
                                cl.status,
                                cl.redeemed_at || '',
                              ])
                            )
                          }
                          className="h-10 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                        >
                          <FileSpreadsheet className="w-4 h-4" />
                          <span>Export CSV</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                      <select
                        aria-label="Filter by candidate"
                        value={claimsCandidateFilter}
                        onChange={(e) =>
                          setClaimsCandidateFilter(e.target.value ? Number(e.target.value) : '')
                        }
                        className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      >
                        <option value="">All Candidates</option>
                        {candidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.full_name} (Ward {c.ward_number})
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Filter by merchant shop"
                        value={claimsMerchantFilter}
                        onChange={(e) =>
                          setClaimsMerchantFilter(e.target.value ? Number(e.target.value) : '')
                        }
                        className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      >
                        <option value="">All Merchants / Shops</option>
                        {claimMerchants.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.shop_name}
                          </option>
                        ))}
                      </select>

                      <input
                        type="date"
                        aria-label="Claim date from"
                        value={claimsDateFrom}
                        onChange={(e) => setClaimsDateFrom(e.target.value)}
                        className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      />

                      <input
                        type="date"
                        aria-label="Claim date to"
                        value={claimsDateTo}
                        onChange={(e) => setClaimsDateTo(e.target.value)}
                        className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      />

                      <select
                        aria-label="Filter by coupon status"
                        value={claimsStatusFilter}
                        onChange={(e) => setClaimsStatusFilter(e.target.value)}
                        className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      >
                        <option value="">All Statuses</option>
                        <option value="issued">Issued</option>
                        <option value="redeemed">Redeemed</option>
                      </select>

                      <input
                        type="text"
                        aria-label="Search mobile, code, shop, QR ID"
                        value={claimsSearch}
                        onChange={(e) => setClaimsSearch(e.target.value)}
                        placeholder="Search mobile, code, shop..."
                        className="h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      />
                    </div>
                  </div>

                  {claims.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No coupon customer records match your filter.
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="py-3 px-4">Mobile Number</th>
                            <th className="py-3 px-4">Candidate Name</th>
                            <th className="py-3 px-4">Ward</th>
                            <th className="py-3 px-4">Nagar Nigam</th>
                            <th className="py-3 px-4">Merchant / Shop Name</th>
                            <th className="py-3 px-4">Coupon Code</th>
                            <th className="py-3 px-4">Claim Date</th>
                            <th className="py-3 px-4">Coupon Status</th>
                            <th className="py-3 px-4 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {claims.map((cl) => (
                            <tr key={cl.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                {cl.mobile_number}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-900 whitespace-nowrap">
                                <div className="font-semibold">{cl.candidate_name}</div>
                                {cl.qr_uid && (
                                  <div className="font-mono text-[11px] text-slate-500">
                                    {cl.qr_uid}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs font-medium text-slate-800 tabular-nums whitespace-nowrap">
                                Ward {cl.ward_number}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                                {cl.nagar_nigam_name || cl.city_name}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-700">
                                <div className="font-semibold text-slate-900">{cl.shop_name}</div>
                                <div className="text-slate-500">
                                  {cl.discount_type === 'percentage'
                                    ? `${cl.discount_value}% OFF`
                                    : `₹${cl.discount_value} OFF`}
                                  {cl.product_name ? ` · ${cl.product_name}` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                                {cl.coupon_code}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                {cl.claimed_at}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <StatusLabel status={cl.status} />
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                {cl.status === 'issued' ? (
                                  <button
                                    type="button"
                                    onClick={() => handleRedeemCoupon(cl.coupon_code)}
                                    className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                                  >
                                    Mark Redeemed
                                  </button>
                                ) : (
                                  <span className="text-xs text-slate-400">Completed</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 7. COUPON REDEMPTION */}
              {activeModule === 'redemption' && (
                <div className="max-w-2xl space-y-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Verify &amp; Redeem Coupon Code
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Enter the unique coupon code presented by the visitor to verify validity and mark
                      it as redeemed.
                    </p>

                    <form onSubmit={(e) => handleLookupCoupon(e)} className="mt-4 flex gap-3">
                      <input
                        type="text"
                        required
                        value={lookupCode}
                        onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
                        placeholder="e.g. KLY-W14-8A2F1C"
                        className="flex-1 h-11 px-3.5 rounded-lg border border-slate-300 font-mono text-sm uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="submit"
                        className="h-11 px-5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Verify Code
                      </button>
                    </form>

                    {lookupError && (
                      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                        {lookupError}
                      </div>
                    )}

                    {lookupResult && (
                      <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4">
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <div className="font-mono text-lg font-bold text-slate-900">
                              {lookupResult.coupon_code}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              Issued {lookupResult.issued_at}
                            </div>
                          </div>
                          <StatusLabel status={lookupResult.status} />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm border-t border-slate-200 pt-3">
                          <div>
                            <div className="text-xs text-slate-500">Merchant Shop</div>
                            <div className="font-semibold text-slate-900">{lookupResult.shop_name}</div>
                            <div className="text-xs text-slate-600">{lookupResult.shop_address}</div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Discount Benefit</div>
                            <div className="font-semibold text-slate-900 tabular-nums">
                              {lookupResult.discount_type === 'percentage'
                                ? `${lookupResult.discount_value}% OFF`
                                : `₹${lookupResult.discount_value} OFF`}
                            </div>
                            {lookupResult.product_name && (
                              <div className="text-xs text-slate-600">{lookupResult.product_name}</div>
                            )}
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Campaign Candidate</div>
                            <div className="font-medium text-slate-900">
                              {lookupResult.candidate_name} (Ward {lookupResult.ward_number})
                            </div>
                            <div className="text-xs text-slate-600">
                              {lookupResult.nagar_nigam_name || lookupResult.city_name}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Claimant Mobile</div>
                            <div className="font-mono font-medium text-slate-900 tabular-nums">
                              {lookupResult.mobile_number}
                            </div>
                          </div>
                        </div>

                        {lookupResult.status === 'issued' ? (
                          <button
                            type="button"
                            disabled={redeeming}
                            onClick={() => handleRedeemCoupon(lookupResult.coupon_code)}
                            className="w-full h-11 rounded-lg bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{redeeming ? 'Redeeming...' : 'Confirm & Mark as Redeemed'}</span>
                          </button>
                        ) : (
                          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                            Already redeemed at {lookupResult.redeemed_at}. Duplicate redemption is
                            blocked.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 8. SCAN REPORTS */}
              {activeModule === 'scans' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <select
                      value={scansCandidateFilter}
                      onChange={(e) =>
                        setScansCandidateFilter(e.target.value ? Number(e.target.value) : '')
                      }
                      className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                    >
                      <option value="">All Candidates</option>
                      {candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name} — Ward {c.ward_number} · {c.nagar_nigam_name || c.city_name}
                        </option>
                      ))}
                    </select>
                    <span className="text-xs text-slate-500 tabular-nums">
                      Showing latest {scanEvents.length} scan events
                    </span>
                  </div>

                  {scanEvents.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No scan events logged yet.
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="py-3 px-4">Scan ID</th>
                            <th className="py-3 px-4">Candidate</th>
                            <th className="py-3 px-4">Ward &amp; Nagar Nigam</th>
                            <th className="py-3 px-4">QR ID</th>
                            <th className="py-3 px-4">Device</th>
                            <th className="py-3 px-4 text-right">Timestamp (UTC)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {scanEvents.map((ev) => (
                            <tr key={ev.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                                #{ev.id}
                              </td>
                              <td className="py-3 px-4 font-medium text-slate-900">
                                {ev.candidate_name}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-700">
                                Ward {ev.ward_number} · {ev.nagar_nigam_name || ev.city_name}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-600">
                                {ev.qr_uid}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-600 capitalize">
                                {ev.device_type}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 tabular-nums">
                                {ev.scanned_at}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 9. CANDIDATE-WISE REPORTS */}
              {activeModule === 'candidate-reports' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-slate-600">
                      Isolated performance metrics per candidate, ward, and permanent QR code.
                    </p>
                    <button
                      type="button"
                      disabled={candidateReports.length === 0}
                      onClick={() =>
                        downloadCsv(
                          'klyia-candidate-report.csv',
                          [
                            'Candidate Name',
                            'Ward',
                            'Nagar Nigam',
                            'QR ID',
                            'Status',
                            'Scan Count',
                            'Unique Visits',
                            'Coupon Claims',
                            'Redemptions',
                          ],
                          candidateReports.map((r) => [
                            r.full_name,
                            r.ward_number,
                            r.nagar_nigam_name || r.city_name,
                            r.qr_uid,
                            r.effective_status,
                            r.scan_count,
                            r.unique_visits,
                            r.claim_count,
                            r.redemption_count,
                          ])
                        )
                      }
                      className="h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Download Report CSV</span>
                    </button>
                  </div>

                  {candidateReports.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No candidates available for reporting yet.
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="py-3 px-4">Candidate Name</th>
                            <th className="py-3 px-4">Ward</th>
                            <th className="py-3 px-4">Nagar Nigam</th>
                            <th className="py-3 px-4">QR ID</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Scan Count</th>
                            <th className="py-3 px-4 text-right">Unique Visits</th>
                            <th className="py-3 px-4 text-right">Coupon Claims</th>
                            <th className="py-3 px-4 text-right">Redemptions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {candidateReports.map((r) => (
                            <tr key={r.candidate_id} className="hover:bg-slate-50">
                              <td className="py-3 px-4 font-semibold text-slate-900">
                                {r.full_name}
                              </td>
                              <td className="py-3 px-4 tabular-nums text-slate-700">
                                {r.ward_number}
                              </td>
                              <td className="py-3 px-4 text-slate-700">
                                {r.nagar_nigam_name || r.city_name}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-600">
                                {r.qr_uid}
                              </td>
                              <td className="py-3 px-4">
                                <StatusLabel status={r.effective_status} />
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                                {r.scan_count}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                                {r.unique_visits}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                                {r.claim_count}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-emerald-700">
                                {r.redemption_count}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 10. CAMPAIGN STATUS */}
              {activeModule === 'campaigns' && (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 text-sm text-slate-700">
                    Campaign expiry is enforced strictly in Indian Standard Time (IST). Campaigns
                    ending on <span className="font-semibold">2026-12-23</span> remain active until{' '}
                    <span className="font-semibold">11:59 PM IST</span> and automatically show{' '}
                    <em>&ldquo;No More Campaign – This Campaign Has Ended.&rdquo;</em> from 24 December 2026
                    onward while preserving all historical data.
                  </div>

                  {candidates.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      No campaigns found.
                    </div>
                  ) : (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="py-3 px-4">Campaign / Candidate</th>
                            <th className="py-3 px-4">Start Date</th>
                            <th className="py-3 px-4">End Date (11:59 PM IST)</th>
                            <th className="py-3 px-4">Effective Status</th>
                            <th className="py-3 px-4 text-right">Controls</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {candidates.map((c) => (
                            <tr key={c.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-slate-900">{c.full_name}</div>
                                <div className="text-xs text-slate-500">
                                  Ward {c.ward_number} · {c.nagar_nigam_name || c.city_name}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums">
                                {c.start_date}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums">
                                {c.end_date}
                              </td>
                              <td className="py-3 px-4">
                                <StatusLabel status={c.effective_status} />
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  {c.effective_status !== 'active' && !c.is_expired && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleCandidateStatus(c, 'active')}
                                      className="h-8 px-3 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <PlayCircle className="w-3.5 h-3.5" />
                                      <span>Activate</span>
                                    </button>
                                  )}
                                  {c.effective_status === 'active' && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleCandidateStatus(c, 'paused')}
                                      className="h-8 px-3 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <PauseCircle className="w-3.5 h-3.5" />
                                      <span>Pause</span>
                                    </button>
                                  )}
                                  {c.campaign_status !== 'ended' && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleCandidateStatus(c, 'ended')}
                                      className="h-8 px-3 rounded-md border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                                    >
                                      End Campaign
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 11. ADMIN SETTINGS & AUDIT LOGS */}
              {activeModule === 'settings' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <h2 className="font-display text-base font-bold text-slate-900">
                        Super Admin Security
                      </h2>
                      <div className="text-sm text-slate-600 space-y-1">
                        <div>
                          Signed in as: <span className="font-medium text-slate-900">{admin.email}</span>
                        </div>
                        <div>
                          Database engine:{' '}
                          <span className="font-mono text-xs text-slate-900">
                            {authStatus.dialect === 'mysql' ? 'MySQL 8 (Production)' : 'Embedded SQLite'}
                          </span>
                        </div>
                      </div>

                      {authStatus.envManaged ? (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                          Super Admin credentials are managed via server environment variables
                          (<code className="font-mono">ADMIN_EMAIL</code> /{' '}
                          <code className="font-mono">ADMIN_PASSWORD</code>). Update them in Hostinger
                          environment configuration.
                        </div>
                      ) : (
                        <form onSubmit={handlePasswordUpdate} className="space-y-3 pt-2 border-t border-slate-100">
                          <h3 className="text-sm font-semibold text-slate-900">Change Password</h3>
                          <input
                            type="password"
                            required
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            placeholder="Current password"
                            className="w-full h-10 px-3.5 rounded-lg border border-slate-300 text-sm"
                          />
                          <input
                            type="password"
                            required
                            minLength={8}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="New password (min 8 chars)"
                            className="w-full h-10 px-3.5 rounded-lg border border-slate-300 text-sm"
                          />
                          {passwordStatus && (
                            <div className="text-xs text-slate-700">{passwordStatus}</div>
                          )}
                          <button
                            type="submit"
                            className="h-10 px-4 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 cursor-pointer"
                          >
                            Update Password
                          </button>
                        </form>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <h2 className="font-display text-base font-bold text-slate-900">
                        Database Backup &amp; Deployment Safety
                      </h2>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        Export a complete snapshot of candidates, campaigns, permanent QR mappings,
                        merchant offers, scan events, coupon claims, and audit logs.
                      </p>
                      <button
                        type="button"
                        onClick={() => api.downloadBackup(token)}
                        className="h-10 px-4 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Download Database Backup</span>
                      </button>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200">
                      <h2 className="font-display text-sm font-bold text-slate-900">
                        Recent Admin Audit Logs
                      </h2>
                    </div>
                    {auditLogs.length === 0 ? (
                      <p className="p-6 text-sm text-slate-500">No audit entries yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                              <th className="py-3 px-4">Action</th>
                              <th className="py-3 px-4">Entity</th>
                              <th className="py-3 px-4">Admin</th>
                              <th className="py-3 px-4">Details</th>
                              <th className="py-3 px-4 text-right">Time (UTC)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-xs">
                            {auditLogs.map((log) => (
                              <tr key={log.id} className="hover:bg-slate-50">
                                <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                                  {log.action}
                                </td>
                                <td className="py-2.5 px-4 text-slate-600">
                                  {log.entity_type} {log.entity_id ? `#${log.entity_id}` : ''}
                                </td>
                                <td className="py-2.5 px-4 text-slate-600">
                                  {log.admin_email || 'System'}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-slate-500 max-w-xs truncate">
                                  {log.details_json || '—'}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono text-slate-500 tabular-nums">
                                  {log.created_at}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {candidateModalOpen && (
        <CandidateModal
          token={token}
          candidate={editingCandidate}
          defaultStartDate={authStatus.istDate}
          onClose={() => {
            setCandidateModalOpen(false);
            setEditingCandidate(null);
          }}
          onSaved={async () => {
            setCandidateModalOpen(false);
            setEditingCandidate(null);
            showToast(editingCandidate ? 'Candidate profile updated.' : 'Candidate & permanent QR created.');
            await refreshCoreData();
          }}
        />
      )}

      {offerModalOpen && (
        <OfferModal
          token={token}
          candidates={candidates}
          offer={editingOffer}
          defaultCandidateId={offerCandidateFilter ? Number(offerCandidateFilter) : undefined}
          onClose={() => {
            setOfferModalOpen(false);
            setEditingOffer(null);
          }}
          onSaved={async () => {
            setOfferModalOpen(false);
            setEditingOffer(null);
            showToast(editingOffer ? 'Merchant offer updated.' : 'Merchant offer added to QR page.');
            await refreshCoreData();
          }}
        />
      )}
    </div>

      {posterCandidate && (
        <PosterPrintModal
          token={token}
          candidate={posterCandidate}
          onClose={() => setPosterCandidate(null)}
        />
      )}
    </>
  );
}

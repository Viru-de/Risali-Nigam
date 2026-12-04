import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Flag,
  MapPin,
  Phone,
  Play,
  Printer,
  QrCode,
  ShieldCheck,
  Store,
  Ticket,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { IssuedCouponPass, PublicCampaignPayload, PublicOffer } from '../types';

interface VisitorPageProps {
  slug: string;
  onBackToAdmin?: () => void;
}

function readViewModeFromUrl(): 'intro' | 'full' {
  if (typeof window === 'undefined') return 'intro';
  const params = new URLSearchParams(window.location.search);
  return params.get('view') === 'profile' ? 'full' : 'intro';
}

function KlyiaTopBranding({ onBackToAdmin }: { onBackToAdmin?: () => void }) {
  return (
    <div className="bg-white border-b border-slate-200 px-4 py-2.5">
      <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] sm:text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-slate-700">
            Software Provided by Klyia Technology
          </span>
          <a
            href="https://klyiatechnology.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
          >
            <span>klyiatechnology.com</span>
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="tel:+918296887643"
            className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 hover:underline font-medium tabular-nums"
          >
            <Phone className="w-3 h-3 text-slate-500" />
            <span>+91 82968 87643</span>
          </a>
        </div>
        {onBackToAdmin && (
          <button
            type="button"
            onClick={onBackToAdmin}
            className="px-2.5 py-1 rounded-md bg-slate-100 text-xs font-medium text-slate-800 hover:bg-slate-200 cursor-pointer whitespace-nowrap"
          >
            Back to Admin
          </button>
        )}
      </div>
    </div>
  );
}

export function VisitorPage({ slug, onBackToAdmin }: VisitorPageProps) {
  const [data, setData] = useState<PublicCampaignPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'intro' | 'full'>(readViewModeFromUrl);

  // Video playback & sound control state (Sound ON priority: muted=false, volume=1.0 by default)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const [selectedOffer, setSelectedOffer] = useState<PublicOffer | null>(null);
  const [mobileNumber, setMobileNumber] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [issuedPass, setIssuedPass] = useState<{
    alreadyClaimed: boolean;
    coupon: IssuedCouponPass;
  } | null>(null);

  const scanRecordedForSlug = useRef<string | null>(null);

  useEffect(() => {
    const syncViewMode = () => setViewMode(readViewModeFromUrl());
    window.addEventListener('popstate', syncViewMode);
    return () => window.removeEventListener('popstate', syncViewMode);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    setIssuedPass(null);
    setSelectedOffer(null);
    setViewMode(readViewModeFromUrl());

    api
      .getPublicCampaign(slug)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        if (scanRecordedForSlug.current !== slug) {
          scanRecordedForSlug.current = slug;
          void api.recordPublicScan(slug).catch(() => {});
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Campaign not found.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  const candidateVideoPath = data?.status === 'active' ? data.candidate.video_path : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !candidateVideoPath) return;

    // Attempt autoplay with sound ON at 100% volume by default; never intentionally mute
    video.defaultMuted = false;
    video.muted = false;
    video.volume = 1.0;
    setIsMuted(false);
    setAutoplayBlocked(false);

    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          setAutoplayBlocked(false);
          setIsPlaying(true);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Autoplay with sound was blocked by browser policy; surface Play Video with Sound button
          setAutoplayBlocked(true);
          setIsPlaying(false);
        });
    }
  }, [candidateVideoPath]);

  function handleToggleSound() {
    const video = videoRef.current;
    if (!video) return;

    if (video.muted || video.volume === 0) {
      video.muted = false;
      video.volume = 1.0;
      setIsMuted(false);
      if (video.paused) {
        void video
          .play()
          .then(() => {
            setAutoplayBlocked(false);
            setIsPlaying(true);
          })
          .catch(() => {
            setAutoplayBlocked(true);
          });
      }
    } else {
      video.muted = true;
      setIsMuted(true);
    }
  }

  function handlePlayWithSound() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    video.volume = 1.0;
    setIsMuted(false);
    void video
      .play()
      .then(() => {
        setAutoplayBlocked(false);
        setIsPlaying(true);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setAutoplayBlocked(true);
        setIsPlaying(false);
      });
  }

  function openFullProfile(e?: React.MouseEvent<HTMLAnchorElement>) {
    if (e) e.preventDefault();
    const targetUrl = `/p/${encodeURIComponent(slug)}?view=profile`;
    if (window.location.pathname + window.location.search !== targetUrl) {
      window.history.pushState({}, '', targetUrl);
    }
    setViewMode('full');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function backToIntroView() {
    const targetUrl = `/p/${encodeURIComponent(slug)}`;
    if (window.location.pathname + window.location.search !== targetUrl) {
      window.history.pushState({}, '', targetUrl);
    }
    setViewMode('intro');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openClaimForOffer(offer: PublicOffer) {
    setSelectedOffer(offer);
    setClaimError(null);
  }

  async function handleClaimSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOffer) return;
    setClaimError(null);

    const cleaned = mobileNumber.replace(/[\s\-()+]/g, '');
    let normalized = cleaned;
    if (normalized.length === 12 && normalized.startsWith('91')) normalized = normalized.slice(2);
    if (normalized.length === 11 && normalized.startsWith('0')) normalized = normalized.slice(1);

    if (!/^[6-9]\d{9}$/.test(normalized)) {
      setClaimError('Please enter a valid 10-digit Indian mobile number (starting with 6–9).');
      return;
    }
    if (!consentGiven) {
      setClaimError('Please read and accept the privacy notice before claiming your coupon.');
      return;
    }

    setClaiming(true);
    try {
      const res = await api.claimPublicCoupon(slug, {
        offer_id: selectedOffer.id,
        mobile_number: normalized,
        consent_given: true,
      });
      setIssuedPass(res);
      setSelectedOffer(null);
      setViewMode('full');
      void api
        .getPublicCampaign(slug)
        .then((refreshed) => setData(refreshed))
        .catch(() => {});
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Unable to claim coupon.');
    } finally {
      setClaiming(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <KlyiaTopBranding onBackToAdmin={onBackToAdmin} />
        <div className="max-w-3xl mx-auto px-4 py-8 space-y-5">
          <div className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-14 rounded-xl bg-white border border-slate-200 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <KlyiaTopBranding onBackToAdmin={onBackToAdmin} />
        <div className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center">
            <QrCode className="w-10 h-10 text-slate-400 mx-auto" />
            <h1 className="mt-4 font-display text-xl font-bold text-slate-900">
              QR Campaign Unavailable
            </h1>
            <p className="mt-2 text-sm text-slate-600">{error || 'This QR URL could not be found.'}</p>
            {onBackToAdmin && (
              <button
                type="button"
                onClick={onBackToAdmin}
                className="mt-6 h-11 px-5 rounded-xl bg-slate-900 text-white text-sm font-medium cursor-pointer"
              >
                Return to Admin Console
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (data.status === 'expired' || data.status === 'paused' || data.status === 'scheduled') {
    const isEnded = data.status === 'expired';
    const nagarNigam = data.candidate.nagar_nigam_name || data.candidate.city_name;
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
        <KlyiaTopBranding onBackToAdmin={onBackToAdmin} />

        <main className="my-auto px-4 py-12">
          <div className="max-w-md w-full mx-auto bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
              <QrCode className="w-6 h-6" />
            </div>
            <h1 className="mt-5 font-display text-xl font-bold text-slate-900 text-balance">
              {isEnded ? 'No More Campaign – This Campaign Has Ended.' : data.message}
            </h1>
            <p className="mt-3 text-sm text-slate-600">
              {data.candidate.full_name} · Ward {data.candidate.ward_number} · {nagarNigam}
            </p>
            {data.candidate.political_party && (
              <p className="mt-1 text-xs font-medium text-slate-600">
                {data.candidate.political_party}
              </p>
            )}
            {data.candidate.end_date && (
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                Campaign end date: {data.candidate.end_date} (11:59 PM IST)
              </p>
            )}
          </div>
        </main>

        <footer className="max-w-3xl w-full mx-auto px-4 py-5 text-center text-xs text-slate-500">
          Klyia Scan &amp; Connect · Developed by Klyia Technology
        </footer>
      </div>
    );
  }

  const { candidate, offers } = data;
  const nagarNigam = candidate.nagar_nigam_name || candidate.city_name;
  const fullProfileHref = `/p/${encodeURIComponent(slug)}?view=profile`;

  return (
    <>
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col no-print">
        {/* Small Klyia Technology branding outside main candidate content */}
        <KlyiaTopBranding onBackToAdmin={onBackToAdmin} />

        <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-5 sm:py-7 space-y-5">
          {viewMode === 'full' && (
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={backToIntroView}
                className="min-h-[44px] px-3 -ml-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-200/60 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Video Intro</span>
              </button>
              <span className="text-xs font-medium text-slate-500">
                Complete Online Profile
              </span>
            </div>
          )}

          {/* Candidate Identity (Immediately Visible) & Full Profile Details */}
          <section
            aria-label="Candidate profile"
            className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-4 sm:gap-5">
              {/* Candidate Photograph */}
              <div className="shrink-0">
                {candidate.photo_path ? (
                  <img
                    src={candidate.photo_path}
                    alt={candidate.full_name}
                    referrerPolicy="no-referrer"
                    className={
                      viewMode === 'full'
                        ? 'w-28 h-28 sm:w-36 sm:h-36 rounded-2xl object-cover border border-slate-200'
                        : 'w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover border border-slate-200'
                    }
                  />
                ) : (
                  <div
                    className={
                      viewMode === 'full'
                        ? 'w-28 h-28 sm:w-36 sm:h-36 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400'
                        : 'w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400'
                    }
                  >
                    <User className={viewMode === 'full' ? 'w-12 h-12' : 'w-9 h-9'} />
                  </div>
                )}
              </div>

              <div className="space-y-1 min-w-0">
                {/* Nagar Nigam Name */}
                <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600">
                  <MapPin className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="truncate">{nagarNigam}</span>
                </div>

                {/* Ward Number Prominently */}
                <div className="font-display text-2xl sm:text-3xl font-bold text-blue-700 tracking-tight tabular-nums">
                  Ward {candidate.ward_number}
                </div>

                {/* Candidate Name */}
                <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight text-balance">
                  {candidate.full_name}
                </h1>

                {/* Political Party (Admin-selected only) */}
                {candidate.political_party && (
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 pt-0.5">
                    <Flag className="w-3.5 h-3.5 shrink-0" />
                    <span>{candidate.political_party}</span>
                  </div>
                )}
              </div>
            </div>

            {viewMode === 'full' && (
              <>
                <div className="pt-4 border-t border-slate-100">
                  <p className="text-[15px] sm:text-base text-slate-700 leading-relaxed whitespace-pre-line">
                    {candidate.description}
                  </p>
                </div>

                {candidate.public_phone && (
                  <div className="pt-1">
                    <a
                      href={`tel:${candidate.public_phone}`}
                      className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Phone className="w-4 h-4 text-blue-700" />
                      <span className="tabular-nums">{candidate.public_phone}</span>
                    </a>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Autoplaying Video Section with Sound ON Priority (kept mounted across intro/full transitions) */}
          {candidate.video_path && (
            <section aria-label="Candidate introduction video" className="space-y-2">
              <div className="bg-slate-950 rounded-2xl overflow-hidden border border-slate-200 shadow-xs">
                <div className="relative">
                  <video
                    ref={videoRef}
                    src={candidate.video_path}
                    autoPlay
                    muted={isMuted}
                    playsInline
                    controls
                    preload="auto"
                    onPlay={() => {
                      setAutoplayBlocked(false);
                      setIsPlaying(true);
                    }}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => setIsPlaying(false)}
                    onVolumeChange={(e) => {
                      const v = e.currentTarget;
                      setIsMuted(v.muted || v.volume === 0);
                    }}
                    className="w-full aspect-video object-contain bg-slate-950"
                  />

                  {/* Large Play Video with Sound fallback when browser blocks unmuted autoplay */}
                  {autoplayBlocked && !isPlaying && (
                    <div className="absolute inset-0 bg-slate-950/60 flex items-center justify-center p-4">
                      <button
                        type="button"
                        onClick={handlePlayWithSound}
                        className="min-h-[52px] px-7 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white text-sm sm:text-base font-bold shadow-xl ring-2 ring-white/25 inline-flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-5 h-5 fill-white shrink-0" />
                        <span>Play Video with Sound</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Dedicated Control Strip Directly Below Video */}
                <div className="bg-slate-900 border-t border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-300 tabular-nums">
                    Introduction Video
                    {candidate.video_duration_sec ? ` · ${candidate.video_duration_sec}s` : ''} · Max 60s
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {autoplayBlocked && !isPlaying ? (
                      <button
                        type="button"
                        onClick={handlePlayWithSound}
                        className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Play className="w-4 h-4 fill-white shrink-0" />
                        <span>Play Video with Sound</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleToggleSound}
                        className={
                          isMuted
                            ? 'min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0'
                            : 'min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0'
                        }
                      >
                        {isMuted ? (
                          <>
                            <Volume2 className="w-4 h-4" />
                            <span>Tap to Enable Sound</span>
                          </>
                        ) : (
                          <>
                            <VolumeX className="w-4 h-4" />
                            <span>Mute Sound</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Intro Mode: Short Description Summary + Prominent "View Full Online Profile" Button */}
          {viewMode === 'intro' && (
            <section
              aria-label="Candidate introduction summary"
              className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs"
            >
              {candidate.description && (
                <p className="text-[15px] text-slate-700 leading-relaxed whitespace-pre-line line-clamp-4">
                  {candidate.description}
                </p>
              )}

              <div className="space-y-2.5">
                <a
                  href={fullProfileHref}
                  onClick={openFullProfile}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm sm:text-base font-semibold flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>View Full Online Profile</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </a>

                <p className="text-center text-xs text-slate-500 tabular-nums">
                  {offers.length > 0
                    ? `Includes full biography${candidate.public_phone ? ', direct contact' : ''} & ${offers.length} active merchant ${offers.length === 1 ? 'offer' : 'offers'}`
                    : `Includes full biography${candidate.public_phone ? ' & direct contact details' : ''}`}
                </p>
              </div>
            </section>
          )}

          {/* Full Profile Mode: Issued Coupon Pass + All Active Shop / Merchant Offers */}
          {viewMode === 'full' && (
            <>
              {issuedPass && (
                <section
                  aria-label="Your claimed coupon pass"
                  className="bg-white border-2 border-emerald-600 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-emerald-700 text-xs font-semibold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {issuedPass.alreadyClaimed
                            ? 'Existing Campaign Coupon Found'
                            : 'Coupon Issued Successfully'}
                        </span>
                      </div>
                      <h2 className="mt-1 font-display text-lg font-bold text-slate-900">
                        {issuedPass.coupon.shop_name}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-slate-50 text-sm font-semibold text-slate-900 hover:bg-slate-100 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Print Coupon</span>
                    </button>
                  </div>

                  <div className="bg-slate-900 text-white rounded-xl p-4 text-center">
                    <div className="text-xs text-slate-300">Show or print this unique coupon code</div>
                    <div className="mt-1 font-mono text-2xl font-bold tracking-wider tabular-nums">
                      {issuedPass.coupon.coupon_code}
                    </div>
                  </div>

                  <div className="text-sm text-slate-700 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      {issuedPass.coupon.discount_type === 'percentage'
                        ? `${issuedPass.coupon.discount_value}% Discount`
                        : `₹${issuedPass.coupon.discount_value} Discount`}
                      {issuedPass.coupon.product_name ? ` · ${issuedPass.coupon.product_name}` : ''}
                    </div>
                    <div className="text-xs text-slate-600">
                      Shop Address: {issuedPass.coupon.shop_address}
                    </div>
                    <div className="text-xs text-slate-600">
                      Campaign: {issuedPass.coupon.candidate_name} · Ward {issuedPass.coupon.ward_number} ·{' '}
                      {issuedPass.coupon.nagar_nigam_name || issuedPass.coupon.city_name}
                    </div>
                    {issuedPass.coupon.validity_text && (
                      <div className="text-xs text-slate-500">
                        Validity: {issuedPass.coupon.validity_text}
                      </div>
                    )}
                    {issuedPass.coupon.terms && (
                      <div className="text-xs text-slate-500 pt-1 border-t border-slate-100">
                        Terms: {issuedPass.coupon.terms}
                      </div>
                    )}
                  </div>

                  {issuedPass.alreadyClaimed && (
                    <p className="text-xs text-slate-600">
                      One coupon is issued per mobile number in each campaign. Above is your existing
                      coupon pass.
                    </p>
                  )}
                </section>
              )}

              <section aria-label="Available merchant discount offers" className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Available Shop &amp; Merchant Offers
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {offers.length} {offers.length === 1 ? 'offer' : 'offers'}
                  </span>
                </div>

                {offers.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-sm text-slate-500">
                    No active merchant offers are currently listed for this candidate.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {offers.map((offer) => (
                      <div
                        key={offer.id}
                        className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs text-slate-600">
                                <Store className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                                <span className="font-semibold text-slate-800">{offer.shop_name}</span>
                              </div>
                              <div className="mt-1 font-display text-xl font-bold text-slate-900 tabular-nums">
                                {offer.discount_type === 'percentage'
                                  ? `${offer.discount_value}% OFF`
                                  : `₹${offer.discount_value} OFF`}
                              </div>
                            </div>
                            <Ticket className="w-5 h-5 text-blue-700 shrink-0" />
                          </div>

                          <div className="text-xs text-slate-600 space-y-1">
                            <div>Address: {offer.shop_address}</div>
                            {offer.product_name && (
                              <div className="font-medium text-slate-800">
                                Product: {offer.product_name}
                              </div>
                            )}
                            {offer.is_direct_shop_visit && (
                              <div className="font-medium text-emerald-700">
                                Direct shop visit discount eligible
                              </div>
                            )}
                            {offer.validity_text && <div>Validity: {offer.validity_text}</div>}
                            {offer.terms && <div className="text-slate-500">Terms: {offer.terms}</div>}
                          </div>
                        </div>

                        <div className="pt-3 flex items-center justify-between gap-3 border-t border-slate-100">
                          <span className="text-xs text-slate-500 tabular-nums">
                            {offer.sold_out
                              ? 'Claim limit reached'
                              : `${offer.remaining_claims} remaining`}
                          </span>
                          <button
                            type="button"
                            disabled={offer.sold_out}
                            onClick={() => openClaimForOffer(offer)}
                            className="min-h-[44px] px-5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {offer.sold_out ? 'Unavailable' : 'Claim Discount Coupon'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </main>

        <footer className="max-w-3xl w-full mx-auto px-4 py-6 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Klyia Scan &amp; Connect · Developed by Klyia Technology</span>
          <span className="tabular-nums">
            Valid until {candidate.end_date} (11:59 PM IST)
          </span>
        </footer>

        {/* Mobile Bottom Sheet / Desktop Modal for Voluntary Mobile Claim (No OTP) */}
        {selectedOffer && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4">
            <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Claim Discount Coupon
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {selectedOffer.shop_name} ·{' '}
                    {selectedOffer.discount_type === 'percentage'
                      ? `${selectedOffer.discount_value}% OFF`
                      : `₹${selectedOffer.discount_value} OFF`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOffer(null)}
                  aria-label="Close claim dialog"
                  className="w-11 h-11 -mr-2 -mt-2 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {claimError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {claimError}
                </div>
              )}

              <form onSubmit={handleClaimSubmit} className="space-y-4">
                <div>
                  <label htmlFor="visitor-mobile" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Indian Mobile Number (10 digits)
                  </label>
                  <div className="flex items-center">
                    <span className="h-12 px-3.5 rounded-l-xl border border-r-0 border-slate-300 bg-slate-50 text-sm font-medium text-slate-600 flex items-center">
                      +91
                    </span>
                    <input
                      id="visitor-mobile"
                      type="tel"
                      inputMode="numeric"
                      maxLength={13}
                      required
                      value={mobileNumber}
                      onChange={(e) => setMobileNumber(e.target.value)}
                      placeholder="98XXXXXXXX"
                      className="flex-1 h-12 px-3.5 rounded-r-xl border border-slate-300 text-base text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500">
                    Instant digital coupon — no OTP verification required.
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>Privacy Notice &amp; Consent</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Your mobile number is submitted voluntarily and used strictly to issue and
                    verify this discount coupon. It is never displayed publicly and is never used to
                    infer voting intention, political preference, or supporter status.
                  </p>
                  <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentGiven}
                      onChange={(e) => setConsentGiven(e.target.checked)}
                      className="w-5 h-5 mt-0.5 rounded border-slate-300 text-blue-600 shrink-0"
                    />
                    <span className="text-xs font-medium text-slate-800">
                      I agree to submit my mobile number solely for coupon administration.
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={claiming}
                  className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {claiming ? 'Generating Coupon...' : 'Get My Discount Coupon'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Dedicated Printable Paper Coupon View (only rendered for browser print) */}
      {issuedPass && (
        <div className="hidden print:block print-only-container p-4">
          <div className="print-surface max-w-xl mx-auto border-2 border-dashed border-slate-900 rounded-xl p-8 bg-white space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-4">
              <div>
                <div className="font-display text-xl font-bold text-slate-900">
                  Klyia Scan &amp; Connect
                </div>
                <div className="text-xs text-slate-600">
                  Official Merchant Discount Coupon
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Status</div>
                <div className="font-semibold text-sm uppercase text-slate-900">
                  {issuedPass.coupon.status === 'redeemed' ? 'Redeemed' : 'Issued / Active'}
                </div>
              </div>
            </div>

            <div className="border-2 border-slate-900 rounded-lg p-5 text-center bg-slate-50">
              <div className="text-xs uppercase tracking-wider text-slate-600">
                Unique Coupon Code
              </div>
              <div className="mt-1 font-mono text-3xl font-bold tracking-wider text-slate-900 tabular-nums">
                {issuedPass.coupon.coupon_code}
              </div>
              <div className="mt-2 font-display text-lg font-bold text-blue-800">
                {issuedPass.coupon.discount_type === 'percentage'
                  ? `${issuedPass.coupon.discount_value}% Discount`
                  : `₹${issuedPass.coupon.discount_value} Discount`}
                {issuedPass.coupon.product_name ? ` on ${issuedPass.coupon.product_name}` : ''}
              </div>
              {issuedPass.coupon.is_direct_shop_visit && (
                <div className="mt-1 text-xs text-slate-700">
                  Valid on direct shop visit
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs font-semibold text-slate-500 uppercase">Merchant Shop</div>
                <div className="mt-1 font-bold text-slate-900">{issuedPass.coupon.shop_name}</div>
                <div className="text-xs text-slate-700 mt-0.5">{issuedPass.coupon.shop_address}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500 uppercase">
                  Candidate &amp; Ward
                </div>
                <div className="mt-1 font-bold text-slate-900">
                  {issuedPass.coupon.candidate_name}
                </div>
                <div className="text-xs text-slate-700 mt-0.5">
                  Ward {issuedPass.coupon.ward_number} ·{' '}
                  {issuedPass.coupon.nagar_nigam_name || issuedPass.coupon.city_name}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-700">
              <div>
                <span className="font-semibold text-slate-900">Validity: </span>
                <span>
                  {issuedPass.coupon.validity_text
                    ? `${issuedPass.coupon.validity_text} · `
                    : ''}
                  Campaign valid until {issuedPass.coupon.end_date} (11:59 PM IST)
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-900">Terms &amp; Conditions: </span>
                <span>
                  {issuedPass.coupon.terms ||
                    'Present this issued coupon code at the merchant counter prior to billing.'}
                </span>
              </div>
              <div className="text-slate-500 tabular-nums">
                Issued At: {issuedPass.coupon.issued_at}
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 flex items-center justify-between text-[11px] text-slate-500">
              <span>Software Provided by Klyia Technology</span>
              <span>klyiatechnology.com · +91 82968 87643</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

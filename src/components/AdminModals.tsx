import React, { useEffect, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { api } from '../api';
import type { CandidateRecord, OfferRecord } from '../types';

interface CandidateModalProps {
  token: string;
  candidate: CandidateRecord | null;
  defaultStartDate: string;
  onClose: () => void;
  onSaved: () => void;
}

const PRESET_PARTY_OPTIONS = [
  'BJP – Bharatiya Janata Party',
  'Congress – Indian National Congress',
  'Independent',
] as const;

function deriveInitialPartyState(savedParty: string | null | undefined): {
  option: string;
  custom: string;
} {
  const trimmed = (savedParty || '').trim();
  if (!trimmed) return { option: '', custom: '' };
  if ((PRESET_PARTY_OPTIONS as readonly string[]).includes(trimmed)) {
    return { option: trimmed, custom: '' };
  }
  return { option: 'Other Party', custom: trimmed };
}

export function CandidateModal({
  token,
  candidate,
  defaultStartDate,
  onClose,
  onSaved,
}: CandidateModalProps) {
  const isEdit = Boolean(candidate);
  const initialParty = deriveInitialPartyState(candidate?.political_party);
  const [fullName, setFullName] = useState(candidate?.full_name || '');
  const [wardNumber, setWardNumber] = useState(candidate?.ward_number || '');
  const [nagarNigamName, setNagarNigamName] = useState(
    candidate?.nagar_nigam_name || candidate?.city_name || ''
  );
  const [partyOption, setPartyOption] = useState(initialParty.option);
  const [customPartyName, setCustomPartyName] = useState(initialParty.custom);
  const [publicPhone, setPublicPhone] = useState(candidate?.public_phone || '');
  const [description, setDescription] = useState(candidate?.description || '');
  const [startDate, setStartDate] = useState(
    candidate?.start_date?.slice(0, 10) || defaultStartDate
  );
  const [endDate, setEndDate] = useState(candidate?.end_date?.slice(0, 10) || '2026-12-23');
  const [isActive, setIsActive] = useState(candidate ? candidate.is_active : true);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(candidate?.photo_path || null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoDuration, setVideoDuration] = useState<number | null>(
    candidate?.video_duration_sec ?? null
  );
  const [videoNotice, setVideoNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (photoPreview && photoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreview);
      }
    };
  }, [photoPreview]);

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('Candidate photograph must be 5 MB or smaller.');
      return;
    }
    setError(null);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  }

  function handleVideoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setVideoNotice(null);

    if (file.size > 60 * 1024 * 1024) {
      setError('Video file exceeds the 60 MB upload limit. Please compress to MP4 first.');
      return;
    }

    const tempUrl = URL.createObjectURL(file);
    const videoEl = document.createElement('video');
    videoEl.preload = 'metadata';
    videoEl.onloadedmetadata = () => {
      URL.revokeObjectURL(tempUrl);
      const dur = Number(videoEl.duration.toFixed(2));
      if (dur > 60.5) {
        setError(`Selected video is ${dur.toFixed(1)}s long. Maximum allowed duration is 60 seconds.`);
        setVideoFile(null);
        setVideoDuration(candidate?.video_duration_sec ?? null);
        return;
      }
      setVideoDuration(dur);
      setVideoFile(file);
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      if (file.type !== 'video/mp4' || file.size > 15 * 1024 * 1024) {
        setVideoNotice(
          `Video verified (${dur}s, ${sizeMb} MB). Tip: Use MP4 H.264 compression in Video Management after saving to reduce mobile bandwidth.`
        );
      } else {
        setVideoNotice(`Video verified: ${dur}s · ${sizeMb} MB MP4`);
      }
    };
    videoEl.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      setError('Unable to read video metadata. Please upload a standard MP4, WebM, or MOV video.');
    };
    videoEl.src = tempUrl;
  }

  function formatDescriptionFromInputs(lang: 'en' | 'hi') {
    if (!fullName.trim() || !wardNumber.trim() || !nagarNigamName.trim()) {
      setError('Enter Candidate Name, Ward Number, and Nagar Nigam Name first to format description.');
      return;
    }
    setError(null);
    const notes = description.trim();
    if (lang === 'hi') {
      const base = `नमस्ते, मैं ${fullName.trim()} हूँ — वार्ड ${wardNumber.trim()}, ${nagarNigamName.trim()}।`;
      setDescription(notes && !notes.includes(fullName.trim()) ? `${base}\n${notes}` : base);
    } else {
      const base = `Hello, I am ${fullName.trim()} representing Ward ${wardNumber.trim()}, ${nagarNigamName.trim()}.`;
      setDescription(notes && !notes.includes(fullName.trim()) ? `${base}\n${notes}` : base);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!fullName.trim() || !wardNumber.trim() || !nagarNigamName.trim() || !description.trim()) {
      setError('Candidate name, ward number, Nagar Nigam name, and description are required.');
      return;
    }
    if (!partyOption) {
      setError('Please select a Political Party.');
      return;
    }
    if (partyOption === 'Other Party' && !customPartyName.trim()) {
      setError('Please enter the Party Name.');
      return;
    }
    if (endDate < startDate) {
      setError('Campaign end date cannot be earlier than start date.');
      return;
    }

    const resolvedParty = partyOption === 'Other Party' ? customPartyName.trim() : partyOption;

    const fd = new FormData();
    fd.append('full_name', fullName.trim());
    fd.append('ward_number', wardNumber.trim());
    fd.append('nagar_nigam_name', nagarNigamName.trim());
    fd.append('city_name', nagarNigamName.trim());
    fd.append('political_party_option', partyOption);
    if (partyOption === 'Other Party') {
      fd.append('custom_party_name', customPartyName.trim());
    }
    fd.append('political_party', resolvedParty);
    fd.append('description', description.trim());
    if (publicPhone.trim()) fd.append('public_phone', publicPhone.trim());
    fd.append('start_date', startDate);
    fd.append('end_date', endDate);
    fd.append('is_active', isActive ? '1' : '0');
    if (videoDuration !== null) fd.append('video_duration_sec', String(videoDuration));
    if (photoFile) fd.append('photo', photoFile);
    if (videoFile) fd.append('video', videoFile);

    setSaving(true);
    try {
      if (isEdit && candidate) {
        await api.updateCandidate(token, candidate.id, fd);
      } else {
        await api.createCandidate(token, fd);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save candidate.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-lg">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between z-10">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {isEdit ? 'Edit Candidate Profile' : 'Create Candidate & Permanent QR'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEdit
                ? 'Updates apply immediately to the existing permanent QR code.'
                : 'A permanent QR ID and public URL will be generated automatically.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Candidate Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Enter full name"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Ward Number *
              </label>
              <input
                type="text"
                required
                value={wardNumber}
                onChange={(e) => setWardNumber(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="e.g. 14"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Nagar Nigam Name *
              </label>
              <input
                type="text"
                required
                value={nagarNigamName}
                onChange={(e) => setNagarNigamName(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="e.g. Indore Nagar Nigam"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Candidate Mobile Number (Optional)
              </label>
              <input
                type="tel"
                value={publicPhone}
                onChange={(e) => setPublicPhone(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="e.g. +91 98XXXXXXXX"
              />
            </div>

            <div className={partyOption === 'Other Party' ? '' : 'sm:col-span-2'}>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Political Party *
              </label>
              <select
                required
                value={partyOption}
                onChange={(e) => {
                  const next = e.target.value;
                  setPartyOption(next);
                  if (next !== 'Other Party') {
                    setCustomPartyName('');
                  }
                }}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">Select Political Party</option>
                <option value="BJP – Bharatiya Janata Party">BJP – Bharatiya Janata Party</option>
                <option value="Congress – Indian National Congress">
                  Congress – Indian National Congress
                </option>
                <option value="Other Party">Other Party</option>
                <option value="Independent">Independent</option>
              </select>
            </div>

            {partyOption === 'Other Party' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Enter Party Name *
                </label>
                <input
                  type="text"
                  required
                  value={customPartyName}
                  onChange={(e) => setCustomPartyName(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  placeholder="Enter exact party name"
                />
              </div>
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="block text-sm font-medium text-slate-700">
                Short Description (Hindi or English) *
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => formatDescriptionFromInputs('en')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Format English Intro
                </button>
                <button
                  type="button"
                  onClick={() => formatDescriptionFromInputs('hi')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Format Hindi Intro
                </button>
              </div>
            </div>
            <textarea
              required
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              placeholder="Write candidate introduction in Hindi or English..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Campaign Start Date *
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Campaign End Date (IST) *
              </label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <p className="mt-1 text-xs text-slate-500">
                Defaults to 2026-12-23 (active until 11:59 PM IST).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Candidate Photograph (JPG/PNG/WebP, max 5 MB)
              </label>
              <label className="flex items-center gap-3 px-4 py-3 rounded-lg border border-dashed border-slate-300 hover:border-slate-400 cursor-pointer bg-slate-50">
                <Upload className="w-4 h-4 text-slate-600 shrink-0" />
                <span className="text-xs text-slate-700 truncate">
                  {photoFile ? photoFile.name : photoPreview ? 'Replace photograph' : 'Choose photograph'}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
              </label>
              {photoPreview && (
                <div className="mt-2.5 flex items-center gap-3">
                  <img
                    src={photoPreview}
                    alt="Candidate preview"
                    className="w-16 h-16 rounded-lg object-cover border border-slate-200"
                  />
                  <span className="text-xs text-slate-500">Photo attached</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Introduction Video (Max 60s, MP4 recommended)
              </label>
              <label className="flex items-center gap-3 px-4 py-3 rounded-lg border border-dashed border-slate-300 hover:border-slate-400 cursor-pointer bg-slate-50">
                <Upload className="w-4 h-4 text-slate-600 shrink-0" />
                <span className="text-xs text-slate-700 truncate">
                  {videoFile
                    ? videoFile.name
                    : candidate?.video_path
                    ? 'Replace introduction video'
                    : 'Choose MP4 / WebM video'}
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  onChange={handleVideoChange}
                  className="hidden"
                />
              </label>
              {videoNotice && <p className="mt-2 text-xs text-slate-600">{videoNotice}</p>}
              {!videoNotice && candidate?.video_path && (
                <p className="mt-2 text-xs text-slate-500 tabular-nums">
                  Current video: {candidate.video_duration_sec ? `${candidate.video_duration_sec}s` : 'Uploaded'}
                  {candidate.video_size_bytes
                    ? ` · ${(candidate.video_size_bytes / (1024 * 1024)).toFixed(1)} MB`
                    : ''}
                </p>
              )}
            </div>
          </div>

          {isEdit && (
            <label className="flex items-center gap-2.5 text-sm text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <span>Candidate profile and QR campaign active</span>
            </label>
          )}

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Candidate & QR'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface OfferModalProps {
  token: string;
  candidates: CandidateRecord[];
  offer: OfferRecord | null;
  defaultCandidateId?: number;
  onClose: () => void;
  onSaved: () => void;
}

export function OfferModal({
  token,
  candidates,
  offer,
  defaultCandidateId,
  onClose,
  onSaved,
}: OfferModalProps) {
  const isEdit = Boolean(offer);
  const [candidateId, setCandidateId] = useState<number>(
    offer?.candidate_id || defaultCandidateId || candidates[0]?.id || 0
  );
  const [shopName, setShopName] = useState(offer?.shop_name || '');
  const [shopAddress, setShopAddress] = useState(offer?.shop_address || '');
  const [contactPhone, setContactPhone] = useState(offer?.contact_phone || '');
  const [productName, setProductName] = useState(offer?.product_name || '');
  const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>(
    offer?.discount_type || 'percentage'
  );
  const [discountValue, setDiscountValue] = useState(
    offer ? String(offer.discount_value) : '10'
  );
  const [isDirectShopVisit, setIsDirectShopVisit] = useState(
    offer?.is_direct_shop_visit ?? true
  );
  const [terms, setTerms] = useState(offer?.terms || '');
  const [validityText, setValidityText] = useState(
    offer?.validity_text || 'Valid until 23 December 2026'
  );
  const [maxClaims, setMaxClaims] = useState(offer ? String(offer.max_claims) : '500');
  const [termsConfirmed, setTermsConfirmed] = useState(offer ? offer.terms_confirmed : false);
  const [isActive, setIsActive] = useState(offer ? offer.is_active : true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const val = Number(discountValue);
    const limit = Number(maxClaims);
    if (!candidateId || !shopName.trim() || !shopAddress.trim() || !Number.isFinite(val) || val <= 0) {
      setError('Attached candidate, shop name, address, and a valid discount value are required.');
      return;
    }
    if (!termsConfirmed) {
      setError('Please confirm that the merchant discount is authorized and its terms are verified.');
      return;
    }
    if (discountType === 'percentage' && val > 100) {
      setError('Percentage discount cannot exceed 100%.');
      return;
    }

    setSaving(true);
    try {
      if (isEdit && offer) {
        await api.updateOffer(token, offer.id, {
          candidate_id: candidateId,
          shop_name: shopName.trim(),
          shop_address: shopAddress.trim(),
          contact_phone: contactPhone.trim() || undefined,
          product_name: productName.trim() || undefined,
          discount_type: discountType,
          discount_value: val,
          is_direct_shop_visit: isDirectShopVisit,
          terms: terms.trim() || undefined,
          validity_text: validityText.trim() || undefined,
          max_claims: Math.max(1, limit || 500),
          terms_confirmed: termsConfirmed,
          is_active: isActive,
        });
      } else {
        await api.createOffer(token, {
          candidate_id: candidateId,
          shop_name: shopName.trim(),
          shop_address: shopAddress.trim(),
          contact_phone: contactPhone.trim() || undefined,
          product_name: productName.trim() || undefined,
          discount_type: discountType,
          discount_value: val,
          is_direct_shop_visit: isDirectShopVisit,
          terms: terms.trim() || undefined,
          validity_text: validityText.trim() || undefined,
          max_claims: Math.max(1, limit || 500),
          terms_confirmed: termsConfirmed,
          is_active: isActive,
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save coupon offer.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[92vh] overflow-y-auto shadow-lg">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {isEdit ? 'Edit Merchant Offer' : 'Add Merchant Shop Offer'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Active offers appear automatically on the attached candidate&apos;s permanent QR page.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Attach Candidate / Select Candidate *
            </label>
            <select
              required
              value={candidateId}
              onChange={(e) => setCandidateId(Number(e.target.value))}
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} — Ward {c.ward_number} · {c.nagar_nigam_name || c.city_name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Merchant Shop Name *
              </label>
              <input
                type="text"
                required
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Shop or business name"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Product Name (Optional)
              </label>
              <input
                type="text"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="e.g. All Groceries / Footwear"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Shop Address *
            </label>
            <input
              type="text"
              required
              value={shopAddress}
              onChange={(e) => setShopAddress(e.target.value)}
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              placeholder="Full shop address & landmark"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Discount Type *
              </label>
              <select
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value as 'percentage' | 'fixed')}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Discount Value *
              </label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Max Claim Limit *
              </label>
              <input
                type="number"
                required
                min="1"
                value={maxClaims}
                onChange={(e) => setMaxClaims(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Validity Label
              </label>
              <input
                type="text"
                value={validityText}
                onChange={(e) => setValidityText(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Valid until 23 December 2026"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Shop Contact (Optional)
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Optional phone"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Coupon Terms
            </label>
            <textarea
              rows={2}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              className="w-full p-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              placeholder="e.g. Show coupon code at billing counter before payment. One claim per campaign."
            />
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <label className="flex items-center gap-2.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={isDirectShopVisit}
                  onChange={(e) => setIsDirectShopVisit(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span>Direct shop visit discount</span>
              </label>

              <label className="flex items-center gap-2.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span>Active immediately</span>
              </label>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={termsConfirmed}
                onChange={(e) => setTermsConfirmed(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-blue-600 shrink-0"
              />
              <span>
                Merchant authorization &amp; terms confirmed: I confirm the merchant has authorized
                this discount and its terms are verified before publication.
              </span>
            </label>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {saving ? 'Saving...' : isEdit ? 'Update Offer' : 'Create Offer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Phone, Printer, User, X } from 'lucide-react';
import { api } from '../api';
import type { CandidateRecord } from '../types';

interface PosterPrintModalProps {
  token: string;
  candidate: CandidateRecord;
  onClose: () => void;
}

export function PosterPrintModal({ token, candidate, onClose }: PosterPrintModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [publicUrl, setPublicUrl] = useState<string>(candidate.resolved_public_url);
  const [loadingQr, setLoadingQr] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingQr(true);
    api
      .getQrPreview(token, candidate.id)
      .then((res) => {
        if (cancelled) return;
        setQrDataUrl(res.dataUrl);
        setPublicUrl(res.publicUrl);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingQr(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, candidate.id]);

  const nagarNigam = candidate.nagar_nigam_name || candidate.city_name;

  return (
    <div className="print-only-container fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs overflow-y-auto p-4 sm:p-6">
      {/* Toolbar hidden on print */}
      <div className="no-print max-w-[210mm] mx-auto mb-4 flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm">
        <div>
          <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
            A4 Candidate Campaign Poster
          </h2>
          <p className="text-xs text-slate-500">
            Print-ready A4 layout using only entered candidate records and permanent QR code.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loadingQr}
            onClick={() => window.print()}
            className="h-10 px-4 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>Print Poster (A4)</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close poster preview"
            className="w-10 h-10 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Printable A4 Election-Themed Poster Surface */}
      <div className="print-surface max-w-[210mm] min-h-[270mm] mx-auto bg-white border-2 border-slate-900 rounded-lg overflow-hidden shadow-xl flex flex-col justify-between">
        {/* Top Civic-Election Band: Nagar Nigam Name + Ward Number */}
        <div>
          <div className="bg-amber-600 text-white px-6 py-2.5 text-center border-b-4 border-slate-900">
            <div className="font-display text-lg sm:text-2xl font-bold tracking-wide">
              {nagarNigam}
            </div>
          </div>

          <div className="bg-slate-900 text-white px-6 py-4 text-center">
            <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">
              WARD {candidate.ward_number}
            </div>
          </div>

          {/* Candidate Photo & Name */}
          <div className="px-6 sm:px-10 pt-8 pb-6 text-center space-y-5">
            <div className="mx-auto w-48 h-48 sm:w-56 sm:h-56 rounded-2xl border-4 border-amber-600 overflow-hidden bg-slate-100 flex items-center justify-center shadow-sm">
              {candidate.photo_path ? (
                <img
                  src={candidate.photo_path}
                  alt={candidate.full_name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-20 h-20 text-slate-400" />
              )}
            </div>

            <div className="space-y-2">
              <h1 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight leading-tight">
                {candidate.full_name}
              </h1>

              {candidate.political_party && (
                <div className="text-lg sm:text-xl font-bold text-amber-800 tracking-tight">
                  {candidate.political_party}
                </div>
              )}

              {candidate.public_phone && (
                <div className="inline-flex items-center justify-center gap-2 text-base font-semibold text-slate-800 pt-1 tabular-nums">
                  <Phone className="w-4 h-4 text-amber-700" />
                  <span>{candidate.public_phone}</span>
                </div>
              )}
            </div>

            {/* Short Description */}
            <div className="max-w-xl mx-auto border-y border-slate-200 py-4 px-2">
              <p className="text-base text-slate-800 leading-relaxed whitespace-pre-line">
                {candidate.description}
              </p>
            </div>
          </div>

          {/* High-Resolution Candidate QR Block (No Klyia branding inside QR scanning box) */}
          <div className="px-6 pb-8 text-center">
            <div className="inline-block border-2 border-slate-900 rounded-2xl p-5 bg-white">
              <div className="font-display text-2xl font-bold tracking-wider text-amber-700 mb-3">
                SCAN HERE
              </div>
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Code for ${candidate.full_name}`}
                  className="w-56 h-56 sm:w-64 sm:h-64 mx-auto object-contain"
                />
              ) : (
                <div className="w-56 h-56 mx-auto flex items-center justify-center text-xs text-slate-400">
                  Generating High-Resolution QR...
                </div>
              )}
              <div className="mt-3 font-mono text-xs text-slate-600">
                {candidate.qr_uid}
              </div>
            </div>
            <div className="mt-2 text-xs text-slate-500 font-mono break-all max-w-md mx-auto">
              {publicUrl}
            </div>
          </div>
        </div>

        {/* Subtle Civic Footer Attribution */}
        <div className="border-t border-slate-200 bg-slate-50 px-6 py-3 flex items-center justify-between text-[11px] text-slate-600">
          <span>{nagarNigam} · Ward {candidate.ward_number}</span>
          <span>Powered by Klyia Technology</span>
        </div>
      </div>
    </div>
  );
}

import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import multer from 'multer';

const execFileAsync = promisify(execFile);

export const UPLOAD_ROOT = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads');
export const PHOTOS_DIR = path.join(UPLOAD_ROOT, 'photos');
export const VIDEOS_DIR = path.join(UPLOAD_ROOT, 'videos');

export function ensureUploadDirs(): void {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
}

const ALLOWED_PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v']);

const storage = multer.diskStorage({
  destination(_req, file, cb) {
    ensureUploadDirs();
    if (file.fieldname === 'photo') {
      cb(null, PHOTOS_DIR);
    } else if (file.fieldname === 'video') {
      cb(null, VIDEOS_DIR);
    } else {
      cb(new Error('Unsupported upload field'), '');
    }
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt =
      file.fieldname === 'photo'
        ? ALLOWED_PHOTO_EXTS.has(ext)
          ? ext
          : '.jpg'
        : ALLOWED_VIDEO_EXTS.has(ext)
        ? ext
        : '.mp4';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

export const uploadCandidateMedia = multer({
  storage,
  limits: {
    fileSize: 60 * 1024 * 1024, // 60 MB max per file
    files: 2,
  },
  fileFilter(_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (file.fieldname === 'photo') {
      if (ALLOWED_PHOTO_EXTS.has(ext) && ALLOWED_PHOTO_MIMES.has(mime)) {
        cb(null, true);
        return;
      }
      cb(new Error('Candidate photograph must be JPG, PNG, or WebP.'));
      return;
    }
    if (file.fieldname === 'video') {
      if (ALLOWED_VIDEO_EXTS.has(ext) && ALLOWED_VIDEO_MIMES.has(mime)) {
        cb(null, true);
        return;
      }
      cb(new Error('Candidate video must be MP4, WebM, or MOV.'));
      return;
    }
    cb(new Error('Unexpected file upload field.'));
  },
});

export function removeUploadedFileSafe(publicRelativePath: string | null | undefined): void {
  if (!publicRelativePath || !publicRelativePath.startsWith('/uploads/')) return;
  const rel = publicRelativePath.slice('/uploads/'.length);
  const resolved = path.resolve(UPLOAD_ROOT, rel);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) return;
  if (fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export interface VideoInspectionResult {
  durationSec: number | null;
  sizeBytes: number;
  mime: string;
  ffprobeAvailable: boolean;
}

export async function inspectVideoFile(
  absolutePath: string,
  fallbackMime: string
): Promise<VideoInspectionResult> {
  const stats = fs.statSync(absolutePath);
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        absolutePath,
      ],
      { timeout: 10000 }
    );
    const parsed = parseFloat(stdout.trim());
    return {
      durationSec: Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : null,
      sizeBytes: stats.size,
      mime: fallbackMime,
      ffprobeAvailable: true,
    };
  } catch {
    return {
      durationSec: null,
      sizeBytes: stats.size,
      mime: fallbackMime,
      ffprobeAvailable: false,
    };
  }
}

export async function optimizeVideoToMp4(inputAbsolutePath: string): Promise<{
  newAbsolutePath: string;
  newPublicPath: string;
  newSizeBytes: number;
  durationSec: number | null;
}> {
  const outputFilename = `${crypto.randomUUID()}-opt.mp4`;
  const outputAbsolutePath = path.join(VIDEOS_DIR, outputFilename);

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputAbsolutePath,
      '-t',
      '60',
      '-vf',
      'scale=w=720:h=-2:force_original_aspect_ratio=decrease',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '27',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      outputAbsolutePath,
    ],
    { timeout: 120000 }
  );

  const inspected = await inspectVideoFile(outputAbsolutePath, 'video/mp4');
  return {
    newAbsolutePath: outputAbsolutePath,
    newPublicPath: `/uploads/videos/${outputFilename}`,
    newSizeBytes: inspected.sizeBytes,
    durationSec: inspected.durationSec,
  };
}

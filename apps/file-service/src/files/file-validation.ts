/**
 * Server-side validation for uploaded bytes. The browser-supplied filename and
 * content type are hints only: the declared type must be on the allowlist and
 * binary formats must match their magic bytes.
 */
export const MAX_UPLOAD_BYTES = Number(process.env.FILE_MAX_UPLOAD_BYTES ?? 20 * 1024 * 1024);

const TEXT_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/yaml',
  'application/x-yaml',
]);

const BINARY_SIGNATURES: Record<string, number[][]> = {
  'application/pdf': [[0x25, 0x50, 0x44, 0x46]], // %PDF
  'image/png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  'image/jpeg': [[0xff, 0xd8, 0xff]],
  'image/gif': [[0x47, 0x49, 0x46, 0x38]],
  'image/webp': [[0x52, 0x49, 0x46, 0x46]], // RIFF....WEBP checked below
};

export const ALLOWED_CONTENT_TYPES = [...TEXT_TYPES, ...Object.keys(BINARY_SIGNATURES)];

export type FileCheck = { ok: true; contentType: string } | { ok: false; reason: string };

export function normalizeContentType(declared: string | undefined, fileName: string): string {
  const base = (declared ?? '').split(';')[0].trim().toLowerCase();
  // Browsers often send octet-stream or nothing for .md/.yaml/.log files.
  if (!base || base === 'application/octet-stream') {
    const ext = fileName.toLowerCase().split('.').pop() ?? '';
    const byExt: Record<string, string> = {
      md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain', log: 'text/plain',
      json: 'application/json', yaml: 'application/yaml', yml: 'application/yaml', csv: 'text/csv',
    };
    return byExt[ext] ?? base;
  }
  return base;
}

export function checkUpload(bytes: Buffer, declaredType: string): FileCheck {
  if (bytes.length === 0) return { ok: false, reason: 'file is empty' };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, reason: `file exceeds ${MAX_UPLOAD_BYTES} bytes` };

  if (TEXT_TYPES.has(declaredType)) {
    if (bytes.includes(0)) return { ok: false, reason: 'text file contains binary data' };
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { ok: false, reason: 'text file is not valid UTF-8' };
    }
    return { ok: true, contentType: declaredType };
  }

  const signatures = BINARY_SIGNATURES[declaredType];
  if (!signatures) return { ok: false, reason: `content type ${declaredType || '(none)'} is not allowed` };
  const matches = signatures.some((sig) => sig.every((byte, i) => bytes[i] === byte));
  if (!matches) return { ok: false, reason: 'file content does not match its declared type' };
  if (declaredType === 'image/webp' && bytes.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return { ok: false, reason: 'file content does not match its declared type' };
  }
  return { ok: true, contentType: declaredType };
}

/** Safe for object keys and Content-Disposition. */
export function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[/\\]/g, '_').replace(/[^a-zA-Z0-9._ -]/g, '_').trim().slice(0, 200);
  return cleaned || 'file';
}

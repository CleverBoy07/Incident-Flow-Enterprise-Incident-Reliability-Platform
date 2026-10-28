const SENSITIVE = /authorization|cookie|secret|password|token|api[-_]?key|smtp/i;
const PRIVATE_KEY = /-----BEGIN(?: [A-Z]+)? PRIVATE KEY-----[\s\S]*?-----END(?: [A-Z]+)? PRIVATE KEY-----/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi;
const CREDENTIAL_URL = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:@/]+):([^\s@/]+)@/gi;
const ASSIGNMENT = /\b(api[-_]?key|access[-_]?token|auth(?:orization)?|password|secret)\s*([:=])\s*(?!Bearer\b)([^\s,;]+)/gi;

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SENSITIVE.test(key) ? '[REDACTED]' : redact(item)]));
  if (typeof value === 'string') {
    return value
      .replace(PRIVATE_KEY, '[REDACTED_PRIVATE_KEY]')
      .replace(BEARER, 'Bearer [REDACTED]')
      .replace(CREDENTIAL_URL, '$1[REDACTED]:[REDACTED]@')
      .replace(ASSIGNMENT, '$1$2[REDACTED]');
  }
  return value;
}

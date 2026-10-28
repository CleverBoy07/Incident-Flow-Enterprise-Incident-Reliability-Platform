export function metadataString(metadata: Record<string, unknown>, key: string): string | undefined {
  const value = metadata[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function emailHtml(subject: string, message: string, metadata: Record<string, unknown>) {
  const details = [
    ['Incident title', metadataString(metadata, 'incidentTitle')],
    ['Severity', metadataString(metadata, 'severity')],
    ['Status', metadataString(metadata, 'status')],
    ['Incident ID', metadataString(metadata, 'incidentId')],
    ['Service', metadataString(metadata, 'service')],
    ['Timestamp', metadataString(metadata, 'timestamp')],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  const actionUrl = metadataString(metadata, 'actionUrl');
  const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
  const rows = details.map(([label, value]) => `<tr><td style="padding:4px 12px 4px 0;font-weight:600">${escape(label)}</td><td>${escape(value)}</td></tr>`).join('');
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#172033"><h2>${escape(subject)}</h2><p>${escape(message)}</p>${rows ? `<table>${rows}</table>` : ''}${actionUrl ? `<p><a href="${escape(actionUrl)}">Open incident</a></p>` : ''}</body></html>`;
}

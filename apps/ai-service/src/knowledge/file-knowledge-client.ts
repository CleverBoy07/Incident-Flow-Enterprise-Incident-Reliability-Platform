import { Injectable } from '@nestjs/common';
import { withTimeout } from '@incident/shared';

@Injectable()
export class FileKnowledgeClient {
  async get(fileId: string, organizationId: string) {
    const baseUrl = process.env.FILE_SERVICE_BASE_URL?.replace(/\/$/, ''); const token = process.env.AI_SERVICE_TOKEN;
    if (!baseUrl || !token) return { status: 'NOT_CONFIGURED' as const, message: 'File Service knowledge source is not configured' };
    try {
      const response = await withTimeout(() => fetch(`${baseUrl}/files/internal/ai/${encodeURIComponent(fileId)}/content`, { headers: { 'x-ai-service-token': token, 'x-organization-id': organizationId } }), Number(process.env.AI_RAG_TIMEOUT_MS ?? 5000), 'File knowledge request timed out');
      if (response.status === 404) return { status: 'NOT_FOUND' as const, message: 'Knowledge file was not found in the authorized organization' };
      if (response.status === 401 || response.status === 403) return { status: 'NOT_AUTHORIZED' as const, message: 'Knowledge file access was denied' };
      if (!response.ok) return { status: 'UNAVAILABLE' as const, message: 'File knowledge source is unavailable' };
      return { status: 'SUCCESS' as const, file: await response.json() as { fileId: string; title: string; content: string; updatedAt: string } };
    } catch (error) { return { status: error instanceof Error && error.message.includes('timed out') ? 'TIMEOUT' as const : 'UNAVAILABLE' as const, message: 'File knowledge source is unavailable' }; }
  }
}

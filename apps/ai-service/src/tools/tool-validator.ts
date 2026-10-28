import { Injectable } from '@nestjs/common';
import { ToolSchema } from './tool.types';

@Injectable()
export class ToolValidator {
  validate(schema: ToolSchema, value: unknown): { ok: true; value: Record<string, string> } | { ok: false; message: string } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: 'Tool arguments must be an object' };
    const input = value as Record<string, unknown>;
    const unexpected = Object.keys(input).find((key) => !(key in schema.properties));
    if (unexpected) return { ok: false, message: `Unexpected tool argument: ${unexpected}` };
    for (const required of schema.required ?? []) if (typeof input[required] !== 'string' || !input[required]) return { ok: false, message: `Missing required tool argument: ${required}` };
    for (const [key, definition] of Object.entries(schema.properties)) if (key in input && typeof input[key] !== definition.type) return { ok: false, message: `Invalid tool argument: ${key}` };
    return { ok: true, value: input as Record<string, string> };
  }
}

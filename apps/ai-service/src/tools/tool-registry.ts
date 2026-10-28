import { Injectable } from '@nestjs/common';
import { AiTool } from './tool.types';

@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<string, AiTool<unknown>>();

  register(tool: AiTool) {
    if (this.tools.has(tool.name)) throw new Error(`Duplicate AI tool registration: ${tool.name}`);
    this.tools.set(tool.name, tool);
  }

  get(name: string) { return this.tools.get(name); }

  metadata() {
    return Array.from(this.tools.values()).map(({ name, description, category, inputSchema }) =>
      ({ name, description, category, inputSchema }));
  }
}

import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { withTimeout } from '@incident/shared';

export class GitNotConfiguredError extends Error {}
export class GitNotFoundError extends Error {}
export class GitTimeoutError extends Error {}
export class GitUnavailableError extends Error {}

@Injectable()
export class LocalGitClient {
  private repositoryPath() {
    const value = process.env.AI_GIT_REPOSITORY_PATH;
    if (!value) throw new GitNotConfiguredError('AI_GIT_REPOSITORY_PATH is not configured');
    return value;
  }

  async read(args: string[]): Promise<string> {
    const timeoutMs = Number(process.env.AI_GIT_TIMEOUT_MS ?? 5_000);
    const maxBuffer = Number(process.env.AI_MAX_GIT_DIFF_SIZE ?? 65_536);
    try {
      return await withTimeout(
        () => new Promise<string>((resolve, reject) => execFile('git', args, {
          cwd: this.repositoryPath(),
          shell: false,
          timeout: timeoutMs,
          maxBuffer,
          windowsHide: true,
        }, (error, stdout) => error ? reject(error) : resolve(stdout))),
        timeoutMs + 100,
        'Git read timed out',
      );
    } catch (error) {
      if (error instanceof GitNotConfiguredError) throw error;
      const message = error instanceof Error ? error.message : 'Git is unavailable';
      if (message.includes('timed out') || message.includes('ETIMEDOUT')) throw new GitTimeoutError('Git read timed out');
      if (/unknown revision|bad object|ambiguous argument/.test(message)) throw new GitNotFoundError('Git object was not found');
      throw new GitUnavailableError('Local Git repository is unavailable');
    }
  }
}

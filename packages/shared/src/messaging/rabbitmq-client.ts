import amqp, { ChannelModel, ConfirmChannel, ConsumeMessage, GetMessage, Message, Options } from 'amqplib';

export type PublishOptions = {
  messageId?: string;
  headers?: Record<string, unknown>;
};

type SetupHook = () => Promise<void>;

/**
 * Thin amqplib wrapper with publisher confirms and automatic recovery.
 *
 * Topology and consumers are registered as setup hooks via `onConnected`, so
 * after a broker restart or network partition the client reconnects with
 * exponential backoff and replays every hook on the new channel.
 */
export class RabbitMqClient {
  private connection: ChannelModel | null = null;
  private channel: ConfirmChannel | null = null;
  private readonly setupHooks: SetupHook[] = [];
  private connecting: Promise<void> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closedByUser = false;

  constructor(
    private readonly options: {
      host?: string;
      port?: number;
      user?: string;
      pass?: string;
      vhost?: string;
      confirmTimeoutMs?: number;
      prefetch?: number;
      maxReconnectDelayMs?: number;
    } = {},
  ) {}

  private buildUrl(): string {
    const host = this.options.host ?? process.env.RABBITMQ_HOST ?? 'localhost';
    const port = this.options.port ?? Number(process.env.RABBITMQ_PORT ?? 5672);
    const user = this.options.user ?? process.env.RABBITMQ_USER ?? 'incident';
    const pass = this.options.pass ?? process.env.RABBITMQ_PASS ?? 'incident';
    const vhost = this.options.vhost ?? process.env.RABBITMQ_VHOST ?? '/';
    const encodedVhost = encodeURIComponent(vhost);
    return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${encodedVhost}`;
  }

  isConnected(): boolean {
    return this.channel !== null;
  }

  async connect(): Promise<void> {
    if (this.connection && this.channel) return;
    this.closedByUser = false;
    this.connecting ??= this.establish()
      .catch((error) => {
        // Keep trying in the background so registered consumers recover
        // even if the broker was down when the service started.
        if (!this.closedByUser && this.setupHooks.length > 0) this.scheduleReconnect(1);
        throw error;
      })
      .finally(() => {
        this.connecting = null;
      });
    return this.connecting;
  }

  /**
   * Registers topology/consumer setup that must survive reconnects. Runs
   * immediately when a channel is already open.
   */
  async onConnected(hook: SetupHook): Promise<void> {
    this.setupHooks.push(hook);
    if (this.channel) await hook();
  }

  private async establish(): Promise<void> {
    // Do not retain a partially initialized connection: callers can safely retry
    // connect() after a TCP or channel setup failure.
    const connection = await amqp.connect(this.buildUrl());
    let channel: ConfirmChannel;
    try {
      channel = await connection.createConfirmChannel();
      await channel.prefetch(this.options.prefetch ?? Number(process.env.RABBITMQ_PREFETCH ?? 20));
    } catch (error) {
      await connection.close().catch(() => undefined);
      throw error;
    }
    this.connection = connection;
    this.channel = channel;

    const onLost = () => this.handleConnectionLost(connection);
    connection.on('close', onLost);
    connection.on('error', () => undefined); // 'close' always follows; avoid unhandled 'error'.
    channel.on('close', onLost);
    channel.on('error', () => undefined);

    try {
      for (const hook of this.setupHooks) await hook();
    } catch (error) {
      this.connection = null;
      this.channel = null;
      await connection.close().catch(() => undefined);
      throw error;
    }
  }

  private handleConnectionLost(connection: ChannelModel): void {
    if (this.connection !== connection) return;
    this.connection = null;
    this.channel = null;
    connection.close().catch(() => undefined);
    if (!this.closedByUser) this.scheduleReconnect(0);
  }

  private scheduleReconnect(attempt: number): void {
    if (this.reconnectTimer || this.closedByUser) return;
    const max = this.options.maxReconnectDelayMs ?? 30_000;
    const delay = Math.min(max, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch(() => this.scheduleReconnect(attempt + 1));
    }, delay);
    this.reconnectTimer.unref?.();
  }

  async close(): Promise<void> {
    this.closedByUser = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const channel = this.channel;
    const connection = this.connection;
    this.channel = null;
    this.connection = null;

    // A channel on a socket the broker already dropped may never answer
    // close(); bound it so graceful shutdown cannot hang.
    const bounded = (op: Promise<void> | undefined) =>
      op === undefined
        ? undefined
        : Promise.race([op, new Promise<void>((resolve) => setTimeout(resolve, 2_000).unref?.())]);
    const results = await Promise.allSettled([
      bounded(channel?.close()),
      bounded(connection?.close()),
    ]);
    const failures = results
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => result.reason);
    if (failures.length > 0) throw new AggregateError(failures, 'RabbitMQ close failed');
  }

  async assertExchange(name: string, type: 'topic' | 'direct' | 'fanout' = 'topic'): Promise<void> {
    this.requireChannel();
    await this.channel!.assertExchange(name, type, { durable: true });
  }

  async assertQueue(name: string, options: Options.AssertQueue = {}): Promise<void> {
    this.requireChannel();
    await this.channel!.assertQueue(name, { durable: true, ...options });
  }

  async bindQueue(queue: string, exchange: string, routingKey: string): Promise<void> {
    this.requireChannel();
    await this.channel!.bindQueue(queue, exchange, routingKey);
  }

  async publish(exchange: string, routingKey: string, message: unknown, options: PublishOptions = {}): Promise<void> {
    this.requireChannel();
    await this.write((confirmed) => this.channel!.publish(exchange, routingKey, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: 'application/json',
      ...options,
    }, confirmed));
  }

  async sendToQueue(queue: string, message: unknown, options: PublishOptions = {}): Promise<void> {
    this.requireChannel();
    await this.write((confirmed) => this.channel!.sendToQueue(queue, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: 'application/json',
      ...options,
    }, confirmed));
  }

  /** Current depth of a queue, or null when the broker is unreachable. */
  async queueDepth(queue: string): Promise<number | null> {
    if (!this.channel) return null;
    try {
      const info = await this.channel.checkQueue(queue);
      return info.messageCount;
    } catch {
      return null;
    }
  }

  async consume(
    queue: string,
    handler: (msg: ConsumeMessage | null, ack: () => void, nack: (requeue?: boolean) => void) => Promise<void>,
  ): Promise<void> {
    this.requireChannel();
    // Bind ack/nack to the channel that delivered the message: after a
    // reconnect, acknowledging on a new channel would be a protocol error.
    const channel = this.channel!;
    await channel.consume(queue, async (msg) => {
      let settled = false;
      const ack = () => {
        if (!msg || settled) return;
        settled = true;
        channel.ack(msg);
      };
      const nack = (requeue = false) => {
        if (!msg || settled) return;
        settled = true;
        channel.nack(msg, false, requeue);
      };
      await handler(msg, ack, nack);
    });
  }

  async getOne(queue: string): Promise<GetMessage | false> {
    this.requireChannel();
    return this.channel!.get(queue, { noAck: false });
  }

  ack(msg: Message): void {
    this.requireChannel();
    this.channel!.ack(msg);
  }

  nack(msg: Message, requeue = false): void {
    this.requireChannel();
    this.channel!.nack(msg, false, requeue);
  }

  private requireChannel(): void {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialized. Call connect() first.');
    }
  }

  private async write(write: (confirmed: (error: Error | null) => void) => boolean): Promise<void> {
    const channel = this.channel;
    this.requireChannel();

    const timeoutMs = this.confirmTimeoutMs();
    await new Promise<void>((resolve, reject) => {
      let confirmed = false;
      let drained = false;
      let needsDrain = false;
      let settled = false;
      let publishReturned = false;
      let confirmationError: Error | null = null;

      const cleanup = () => {
        clearTimeout(timeout);
        channel!.removeListener('drain', onDrain);
        channel!.removeListener('close', onClose);
        channel!.removeListener('error', onError);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const succeed = () => {
        if (settled || !confirmed || (needsDrain && !drained)) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onDrain = () => {
        drained = true;
        succeed();
      };
      const onClose = () => fail(new Error('RabbitMQ channel closed before publisher confirmation'));
      const onError = (error: Error) => fail(error);
      const timeout = setTimeout(
        () => fail(new Error(`RabbitMQ publisher confirmation timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );

      channel!.once('drain', onDrain);
      channel!.once('close', onClose);
      channel!.once('error', onError);
      try {
        const accepted = write((error) => {
          confirmationError = error;
          confirmed = !error;
          // amqplib invokes this asynchronously, but deferring completion until
          // publish has returned also makes the ordering safe for test doubles.
          if (!publishReturned) return;
          if (confirmationError) fail(confirmationError);
          else succeed();
        });
        needsDrain = !accepted;
        publishReturned = true;
        if (confirmationError) fail(confirmationError);
        succeed();
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private confirmTimeoutMs(): number {
    const configured = this.options.confirmTimeoutMs ?? Number(process.env.RABBITMQ_CONFIRM_TIMEOUT_MS ?? 10_000);
    return Number.isFinite(configured) && configured > 0 ? configured : 10_000;
  }
}

import amqp, { Channel, Connection, ConsumeMessage, Options } from 'amqplib';

export class RabbitMqClient {
  private connection: Connection | null = null;
  private channel: Channel | null = null;

  constructor(
    private readonly options: {
      host?: string;
      port?: number;
      user?: string;
      pass?: string;
      vhost?: string;
    } = {},
  ) {}

  private buildUrl(): string {
    const host = this.options.host ?? process.env.RABBITMQ_HOST ?? 'localhost';
    const port = this.options.port ?? Number(process.env.RABBITMQ_PORT ?? 5672);
    const user = this.options.user ?? process.env.RABBITMQ_USER ?? 'incident';
    const pass = this.options.pass ?? process.env.RABBITMQ_PASS ?? 'incident';
    const vhost = this.options.vhost ?? process.env.RABBITMQ_VHOST ?? '/';
    const encodedVhost = encodeURIComponent(vhost);
    return `amqp://${user}:${pass}@${host}:${port}/${encodedVhost}`;
  }

  async connect(): Promise<void> {
    if (this.connection && this.channel) return;

    this.connection = await amqp.connect(this.buildUrl());
    this.channel = await this.connection.createChannel();
    await this.channel.prefetch(20);
  }

  async close(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
    this.channel = null;
    this.connection = null;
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

  async publish(exchange: string, routingKey: string, message: unknown): Promise<boolean> {
    this.requireChannel();
    return this.channel!.publish(exchange, routingKey, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: 'application/json',
    });
  }

  async sendToQueue(queue: string, message: unknown): Promise<boolean> {
    this.requireChannel();
    return this.channel!.sendToQueue(queue, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: 'application/json',
    });
  }

  async consume(
    queue: string,
    handler: (msg: ConsumeMessage | null, ack: () => void, nack: (requeue?: boolean) => void) => Promise<void>,
  ): Promise<void> {
    this.requireChannel();
    await this.channel!.consume(queue, async (msg) => {
      const ack = () => {
        if (msg) this.channel!.ack(msg);
      };
      const nack = (requeue = false) => {
        if (msg) this.channel!.nack(msg, false, requeue);
      };
      await handler(msg, ack, nack);
    });
  }

  async getOne(queue: string): Promise<import('amqplib').ConsumeMessage | false> {
  this.requireChannel();
  return this.channel!.get(queue, { noAck: false });
  }

  ack(msg: import('amqplib').ConsumeMessage): void {
    this.requireChannel();
    this.channel!.ack(msg);
  }

  nack(msg: import('amqplib').ConsumeMessage, requeue = false): void {
    this.requireChannel();
    this.channel!.nack(msg, false, requeue);
  }

  private requireChannel(): void {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialized. Call connect() first.');
    }
  }
}
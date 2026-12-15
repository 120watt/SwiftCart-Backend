import { randomUUID } from "node:crypto";
import { connect, type ConfirmChannel } from "amqplib";
import { config, logger } from "../infra.js";

export const ordersQueue = "swiftcart.orders";
export const deadQueue = "swiftcart.orders.dead";

async function connectBroker() {
  const target = new URL(config.amqpUrl);
  target.searchParams.set("heartbeat", "10");
  const connection = await connect(target.toString(), { timeout: 3000 });
  connection.on("error", () => logger.warn("RabbitMQ connection failed"));
  try {
    const channel = await connection.createConfirmChannel();
    channel.on("error", () => logger.warn("RabbitMQ channel failed"));
    channel.once("close", () => {
      void connection.close().catch(() => {});
    });
    await channel.assertQueue(ordersQueue, { durable: true });
    await channel.assertQueue(deadQueue, { durable: true });

    // A publisher confirm alone cannot distinguish a returned, unroutable message.
    const pending = new Map<string, (error?: Error) => void>();
    channel.on("return", (message) => {
      pending.get(message.properties.messageId)?.(
        new Error("Unroutable order message"),
      );
    });

    function send(
      queue: string,
      body: Buffer,
      requestId: string,
      attempt: number,
    ) {
      const messageId = randomUUID();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(messageId);
          reject(new Error("RabbitMQ confirmation timed out"));
          void connection.close().catch(() => {});
        }, 5000);
        function complete(error?: Error) {
          clearTimeout(timer);
          pending.delete(messageId);
          if (error) reject(error);
          else resolve();
        }
        pending.set(messageId, complete);
        try {
          channel.sendToQueue(
            queue,
            body,
            {
              contentType: "application/json",
              persistent: true,
              mandatory: true,
              messageId,
              correlationId: requestId,
              headers: { attempt },
            },
            complete,
          );
        } catch {
          complete(new Error("RabbitMQ send failed"));
        }
      });
    }
    return { connection, channel, send };
  } catch (error) {
    await connection.close().catch(() => {});
    throw error;
  }
}

export type Broker = Awaited<ReturnType<typeof connectBroker>>;
let current: Promise<Broker> | undefined;

export function broker(): Promise<Broker> {
  if (!current) {
    const opening = connectBroker();
    current = opening;
    const clear = () => {
      if (current === opening) current = undefined;
    };
    void opening.then(({ connection, channel }) => {
      connection.once("close", clear);
      channel.once("close", clear);
    }, clear);
  }
  return current;
}

export async function disconnect(expected?: ConfirmChannel) {
  const active = current;
  const session = await active?.catch(() => undefined);
  if (!session || (expected && expected !== session.channel)) return;
  if (current === active) current = undefined;
  await session.connection.close().catch(() => {});
}

import { createClient } from "redis";
import type { Publish } from "./simulator.js";
import { z } from "zod";

const update = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("chat"),
    matchId: z.string(),
    message: z.strictObject({
      id: z.string().regex(/^\d+$/),
      cycle: z.int(),
      name: z.string(),
      text: z.string().max(300),
      createdAt: z.string(),
    }),
  }),
  z.strictObject({
    type: z.literal("commentary"),
    matchId: z.string(),
    seq: z.int().positive(),
    commentary: z.string().max(500),
    source: z.literal("ai"),
  }),
  z.strictObject({
    type: z.literal("summary"),
    matchId: z.string(),
    cycle: z.int(),
    innings: z.int(),
    battingTeam: z.string(),
    highlights: z.array(z.string()).length(3),
    source: z.literal("ai"),
  }),
]);
export type Update = z.infer<typeof update>;
export type Announce = (event: Update) => void;

export function ballBus(
  url: string,
  notify: (id: string) => void,
  channel = "krikbuzz:balls:demo",
  receive?: Announce,
) {
  const recent = new Set<string>();
  function accept(event: Update) {
    const key =
      event.matchId +
      ":" +
      event.type +
      ":" +
      (event.type === "chat"
        ? event.message.id
        : event.type === "commentary"
          ? event.seq
          : event.cycle + "/" + event.innings);
    if (recent.has(key)) return;
    recent.add(key);
    if (recent.size > 1024) recent.delete(recent.values().next().value!);
    receive?.(event);
  }
  const publisher = createClient({
    url,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 128,
  });
  const subscriber = publisher.duplicate({ name: channel + ":subscriber" });
  for (const client of [publisher, subscriber]) {
    client.on("error", () =>
      console.error(
        "Ball Pub/Sub disconnected. Using database reconciliation.",
      ),
    );
  }
  subscriber.on("ready", () => notify("demo"));
  const publish: Publish = async (ball) => {
    notify(ball.matchId);
    if (ball.matchId === "demo" && publisher.isReady)
      await publisher.publish(channel, String(ball.seq));
  };
  return {
    publish,
    announce(event: Update) {
      accept(event);
      if (publisher.isReady)
        void publisher
          .publish(channel + ":updates", JSON.stringify(event))
          .catch(() => console.error("Update publication failed"));
    },
    async start() {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      await subscriber.subscribe(channel, () => notify("demo"));
      if (receive)
        await subscriber.subscribe(channel + ":updates", (raw) => {
          try {
            accept(update.parse(JSON.parse(raw)));
          } catch {
            console.error("Invalid public update");
          }
        });
      notify("demo");
    },
    close() {
      for (const client of [publisher, subscriber])
        if (client.isOpen) client.destroy();
    },
  };
}

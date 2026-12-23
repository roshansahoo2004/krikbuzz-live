import { createClient } from "redis";
import type { Publish } from "./simulator.js";

export function ballBus(
  url: string,
  notify: (id: string) => void,
  channel = "krikbuzz:balls:demo",
) {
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
    async start() {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      await subscriber.subscribe(channel, () => notify("demo"));
      notify("demo");
    },
    close() {
      for (const client of [publisher, subscriber])
        if (client.isOpen) client.destroy();
    },
  };
}

// Smoke test in native workerd. No network, credentials or hosted bindings.
import worker from "../src/local/worker.ts";
import { generateDraw, sports } from "../src/domain/draw.ts";
import { sample } from "./sample.ts";

export default {
  async test() {
    for (const sport of sports) {
      for (let count = 2; count <= 16; count++) {
        const result = generateDraw(sample(sport, count));
        if (result.matches.length !== count - 1)
          throw Error("Unexpected draw size");
      }
    }
    const req = new Request(
      "https://local.invalid/sports/football/tournaments/cup/draw",
      {
        method: "POST",
        headers: { authorization: "Bearer local", "idempotency-key": "test" },
      },
    );
    const env = {
      MODE: "emulator",
      IDENTITY: {
        fetch: async () => Response.json({ uid: "local", verified: true }),
      },
      STORE: {
        fetch: async (r: Request) => {
          const path = new URL(r.url).pathname;
          if (path === "/beginTransaction")
            return Response.json({ transaction: "local" });
          if (path === "/batchGet") {
            const { documents } = (await r.json()) as { documents: string[] };
            return Response.json(documents.map((missing) => ({ missing })));
          }
          if (path === "/rollback") return Response.json({});
          throw new Error("Unexpected write");
        },
      },
    };
    const response = await worker.fetch(req, env);
    if (response.status !== 403)
      throw Error("Missing organizer profile must block writes");
  },
};

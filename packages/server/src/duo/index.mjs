// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { serve } from "@hono/node-server";
import { Room, RuleError, catalog } from "./room.mjs";

const rooms = new Map();
const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const page = file("index.html")
  .replace("/* CSS */", () => file("style.css"))
  .replace("/* JS */", () => file("client.js"));
export const duoRoutes = new Hono()
  .use(bodyLimit({ maxSize: 16384 }))
  .get("/", (c) => c.html(page))
  .get("/catalog", (c) => c.json(catalog))
  .post("/room", async (c) => {
    c.header("Cache-Control", "no-store");
    const msg = await c.req.json().catch(() => null);
    if (!msg || typeof msg.op !== "string") {
      return c.json({ error: "无效请求" }, 400);
    }
    try {
      if (msg.op === "create") {
        if (rooms.size >= 200) {
          throw new RuleError("房间已满");
        }
        let code;
        do {
          code = randomBytes(4).toString("hex").toUpperCase();
        } while (rooms.has(code));
        const room = new Room();
        const token = room.join(0, msg.name);
        rooms.set(code, room);
        return c.json({ code, token, state: room.view(0) });
      }
      const room = rooms.get(msg.code);
      if (!room) {
        return c.json({ error: "房间不存在或已过期" }, 404);
      }
      if (msg.op === "join") {
        const token = room.join(msg.i, msg.name);
        return c.json({ code: msg.code, token, state: room.view(msg.i) });
      }
      const i = room.identify(msg.token);
      if (msg.op === "read" && msg.version === room.version) {
        return c.body(null, 204);
      }
      if (msg.op !== "read") {
        room.handle(i, msg);
      }
      if (msg.op === "leave") {
        return c.json({ left: true });
      }
      return c.json({ state: room.view(i) });
    } catch (e) {
      if (e instanceof RuleError) {
        return c.json({ error: e.message }, 409);
      }
      throw e;
    }
  });
setInterval(() => {
  for (const [code, r] of rooms) {
    if (Date.now() - r.touched > 3 * 3600000) {
      r.dispose();
      rooms.delete(code);
    }
  }
}, 60000).unref();

if (import.meta.main) {
  const app = new Hono()
    .get("/", (c) => c.redirect("/api/duo"))
    .route("/api/duo", duoRoutes);
  serve(
    {
      fetch: app.fetch,
      hostname: process.env.HOST ?? "127.0.0.1",
      port: Number(process.env.PORT ?? 3400),
    },
    (info) => {
      console.log(
        "2v2 · http://" + info.address + ":" + info.port + "/api/duo",
      );
    },
  );
}

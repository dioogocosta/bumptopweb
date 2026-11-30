// BumpTop 3D — Worker de push real de lembretes.
// HTTP: GET/POST /api/push/* ; Cron (*/5 * * * *) envia lembretes vencidos via Web Push (VAPID).

import { sendPushNotification } from "@mmmike/web-push/send";

interface Env {
  PUSH_SUBSCRIPTIONS: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
}

interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userId: string;
  noteId: string;
  noteTitle: string;
  noteText: string;
  reminderAt: number;
  createdAt: number;
}

interface PushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
}

const KV_PREFIX = "sub:";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function vapidKeys(env: Env) {
  return {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || "mailto:bumptop-web-push@example.com",
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === "OPTIONS") return json({}, 204);
    if (path === "/api/push/vapid-public-key" && request.method === "GET") {
      return json({ publicKey: env.VAPID_PUBLIC_KEY });
    }
    if (path === "/api/push/subscribe" && request.method === "POST") {
      try {
        const body = (await request.json()) as Partial<StoredSubscription> & {
          reminderAt?: number | string;
        };
        if (!body.endpoint || !body.keys || !body.userId || !body.noteId) {
          return json({ error: "PUSH_BAD_PAYLOAD" }, 400);
        }
        const reminderAt =
          body.reminderAt !== null && body.reminderAt !== undefined
            ? Number(body.reminderAt)
            : 0;
        if (!Number.isFinite(reminderAt)) {
          return json({ error: "PUSH_BAD_REMINDER_AT" }, 400);
        }
        const stored: StoredSubscription = {
          endpoint: body.endpoint,
          keys: body.keys as { p256dh: string; auth: string },
          userId: body.userId,
          noteId: body.noteId,
          noteTitle: body.noteTitle ?? "",
          noteText: body.noteText ?? "",
          reminderAt,
          createdAt: Date.now(),
        };
        await env.PUSH_SUBSCRIPTIONS.put(
          `${KV_PREFIX}${body.userId}:${body.noteId}`,
          JSON.stringify(stored),
        );
        return json({ ok: true });
      } catch {
        return json({ error: "PUSH_SUBSCRIBE_FAILED" }, 500);
      }
    }
    if (path === "/api/push/unsubscribe" && request.method === "POST") {
      try {
        const body = (await request.json()) as {
          userId?: string;
          noteId?: string;
        };
        if (!body.userId || !body.noteId) {
          return json({ error: "PUSH_BAD_PAYLOAD" }, 400);
        }
        await env.PUSH_SUBSCRIPTIONS.delete(`${KV_PREFIX}${body.userId}:${body.noteId}`);
        return json({ ok: true });
      } catch {
        return json({ error: "PUSH_UNSUBSCRIBE_FAILED" }, 500);
      }
    }
    return json({ error: "PUSH_NOT_FOUND" }, 404);
  },

  async scheduled(
    _event: ScheduledEvent,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<void> {
    const now = Date.now();
    const keys = await env.PUSH_SUBSCRIPTIONS.list({ prefix: KV_PREFIX });
    for (const { name } of keys.keys) {
      const raw = await env.PUSH_SUBSCRIPTIONS.get(name);
      if (!raw) continue;
      let sub: StoredSubscription;
      try {
        sub = JSON.parse(raw) as StoredSubscription;
      } catch {
        await env.PUSH_SUBSCRIPTIONS.delete(name);
        continue;
      }
      if (sub.reminderAt > now) continue;
      const subscription: PushSubscription = {
        endpoint: sub.endpoint,
        expirationTime: null,
        keys: sub.keys,
      };
      try {
        const delivered = await sendPushNotification(
          subscription,
          {
            title: sub.noteTitle || "Lembrete do BumpTop",
            body: sub.noteText ?? "",
            url: "/",
          },
          vapidKeys(env),
        );
        if (!delivered) {
          await env.PUSH_SUBSCRIPTIONS.delete(name);
          continue;
        }
      } catch (e) {
        console.warn("[push] falha ao enviar", name, e);
        continue;
      }
      await env.PUSH_SUBSCRIPTIONS.delete(name);
    }
  },
};

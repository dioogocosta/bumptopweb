/**
 * GET  /api/scene — snapshot da cena do usuário (null se nunca subiu).
 * PUT  /api/scene — salva o snapshot (uma linha por usuário; upsert).
 * user_id SEMPRE vem do cookie de sessão — o corpo do PUT é só o snapshot.
 */
import { ensureSchema, getSessionUser, json, type EnvLike, type FnCtx } from './_lib';

const MAX_PAYLOAD = 2 * 1024 * 1024; // 2 MB de segurança (D1 TEXT aguenta; evita abusos)

export const onRequestGet = async (ctx: FnCtx<EnvLike>): Promise<Response> => {
  const db = ctx.env.DB;
  if (!db) return json({ error: 'AUTH_UNAVAILABLE' }, 503);
  try {
    await ensureSchema(db);
    const user = await getSessionUser(db, ctx.request);
    if (!user) return json({ error: 'AUTH_REQUIRED' }, 401);
    const url = new URL(ctx.request.url);
    if (url.searchParams.get('backups') === '1') {
      const rows = await db
        .prepare(
          `SELECT id, payload, saved_at FROM scenes_backups WHERE user_id = ? ORDER BY saved_at DESC LIMIT 12`,
        )
        .bind(user.userId)
        .all<{ id: number; payload: string; saved_at: number }>();
      const backups = (rows.results ?? []).map((r) => {
        try {
          const parsed = JSON.parse(r.payload) as {
            objects?: Array<{ label?: string; meta?: { noteText?: string } }>;
          };
          const objs = Array.isArray(parsed.objects) ? parsed.objects : [];
          const notes = objs.filter((o) => typeof o.meta?.noteText === 'string').length;
          return { id: r.id, savedAt: r.saved_at, objects: objs.length, notes };
        } catch {
          return { id: r.id, savedAt: r.saved_at, objects: 0, notes: 0 };
        }
      });
      return json({ backups });
    }
    const backupIdParam = url.searchParams.get('backupId');
    if (backupIdParam) {
      const bid = Number(backupIdParam);
      if (!Number.isFinite(bid)) return json({ error: 'AUTH_BAD_PAYLOAD' }, 400);
      const bRow = await db
        .prepare(`SELECT payload FROM scenes_backups WHERE id = ? AND user_id = ?`)
        .bind(bid, user.userId)
        .first<{ payload: string }>();
      if (!bRow) return json({ scene: null });
      try {
        return json({ scene: JSON.parse(bRow.payload) });
      } catch {
        return json({ scene: null });
      }
    }

    const row = await db
      .prepare(`SELECT payload FROM scenes WHERE user_id = ?`)
      .bind(user.userId)
      .first<{ payload: string }>();
    if (!row) return json({ scene: null });
    try {
      return json({ scene: JSON.parse(row.payload) });
    } catch {
      return json({ scene: null }); // payload corrompido → modo local
    }
  } catch (e) {
    console.warn('scene get error', e);
    return json({ error: 'AUTH_UNAVAILABLE' }, 500);
  }
};

export const onRequestPut = async (ctx: FnCtx<EnvLike>): Promise<Response> => {
  const db = ctx.env.DB;
  if (!db) return json({ error: 'AUTH_UNAVAILABLE' }, 503);
  try {
    await ensureSchema(db);
    const user = await getSessionUser(db, ctx.request);
    if (!user) return json({ error: 'AUTH_REQUIRED' }, 401);

    const scene = await ctx.request.json().catch(() => null);
    if (!scene || typeof scene !== 'object' || !Array.isArray((scene as { objects?: unknown }).objects)) {
      return json({ error: 'AUTH_BAD_PAYLOAD' }, 400);
    }
    const payload = JSON.stringify(scene);
    if (payload.length > MAX_PAYLOAD) return json({ error: 'AUTH_TOO_LARGE' }, 413);

    const prev = await db
      .prepare(`SELECT payload FROM scenes WHERE user_id = ?`)
      .bind(user.userId)
      .first<{ payload: string }>();
    if (prev && prev.payload && prev.payload !== payload) {
      await db
        .prepare(`INSERT INTO scenes_backups (user_id, payload, saved_at) VALUES (?, ?, ?)`)
        .bind(user.userId, prev.payload, Date.now())
        .run()
        .catch(() => {});
    }

    await db
      .prepare(
        `INSERT INTO scenes (user_id, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .bind(user.userId, payload, Date.now())
      .run();
    return json({ ok: true });
  } catch (e) {
    console.warn('scene put error', e);
    return json({ error: 'AUTH_UNAVAILABLE' }, 500);
  }
};

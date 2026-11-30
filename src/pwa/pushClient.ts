/**
 * PR4.20 — Registro de push real de lembretes (cliente).
 *
 * Ao salvar uma nota com lembrete e permissão de notificação concedida, inscreve
 * o PushManager (VAPID) e envia a subscription ao Worker de push, que dispara a
 * notificação mesmo com o app fechado (Cron Trigger a cada 5 min).
 *
 * A associação é feita por deviceId (anônimo, gerado localmente) + noteId, sem
 * depender do userId do servidor — evita alterar a camada de auth (Cloudflare
 * Auth expõe apenas o e-mail; o userId é resolvido no servidor pelo cookie).
 *
 * Se `VITE_PUSH_WORKER_URL` não estiver definido, tudo falha graciosamente e o
 * app continua só com o alarme local (banner + som) quando está aberto.
 */

const WORKER_URL = import.meta.env.VITE_PUSH_WORKER_URL ?? '';
let vapidPublicKey: string | null = null;

function deviceId(): string {
  let id = localStorage.getItem('bt_push_device_id');
  if (!id) {
    id = crypto.randomUUID();
    try {
      localStorage.setItem('bt_push_device_id', id);
    } catch {
      // sem localStorage — usa id volátil
    }
  }
  return id;
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Chave pública VAPID do Worker (busca uma vez e cacheia). */
export async function getVapidPublicKey(): Promise<string | null> {
  if (!WORKER_URL) return null;
  if (vapidPublicKey) return vapidPublicKey;
  try {
    const r = await fetch(`${WORKER_URL}/api/push/vapid-public-key`);
    if (!r.ok) return null;
    const j = (await r.json().catch(() => null)) as { publicKey?: string } | null;
    vapidPublicKey = j?.publicKey ?? null;
    return vapidPublicKey;
  } catch {
    return null;
  }
}

/**
 * Inscreve o push para um lembrete e registra no Worker.
 * Retorna true se conseguiu registrar.
 */
export async function registerReminderPush(opts: {
  noteId: string;
  noteTitle: string;
  noteText: string;
  reminderAt: number;
}): Promise<boolean> {
  if (!WORKER_URL) return false;
  if (!('PushManager' in window) || !('serviceWorker' in navigator)) return false;
  const key = await getVapidPublicKey();
  if (!key) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const appKey = urlBase64ToUint8Array(key);
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appKey as unknown as BufferSource,
    });
    const payload = {
      endpoint: sub.endpoint,
      keys: {
        p256dh: arrayBufferToBase64Url(sub.getKey('p256dh') ?? null),
        auth: arrayBufferToBase64Url(sub.getKey('auth') ?? null),
      },
      userId: deviceId(),
      noteId: opts.noteId,
      noteTitle: opts.noteTitle,
      noteText: opts.noteText,
      reminderAt: opts.reminderAt,
    };
    const r = await fetch(`${WORKER_URL}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** Cancela o push de um lembrete (ex.: nota removida). */
export async function unregisterReminderPush(noteId: string): Promise<void> {
  if (!WORKER_URL) return;
  try {
    await fetch(`${WORKER_URL}/api/push/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: deviceId(), noteId }),
    });
  } catch {
    // sem rede / worker indisponível → ignora
  }
}

// ---------------------------------------------------------------------------
// PR4.5 — Backlog (Taiga): leitura da API do Taiga da FNDE.
// PR4.6 — adiciona fetch de sprints (milestones) e stories por sprint.
// PR4.7 — autenticação por Bearer Token e credenciais com proxy reverso
// Pages Functions (/api/taiga) para contornar bloqueios de CORS do browser.
// ---------------------------------------------------------------------------

import type { TaigaStory } from '../core/model/types';

const PROXY_API = '/api/taiga';
const DIRECT_API = 'https://taiga-api.fnde.gov.br/api/v1';
const TOKEN_KEY = 'bumptop_taiga_token';

/** Obtém a base da URL da API (proxy no browser p/ CORS, direta em node/testes). */
export function getApiBase(): string {
  if (typeof window !== 'undefined') {
    return PROXY_API;
  }
  return DIRECT_API;
}

/** Obtém o token de autenticação salvo no navegador. */
export function getTaigaToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Salva ou remove o token de autenticação no navegador. */
export function setTaigaToken(token: string | null): void {
  try {
    if (token && token.trim()) {
      localStorage.setItem(TOKEN_KEY, token.trim());
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {}
}

/** Inicializa o token a partir do parâmetro ?taiga_token= na URL se presente. */
export function initTaigaTokenFromUrl(): void {
  try {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const token = url.searchParams.get('taiga_token');
    if (token) {
      setTaigaToken(token);
      url.searchParams.delete('taiga_token');
      window.history.replaceState({}, document.title, url.toString());
    }
  } catch {}
}

/** Um usuário do Taiga autenticado. */
export interface TaigaUser {
  id: number;
  username: string;
  fullName: string;
  email?: string;
  photo?: string | null;
}

/** Um projeto do Taiga (público ou privado). */
export interface TaigaProject {
  id: number;
  slug: string;
  name: string;
  /**
   * O usuário autenticado é membro/owner (`i_am_member`/`i_am_owner` do
   * Taiga). `undefined` quando a API não retorna as flags (versão antiga).
   */
  isMember?: boolean;
}

/** Uma sprint (milestone) do Taiga. */
export interface TaigaSprint {
  id: number;
  name: string;
  slug: string;
  closed: boolean;
  estimated_start: string | null;
  estimated_finish: string | null;
}

/** Erro amigável p/ a UI (mensagem já em chave i18n). */
export class TaigaError extends Error {}

async function getJson<T>(path: string): Promise<T> {
  let r: Response;
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = getTaigaToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const base = getApiBase();
  try {
    r = await fetch(`${base}${path}`, { headers });
  } catch {
    if (base === PROXY_API) {
      try {
        r = await fetch(`${DIRECT_API}${path}`, { headers });
      } catch {
        throw new TaigaError('ui.taiga.netError');
      }
    } else {
      throw new TaigaError('ui.taiga.netError');
    }
  }

  if (r.status === 401 || r.status === 403) {
    throw new TaigaError('ui.taiga.invalidToken');
  }
  if (!r.ok) throw new TaigaError('ui.taiga.httpError');

  try {
    return (await r.json()) as T;
  } catch {
    throw new TaigaError('ui.taiga.httpError');
  }
}

/** Autentica com usuário e senha no Taiga via /auth e salva o JWT gerado. */
export async function loginTaiga(username: string, password: string): Promise<string> {
  const limpo = username.trim();
  if (!limpo || !password) throw new TaigaError('ui.taiga.missingCredentials');

  const base = getApiBase();
  let r: Response;
  const body = JSON.stringify({
    type: 'normal',
    username: limpo,
    password,
  });
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  try {
    r = await fetch(`${base}/auth`, {
      method: 'POST',
      headers,
      body,
    });
  } catch {
    if (base === PROXY_API) {
      try {
        r = await fetch(`${DIRECT_API}/auth`, {
          method: 'POST',
          headers,
          body,
        });
      } catch {
        throw new TaigaError('ui.taiga.netError');
      }
    } else {
      throw new TaigaError('ui.taiga.netError');
    }
  }

  if (!r.ok) {
    throw new TaigaError('ui.taiga.invalidCredentials');
  }

  try {
    const data = (await r.json()) as { auth_token?: string };
    if (!data || !data.auth_token) throw new TaigaError('ui.taiga.invalidCredentials');
    setTaigaToken(data.auth_token);
    return data.auth_token;
  } catch {
    throw new TaigaError('ui.taiga.invalidCredentials');
  }
}

/** Obtém os dados do usuário autenticado no Taiga. Retorna null se não logado/inválido. */
export async function fetchTaigaMe(): Promise<TaigaUser | null> {
  const token = getTaigaToken();
  if (!token) return null;
  try {
    const raw = await getJson<{
      id: number;
      username: string;
      full_name?: string;
      email?: string;
      photo?: string;
      big_photo?: string;
    }>('/users/me');
    if (!raw || typeof raw.id !== 'number') return null;
    return {
      id: raw.id,
      username: raw.username,
      fullName: raw.full_name || raw.username,
      email: raw.email,
      photo: raw.big_photo || raw.photo || null,
    };
  } catch {
    return null;
  }
}

/** Troca a senha do usuário autenticado no Taiga via /users/change_password. */
export async function changeTaigaPassword(currentPassword: string, newPassword: string): Promise<boolean> {
  const token = getTaigaToken();
  if (!token) throw new TaigaError('ui.taiga.missingCredentials');
  const base = getApiBase();
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
  const body = JSON.stringify({
    current_password: currentPassword,
    password: newPassword,
  });
  let r: Response;
  try {
    r = await fetch(`${base}/users/change_password`, { method: 'POST', headers, body });
  } catch {
    if (base === PROXY_API) {
      try {
        r = await fetch(`${DIRECT_API}/users/change_password`, { method: 'POST', headers, body });
      } catch {
        throw new TaigaError('ui.taiga.netError');
      }
    } else {
      throw new TaigaError('ui.taiga.netError');
    }
  }
  if (!r.ok) {
    throw new TaigaError('ui.taiga.invalidCredentials');
  }
  return true;
}

/** Lista os projetos disponíveis (públicos e privados da conta logada). */
export async function fetchTaigaProjects(): Promise<TaigaProject[]> {
  const raw = await getJson<
    Array<{ id: number; slug: string; name: string; i_am_member?: boolean; i_am_owner?: boolean }>
  >('/projects?limit=100');
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p) => p && typeof p.slug === 'string')
    .map((p) => {
      const comFlag = p.i_am_member !== undefined || p.i_am_owner !== undefined;
      return {
        id: p.id,
        slug: p.slug,
        name: p.name || p.slug,
        isMember: comFlag ? p.i_am_member === true || p.i_am_owner === true : undefined,
      };
    });
}

/**
 * PR4.14 — Isolamento por usuário: o `/projects` do Taiga retorna os projetos
 * do usuário MAIS os públicos do servidor; aqui ficam só os de MEMBRO.
 * Se nenhuma projeto trouxe as flags (API antiga), mantém a lista inteira
 * (sem regressão — nesse caso não há como distinguir membership).
 */
export function pickMyProjects(all: TaigaProject[]): TaigaProject[] {
  const comFlag = all.some((p) => p.isMember !== undefined);
  return comFlag ? all.filter((p) => p.isMember === true) : all;
}

/**
 * Resolve o ID de um projeto pelo slug.
 * Tenta primeiro busca direta por slug (suporta projetos privados), depois fallback de lista.
 */
export async function resolveProjectId(slug: string): Promise<number> {
  const limpo = slug.trim().toLowerCase();
  if (!limpo) throw new TaigaError('ui.taiga.noSlug');

  try {
    const p = await getJson<{ id: number; slug: string }>(`/projects/by_slug?slug=${encodeURIComponent(limpo)}`);
    if (p && typeof p.id === 'number') return p.id;
  } catch {
    /* fallback para listar projetos */
  }

  const projetos = await getJson<Array<{ id: number; slug: string }>>('/projects?limit=100');
  const proj = Array.isArray(projetos) ? projetos.find((p) => p && p.slug === limpo) : null;
  if (!proj) throw new TaigaError('ui.taiga.notFound');
  return proj.id;
}

/** Lista as sprints (milestones) de um projeto — ordenadas por data de início desc. */
export async function fetchTaigaSprints(projectId: number): Promise<TaigaSprint[]> {
  const raw = await getJson<
    Array<{
      id: number;
      name: string;
      slug: string;
      closed: boolean;
      estimated_start: string | null;
      estimated_finish: string | null;
    }>
  >(`/milestones?project=${projectId}&order_by=-estimated_start&limit=20`);
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => ({
    id: s.id,
    name: s.name || `Sprint ${s.id}`,
    slug: s.slug || String(s.id),
    closed: !!s.closed,
    estimated_start: s.estimated_start ?? null,
    estimated_finish: s.estimated_finish ?? null,
  }));
}

export interface TaigaComment {
  author: string;
  text: string;
  createdAt: string;
}

/** Detalhes completos de uma user story, épico ou tarefa para o modal de inspeção. */
export interface TaigaStoryDetail {
  id: number;
  ref: number;
  itemType?: 'userstory' | 'epic' | 'task';
  subject: string;
  description?: string;
  statusName: string;
  statusColor: string;
  isClosed: boolean;
  assignedToName?: string;
  assignedToPhoto?: string;
  ownerName?: string;
  milestoneName?: string;
  totalPoints?: number;
  projectSlug?: string;
  projectName?: string;
  comments?: TaigaComment[];
}

export async function fetchTaigaComments(
  itemType: 'userstory' | 'epic' | 'task',
  itemId: number,
): Promise<TaigaComment[]> {
  try {
    const history = await getJson<
      Array<{
        comment?: string;
        delete_comment_date?: string | null;
        created_at?: string;
        user?: { name?: string; username?: string };
      }>
    >(`/history/${itemType}/${itemId}`);
    if (!Array.isArray(history)) return [];
    return history
      .filter((h) => typeof h.comment === 'string' && h.comment.trim() !== '' && !h.delete_comment_date)
      .map((h) => ({
        author: h.user?.name || h.user?.username || 'Usuário',
        text: h.comment!.trim(),
        createdAt: h.created_at || '',
      }));
  } catch {
    return [];
  }
}

/** Obtém os detalhes completos de uma user story, épico ou tarefa pelo ID (incluindo comentários). */
export async function fetchStoryDetail(
  storyId: number,
  itemType: 'userstory' | 'epic' | 'task' = 'userstory',
): Promise<TaigaStoryDetail> {
  const endpoint =
    itemType === 'epic'
      ? `/epics/${storyId}`
      : itemType === 'task'
        ? `/tasks/${storyId}`
        : `/userstories/${storyId}`;
  const [s, comments] = await Promise.all([
    getJson<{
      id: number;
      ref: number;
      subject: string;
      description?: string;
      total_points?: number;
      milestone_name?: string;
      color?: string;
      status_extra_info?: { name?: string; color?: string; is_closed?: boolean };
      assigned_to_extra_info?: { full_name_display?: string; photo?: string };
      owner_extra_info?: { full_name_display?: string };
      project_extra_info?: { name?: string; slug?: string };
    }>(endpoint),
    fetchTaigaComments(itemType, storyId),
  ]);

  return {
    id: s.id,
    ref: s.ref ?? 0,
    itemType,
    subject: s.subject || `#${s.ref}`,
    description: s.description || '',
    statusName: s.status_extra_info?.name || 'Backlog',
    statusColor: s.color || s.status_extra_info?.color || '#8b5cf6',
    isClosed: !!s.status_extra_info?.is_closed,
    assignedToName: s.assigned_to_extra_info?.full_name_display,
    assignedToPhoto: s.assigned_to_extra_info?.photo,
    ownerName: s.owner_extra_info?.full_name_display,
    milestoneName: s.milestone_name,
    totalPoints: s.total_points,
    projectSlug: s.project_extra_info?.slug,
    projectName: s.project_extra_info?.name,
    comments,
  };
}
export async function fetchSprintStories(milestoneId: number): Promise<TaigaStory[]> {
  const us = await getJson<
    Array<{
      id: number;
      ref: number;
      subject: string;
      status_extra_info?: { name?: string; color?: string; is_closed?: boolean };
    }>
  >(`/userstories?milestone=${milestoneId}&limit=200`);
  if (!Array.isArray(us)) return [];
  return us.map((s) => ({
    id: s.id,
    ref: s.ref ?? 0,
    subject: s.subject || `#${s.ref}`,
    statusName: s.status_extra_info?.name || 'Backlog',
    statusColor: s.status_extra_info?.color || '#8b5cf6',
    isClosed: !!s.status_extra_info?.is_closed,
  }));
}

/** Lista as user stories de um projeto (slug → id → stories, máx. 200). */
export async function fetchTaigaStories(slug: string): Promise<TaigaStory[]> {
  const projectId = await resolveProjectId(slug);
  const us = await getJson<
    Array<{
      id: number;
      ref: number;
      subject: string;
      status_extra_info?: { name?: string; color?: string; is_closed?: boolean };
    }>
  >(`/userstories?project=${projectId}&limit=200`);
  if (!Array.isArray(us)) return [];
  return us.map((s) => ({
    id: s.id,
    ref: s.ref ?? 0,
    subject: s.subject || `#${s.ref}`,
    statusName: s.status_extra_info?.name || 'Backlog',
    statusColor: s.status_extra_info?.color || '#8b5cf6',
    isClosed: !!s.status_extra_info?.is_closed,
  }));
}

export async function fetchTaigaEpics(
  projectId: number,
): Promise<Array<{ id: number; ref: number; subject: string; statusName: string; statusColor: string }>> {
  const list = await getJson<
    Array<{
      id: number;
      ref: number;
      subject: string;
      color?: string;
      status_extra_info?: { name?: string; color?: string };
    }>
  >(`/epics?project=${projectId}&limit=100`);
  if (!Array.isArray(list)) return [];
  return list.map((e) => ({
    id: e.id,
    ref: e.ref ?? 0,
    subject: e.subject || `#${e.ref}`,
    statusName: e.status_extra_info?.name || 'Novo',
    statusColor: e.color || e.status_extra_info?.color || '#a855f7',
  }));
}

export async function fetchTaigaBacklogStories(projectId: number): Promise<TaigaStory[]> {
  const us = await getJson<
    Array<{
      id: number;
      ref: number;
      subject: string;
      milestone?: number | null;
      status_extra_info?: { name?: string; color?: string; is_closed?: boolean };
    }>
  >(`/userstories?project=${projectId}&milestone__isnull=true&limit=100`);
  if (!Array.isArray(us)) return [];
  return us
    .filter((s) => s.milestone === null || s.milestone === undefined)
    .map((s) => ({
      id: s.id,
      ref: s.ref ?? 0,
      subject: s.subject || `#${s.ref}`,
      statusName: s.status_extra_info?.name || 'Backlog',
      statusColor: s.status_extra_info?.color || '#38bdf8',
      isClosed: !!s.status_extra_info?.is_closed,
    }));
}

export interface TaigaSprintTask {
  id: number;
  ref: number;
  subject: string;
  userStoryId: number | null;
  statusName: string;
  statusColor: string;
  isClosed: boolean;
  isBlocked: boolean;
}

export async function fetchTaigaSprintTasks(milestoneId: number): Promise<TaigaSprintTask[]> {
  const list = await getJson<
    Array<{
      id: number;
      ref: number;
      subject: string;
      user_story?: number | null;
      is_blocked?: boolean;
      status_extra_info?: { name?: string; color?: string; is_closed?: boolean };
    }>
  >(`/tasks?milestone=${milestoneId}&limit=200`);
  if (!Array.isArray(list)) return [];
  return list.map((tk) => ({
    id: tk.id,
    ref: tk.ref ?? 0,
    subject: tk.subject || `#${tk.ref}`,
    userStoryId: typeof tk.user_story === 'number' ? tk.user_story : null,
    statusName: tk.status_extra_info?.name || 'Backlog',
    statusColor: tk.status_extra_info?.color || '#38bdf8',
    isClosed: !!tk.status_extra_info?.is_closed,
    isBlocked: !!tk.is_blocked,
  }));
}

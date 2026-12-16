/**
 * Ranking do Kanban Rush 3D — ordenado pelo menor tempo de conclusão.
 * Registra Usuário, Personagem usado e Melhor Tempo (com fallback local).
 */

export interface KanbanRankEntry {
  rank: number;
  userId: string;
  userName: string;
  characterName: string;
  bestTimeSeconds: number;
  score: number;
  isMe: boolean;
}

export interface KanbanRankingResponse {
  me: KanbanRankEntry | null;
  ranking: KanbanRankEntry[];
}

const LOCAL_KANBAN_RANK_KEY = 'bumptop.kanban.ranking.v1';

/** Mascara CPF (11 dígitos, com ou sem pontuação) para conformidade com a LGPD. */
export function maskSensitiveUser(raw: string): string {
  const s = raw.trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length === 11 && /^[\d.\-\s]+$/.test(s)) {
    return `${digits.slice(0, 3)}.***.***-${digits.slice(9, 11)}`;
  }
  return s;
}

export function formatKanbanTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

function readLocalEntries(): KanbanRankEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_KANBAN_RANK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KanbanRankEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocalEntries(entries: KanbanRankEntry[]): void {
  try {
    localStorage.setItem(LOCAL_KANBAN_RANK_KEY, JSON.stringify(entries.slice(0, 50)));
  } catch {
    // ignore storage errors
  }
}

function buildHeaders(taigaToken?: string | null, taigaName?: string | null): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (taigaToken) headers['Authorization'] = `Bearer ${taigaToken}`;
  if (taigaName) headers['X-Taiga-Name'] = taigaName;
  return headers;
}

function getLocalKanbanRanking(currentUser?: string | null): KanbanRankingResponse {
  const list = readLocalEntries().sort(
    (a, b) => a.bestTimeSeconds - b.bestTimeSeconds || b.score - a.score,
  );
  const meKey = (currentUser || 'Você').trim().toLowerCase();
  const ranked = list.map((item, idx) => ({
    ...item,
    rank: idx + 1,
    isMe: item.userName.trim().toLowerCase() === meKey,
  }));
  const me = ranked.find((r) => r.isMe) ?? null;
  return { me, ranking: ranked };
}

export async function fetchKanbanRanking(opts?: {
  taigaToken?: string | null;
  taigaName?: string | null;
}): Promise<KanbanRankingResponse> {
  try {
    const res = await fetch('/api/kanban-ranking', {
      method: 'GET',
      credentials: 'same-origin',
      headers: buildHeaders(opts?.taigaToken, opts?.taigaName),
    });
    if (res.ok) {
      return (await res.json()) as KanbanRankingResponse;
    }
  } catch {
    // Fallback to local ranking
  }
  return getLocalKanbanRanking(opts?.taigaName);
}

export async function submitKanbanScore(opts: {
  userName: string;
  characterName: string;
  timeSeconds: number;
  score: number;
  taigaToken?: string | null;
  taigaName?: string | null;
}): Promise<KanbanRankingResponse> {
  const cleanUser = maskSensitiveUser(opts.userName.trim() || 'Jogador');
  const cleanTime = Math.max(0.01, Number(opts.timeSeconds.toFixed(2)));

  // Atualiza ranking local imediatamente
  const list = readLocalEntries();
  const idx = list.findIndex(
    (e) => e.userName.trim().toLowerCase() === cleanUser.toLowerCase(),
  );
  if (idx >= 0) {
    const prev = list[idx]!;
    if (cleanTime < prev.bestTimeSeconds) {
      list[idx] = {
        ...prev,
        characterName: opts.characterName,
        bestTimeSeconds: cleanTime,
        score: Math.max(prev.score, opts.score),
      };
    }
  } else {
    list.push({
      rank: list.length + 1,
      userId: cleanUser.toLowerCase(),
      userName: cleanUser,
      characterName: opts.characterName,
      bestTimeSeconds: cleanTime,
      score: opts.score,
      isMe: true,
    });
  }
  writeLocalEntries(list);

  try {
    const res = await fetch('/api/kanban-ranking', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildHeaders(opts.taigaToken, opts.taigaName),
      body: JSON.stringify({
        userName: cleanUser,
        characterName: opts.characterName,
        timeSeconds: cleanTime,
        score: opts.score,
      }),
    });
    if (res.ok) {
      return (await res.json()) as KanbanRankingResponse;
    }
  } catch {
    // Fallback to local ranking
  }

  return getLocalKanbanRanking(cleanUser);
}

export function renderKanbanRankingBox(
  container: HTMLElement,
  data: KanbanRankingResponse | null,
): void {
  container.innerHTML = '';

  const title = document.createElement('div');
  title.className = 'tron-ranking-title';
  title.textContent = '🏆 Ranking Kanban Rush (Melhor Tempo)';
  container.appendChild(title);

  if (data?.me) {
    const meBest = document.createElement('div');
    meBest.className = 'tron-ranking-me-best';
    meBest.textContent = `Seu recorde: ${formatKanbanTime(data.me.bestTimeSeconds)} (${data.me.characterName})`;
    container.appendChild(meBest);
  }

  if (!data || data.ranking.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tron-ranking-empty';
    empty.textContent = 'Nenhum tempo registrado ainda. Conclua uma partida!';
    container.appendChild(empty);
    return;
  }

  const table = document.createElement('div');
  table.className = 'tron-ranking-table';

  const rowGridStyle =
    'display:grid;grid-template-columns:32px minmax(0,1.25fr) minmax(0,1fr) 72px;gap:10px;align-items:center;';

  const head = document.createElement('div');
  head.className = 'tron-ranking-row head';
  head.style.cssText = rowGridStyle;
  head.innerHTML =
    '<span>#</span>' +
    '<span>USUÁRIO</span>' +
    '<span>PERSONAGEM</span>' +
    '<span style="text-align:right;">TEMPO</span>';
  table.appendChild(head);

  for (const r of data.ranking.slice(0, 10)) {
    const row = document.createElement('div');
    row.className = r.isMe ? 'tron-ranking-row me' : 'tron-ranking-row';
    row.style.cssText = rowGridStyle;

    const cPos = document.createElement('span');
    cPos.textContent = r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1]! : `${r.rank}º`;

    const cUser = document.createElement('span');
    cUser.className = 'tron-ranking-nick';
    cUser.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    cUser.textContent = maskSensitiveUser(r.userName);

    const cChar = document.createElement('span');
    cChar.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    cChar.textContent = r.characterName;

    const cTime = document.createElement('span');
    cTime.className = 'tron-ranking-score';
    cTime.style.textAlign = 'right';
    cTime.textContent = formatKanbanTime(r.bestTimeSeconds);

    row.append(cPos, cUser, cChar, cTime);
    table.appendChild(row);
  }

  container.appendChild(table);
}

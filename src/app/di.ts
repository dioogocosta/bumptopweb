/**
 * Composition root â€” fio todos os adapters nos ports do core.
 *
 * Ã‰ o ÃšNICO lugar que conhece implementaÃ§Ãµes concretas (Rapier, three, SQLite,
 * Pointer, DOM). O `core` continua puro. Em Tauri/Electron, troca-se sÃ³ aqui.
 */
import { World } from '@core/world';
import type { Vec3, BoxEntityData } from '@core/model/types';
import { rotateVec3ByQuat } from '@core/util/math';
import type { ContextMenuItem, IFileSystem, IRepo, InputAction } from '@core/ports/index';
import { isLang, setLang, t } from '@core/i18n/i18n';
import { RapierPhysics } from '@physics/rapier/rapierPhysics';
import { ThreeRenderer } from '@render/three/threeRenderer';
import { BlueprintOverlay } from '@render/three/BlueprintOverlay';
import { SqliteRepo } from '@persistence/sqlite/sqliteRepo';
import { PointerInput } from '@input/pointer/pointerInput';
import { DomOverlay } from '@overlay/overlay';
import { CloudflareAuth } from '@auth/cloudflareAuth';
import {
  TaigaError,
  fetchTaigaStories,
  fetchSprintStories,
  fetchTaigaSprints,
  fetchTaigaProjects,
  fetchTaigaEpics,
  fetchTaigaBacklogStories,
  fetchTaigaSprintTasks,
  pickMyProjects,
  resolveProjectId,
  initTaigaTokenFromUrl,
  fetchStoryDetail,
  fetchTaigaMe,
  getTaigaToken,
  setTaigaToken,
  loginTaiga,
  changeTaigaPassword,
  type TaigaUser,
} from '@taiga/taiga';
import { makeNoteTexture, makeTaigaCardTexture } from './noteTexture';
import { isImagePath } from '../fs/thumbnails';
import { MainLoop } from './main-loop';
import { DEFAULT_ROOM, TypeFlags } from '@core/model/types';
import { THEMES } from '@core/theme/theme';
import { FsAccessFileSystem } from '@fs/fsAccess';
import { OpfsFileSystem } from '@fs/opfsFs';
import { iconForExt } from '@fs/fileIcons';
import { FileService } from './fileService';
import { BuildingView } from '../building/BuildingView';

export interface AppContext {
  world: World;
  repo: IRepo;
  loop: MainLoop;
  files: FileService;
  renderer: ThreeRenderer;
  overlay: DomOverlay;
  /** PR27 â€” auth/nuvem (Cloudflare D1 via Pages Functions same-origin). */
  auth: CloudflareAuth;
  dispose(): void;
}

/** ProjeÃ§Ã£o screen â†’ ponto no plano do piso (y=0), p/ picking e arraste. */
function makeFloorResolver(renderer: ThreeRenderer): (s: { x: number; y: number }) => Vec3 {
  return (s) => {
    const { origin, direction } = renderer.screenToRay(s);
    // InterseÃ§Ã£o com o plano y = 0
    if (Math.abs(direction.y) < 1e-6) return { x: origin.x, y: 0, z: origin.z };
    const t = -origin.y / direction.y;
    if (t < 0) return { x: origin.x, y: 0, z: origin.z };
    return {
      x: origin.x + direction.x * t,
      y: 0,
      z: origin.z + direction.z * t,
    };
  };
}

export async function createApp(sceneRoot: HTMLElement, overlayRoot: HTMLElement): Promise<AppContext> {
  initTaigaTokenFromUrl();
  const renderer = new ThreeRenderer();
  await renderer.init(sceneRoot, DEFAULT_ROOM);
  const blueprint = new BlueprintOverlay(renderer.getScene());

  const physics = new RapierPhysics();
  const repo = new SqliteRepo();
  await repo.init();

  // Idioma (i18n): setting persistido â†’ detecÃ§Ã£o do navegador â†’ pt-BR
  const storedLang = await repo.getSetting<string>('lang', '');
  let lang = storedLang;
  if (!isLang(lang)) {
    lang =
      typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('en')
        ? 'en'
        : 'pt-BR';
    void repo.setSetting('lang', lang);
  }
  setLang(lang);
  document.documentElement.lang = lang;

  // Textos da UI estÃ¡tica (index.html) no idioma ativo
  const pwaLabel = document.querySelector('#pwa-toast span');
  if (pwaLabel) pwaLabel.textContent = t('pwa.update');
  const pwaRefresh = document.getElementById('pwa-refresh');
  if (pwaRefresh) pwaRefresh.textContent = t('pwa.refresh');
  const pwaDismiss = document.getElementById('pwa-dismiss');
  if (pwaDismiss) pwaDismiss.textContent = t('pwa.dismiss');

  const overlay = new DomOverlay(overlayRoot);

  const world = new World({ physics, renderer, overlay });
  await world.init();
  // PR9/PR12 â€” a nota Ã© DESENHADA no papel (textura na face de cima): o
  // provider recebe o meta inteiro (tÃ­tulo/cor/lembrete/desenho) e pode
  // devolver Promise (o desenho carrega async).
  world.setNoteTextureProvider((meta) =>
    makeNoteTexture({
      text: (meta.noteText as string) ?? '',
      title: (meta.noteTitle as string) ?? undefined,
      bg: (meta.noteBg as string) ?? undefined,
      drawing: (meta.noteDrawing as string) ?? undefined,
      reminder: typeof meta.noteReminder === 'number' ? (meta.noteReminder as number) : undefined,
    }),
  );

  // PR4.11 â€” card do Taiga: face superior desenhada com quebra de linha do tÃ­tulo completo
  world.setTaigaTextureProvider((meta, showTitle) =>
    makeTaigaCardTexture({
      ref: (meta.taigaRef as number) ?? 0,
      subject: (meta.taigaSubject as string) ?? '',
      statusName: (meta.taigaStatus as string) ?? '',
      statusColor: (meta.taigaStatusColor as string) ?? '#8b5cf6',
      showTitle,
    }),
  );

  // PR4.11 fix â€” re-sync automÃ¡tico de cards Taiga "velhos" (snapshot prÃ©-PR4.11)
  world.setTaigaSyncProvider(async (boxId, type) => {
    const box = world.getBox(boxId);
    if (!box || !box.taigaProject) return;
    try {
      if (type === 'backlog') {
        const stories = await fetchTaigaStories(box.taigaProject);
        world.syncBoxStories(boxId, stories);
      } else if (type === 'sprint' || type === 'kanban') {
        let milestoneId = box.taigaSprintId;
        if (!milestoneId) {
          const projectId = await resolveProjectId(box.taigaProject);
          const sprints = await fetchTaigaSprints(projectId);
          const active = sprints.find((s) => !s.closed) ?? sprints[0];
          if (!active) return;
          milestoneId = active.id;
        }
        const stories = await fetchSprintStories(milestoneId);
        world.syncSprintStories(boxId, stories, milestoneId);
      }
    } catch {
      // Silencioso: o usuÃ¡rio pode clicar no andar novamente p/ forÃ§ar sync
    }
  });

  // Tema persistido (settings) â€” aplica no renderer
  const themeIdx = await repo.getSetting<number>('themeIndex', 0);
  const activeTheme = THEMES[themeIdx % THEMES.length];
  world.setTheme(activeTheme);
  overlay.setThemeActive(activeTheme.name);

  // Nomes dos arquivos (rÃ³tulos) â€” preferÃªncia persistida no menu do chÃ£o
  const showNames = await repo.getSetting<boolean>('showNames', true);
  world.setShowNames(showNames);

  // Filesystem (M2): Modo A (FS Access) com fallback Modo B (OPFS)
  const fs: IFileSystem = new FsAccessFileSystem(new OpfsFileSystem());
  await fs.requestDirectory().catch(() => false);
  const files = new FileService(world, fs, repo);

  // PR27 â€” auth (Cloudflare D1 via Pages Functions same-origin `/api/*`).
  // Sem a API (D1 nÃ£o configurado/offline), tudo degrada: o app segue 100%
  // funcional em modo local (OPFS), como sempre.
  const auth = new CloudflareAuth();

  // PR4.5 â€” Backlog (Taiga): sincroniza uma caixa backlog com as user
  // stories PÃšBLICAS do projeto configurado (sÃ³ leitura; erro vira toast).
  // Chamada ao entrar na caixa (prÃ©dio/painel) e ao criÃ¡-la.
  async function syncBacklog(boxId: string): Promise<void> {
    const box = world.getBox(boxId);
    if (!box || box.type !== 'backlog') return;
    overlay.hideSprintBadge();
    if (!box.taigaProject) {
      overlay.toast(t('toast.backlogNoSlug'));
      return;
    }
    try {
      const stories = await fetchTaigaStories(box.taigaProject);
      const n = world.syncBoxStories(boxId, stories);
      if (n === 0) overlay.toast(t('toast.backlogEmpty', { slug: box.taigaProject }));
      else if (n > 0) {
        overlay.toast(t('toast.backlogSynced', { name: box.name, n }));
        await repo.saveScene(world.toSnapshot()).catch(() => {});
        void flushCloudSyncNow();
      }
    } catch (err) {
      overlay.toast(err instanceof TaigaError ? t(err.message) : t('ui.taiga.httpError'));
    }
  }

  async function loadTaigaBoardIntoBox(boxId: string, forcedSlug?: string, forcedSprintId?: number): Promise<void> {
    if (!getTaigaToken()) {
      overlay.toast(t('toast.taigaNeedAuth'));
      return;
    }
    const box = world.getBox(boxId);
    if (!box) return;
    try {
      let slug = forcedSlug || box.taigaProject;
      if (!slug) {
        const my = pickMyProjects(await fetchTaigaProjects());
        slug = my[0]?.slug;
      }
      if (!slug) {
        overlay.toast(t('toast.backlogNoSlug'));
        return;
      }
      box.taigaProject = slug;
      if (!box.rooms || box.rooms.length < 7 || box.category !== 'taiga') {
        world.applyBoxTemplate(boxId, 'taiga');
      }
      const updatedBox = world.getBox(boxId)!;
      const rooms = updatedBox.rooms ?? [];
      const projectId = await resolveProjectId(slug);
      const [epics, backlogStories, sprints] = await Promise.all([
        fetchTaigaEpics(projectId),
        fetchTaigaBacklogStories(projectId),
        fetchTaigaSprints(projectId),
      ]);
      const activeSprint =
        (forcedSprintId ? sprints.find((s) => s.id === forcedSprintId) : undefined) ??
        sprints.find((s) => !s.closed) ??
        sprints.find((s) => s.id === updatedBox.taigaSprintId) ??
        sprints[0];
      if (activeSprint) {
        updatedBox.taigaSprintId = activeSprint.id;
        updatedBox.taigaSprintName = activeSprint.name;
      }
      const [sprintStories, sprintTasks] = activeSprint
        ? await Promise.all([
            fetchSprintStories(activeSprint.id),
            fetchTaigaSprintTasks(activeSprint.id),
          ])
        : [[], []];

      // Remove cards antigos desta caixa importados de outro projeto/sprint para evitar acúmulo
      for (const o of world.listObjects()) {
        if (o.meta?.boxId === boxId && typeof o.meta?.taigaBoardKey === 'string') {
          world.removeObject(o.id);
        }
      }

      const findRoom = (matcher: (r: (typeof rooms)[number]) => boolean) =>
        rooms.find(matcher) ?? rooms[0];

      const placeAt = (
        wx: number,
        wz: number,
        spec: {
          id: number;
          ref: number;
          subject: string;
          statusName: string;
          statusColor: string;
          itemType: 'userstory' | 'epic' | 'task';
          description?: string;
          boardKey: string;
        },
      ): string =>
        world.addTaigaCard(
          boxId,
          { x: wx, z: wz },
          {
            ...spec,
            projectSlug: slug!,
          },
        );

      const placeCard = (
        rm: (typeof rooms)[number] | undefined,
        spec: {
          id: number;
          ref: number;
          subject: string;
          statusName: string;
          statusColor: string;
          itemType: 'userstory' | 'epic' | 'task';
          description?: string;
          boardKey: string;
        },
        idx: number,
        total: number,
      ): string => {
        const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(Math.max(1, total)))));
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const rows = Math.max(1, Math.ceil(total / cols));
        const cellW = rm ? (rm.w - 14) / cols : 24;
        const cellD = rm ? (rm.d - 16) / rows : 24;
        const lx = rm ? rm.x - (rm.w - 14) / 2 + cellW * (col + 0.5) : 0;
        const lz = rm ? rm.z - (rm.d - 16) / 2 + cellD * (row + 0.5) : 0;
        return placeAt(updatedBox.pos.x + lx, updatedBox.pos.z + lz, spec);
      };

      const epicsRoom = findRoom((r) => r.kind === 'taiga-epics' || r.name.includes('picos'));
      epics.forEach((ep, i) => {
        placeCard(
          epicsRoom,
          {
            id: ep.id,
            ref: ep.ref,
            subject: ep.subject,
            statusName: ep.statusName,
            statusColor: ep.statusColor || '#a855f7',
            itemType: 'epic',
            boardKey: `epic:${ep.id}`,
          },
          i,
          epics.length,
        );
      });

      const backlogRoom = findRoom((r) => r.kind === 'taiga-backlog' || r.name.includes('Backlog ('));
      backlogStories.forEach((us, i) => {
        placeCard(
          backlogRoom,
          {
            id: us.id,
            ref: us.ref,
            subject: us.subject,
            statusName: us.statusName,
            statusColor: us.statusColor || '#38bdf8',
            itemType: 'userstory',
            boardKey: `backlog-us:${us.id}`,
          },
          i,
          backlogStories.length,
        );
      });

      const sprintCols = rooms.filter((r) => r.kind === 'taiga-sprint-col');
      const huRoom = sprintCols[0] ?? findRoom((r) => r.name.includes('HUs'));
      const spBacklogRoom = sprintCols[1] ?? findRoom((r) => r.name.includes('Sprint') && r.name.includes('Backlog'));
      const spExecRoom = sprintCols[2] ?? findRoom((r) => r.name.includes('Execu'));
      const spImpedRoom = sprintCols[3] ?? findRoom((r) => r.name.includes('Imped'));
      const spDoneRoom = sprintCols[4] ?? findRoom((r) => r.name.includes('Concl'));

      const classifyTaskCol = (tk: (typeof sprintTasks)[number]) => {
        const st = tk.statusName.toLowerCase();
        if (tk.isBlocked || st.includes('imped') || st.includes('block')) {
          return { rm: spImpedRoom, color: '#f87171' };
        }
        if (tk.isClosed || st.includes('concl') || st.includes('done') || st.includes('closed') || st.includes('fech')) {
          return { rm: spDoneRoom, color: '#4ade80' };
        }
        if (st.includes('exec') || st.includes('andamento') || st.includes('progress') || st.includes('atend') || st.includes('doing')) {
          return { rm: spExecRoom, color: '#facc15' };
        }
        return { rm: spBacklogRoom, color: '#94a3b8' };
      };

      // Alinha cada HU da Sprint em uma linha horizontal atravessando as 5 colunas (1:N com suas tarefas)
      const totalRows = Math.max(1, sprintStories.length);
      const rowHeight = huRoom ? (huRoom.d - 14) / totalRows : 20;
      const startZ = huRoom ? updatedBox.pos.z + huRoom.z - (huRoom.d - 14) / 2 : updatedBox.pos.z;

      sprintStories.forEach((us, rowIdx) => {
        const rowZ = startZ + rowHeight * (rowIdx + 0.5);
        const huX = updatedBox.pos.x + (huRoom?.x ?? 0);
        const huObjId = placeAt(huX, rowZ, {
          id: us.id,
          ref: us.ref,
          subject: us.subject,
          statusName: us.statusName,
          statusColor: us.statusColor || '#38bdf8',
          itemType: 'userstory',
          boardKey: `sprint-us:${us.id}`,
        });

        const rowTasks = sprintTasks.filter((t) => t.userStoryId === us.id);
        const byCol = new Map<string, typeof rowTasks>();
        for (const tk of rowTasks) {
          const c = classifyTaskCol(tk);
          const colId = c.rm?.id ?? 'default';
          const list = byCol.get(colId) ?? [];
          list.push(tk);
          byCol.set(colId, list);
        }

        for (const colTasks of byCol.values()) {
          const n = colTasks.length;
          colTasks.forEach((tk, kIdx) => {
            const c = classifyTaskCol(tk);
            const colRm = c.rm;
            if (!colRm) return;
            const spread = n > 1 ? (kIdx - (n - 1) / 2) * Math.min(10, (colRm.w - 8) / n) : 0;
            const tx = updatedBox.pos.x + colRm.x + spread;
            const taskObjId = placeAt(tx, rowZ, {
              id: tk.id,
              ref: tk.ref,
              subject: tk.subject,
              statusName: tk.isBlocked ? `${tk.statusName} [IMPEDIMENTO]` : tk.statusName,
              statusColor: c.color,
              itemType: 'task',
              boardKey: `task:${tk.id}`,
            });
            world.addLink({
              fromType: 'object',
              fromId: huObjId,
              toType: 'object',
              toId: taskObjId,
              label: `#${tk.ref}`,
              color: c.color,
            });
          });
        }
      });

      blueprint.sync(world);
      refreshBoxes();
      void flushCloudSyncNow();
      overlay.toast(
        t('toast.taigaBoardLoaded', {
          epics: epics.length,
          stories: backlogStories.length + sprintStories.length,
          tasks: sprintTasks.length,
        }),
      );
    } catch (err) {
      overlay.toast(err instanceof TaigaError ? t(err.message) : t('ui.taiga.httpError'));
    }
  }

  // PR4.6/PR4.15 â€” Sprint (Taiga): sincroniza uma caixa sprint com a sprint ativa ou selecionada.
  async function syncSprint(boxId: string, forcedSprintId?: number, forcedSprintName?: string): Promise<void> {
    const box = world.getBox(boxId);
    if (!box || (box.type !== 'sprint' && box.type !== 'kanban')) {
      overlay.hideSprintBadge();
      return;
    }
    if (!box.taigaProject) {
      overlay.toast(t('toast.backlogNoSlug'));
      overlay.hideSprintBadge();
      return;
    }
    try {
      let milestoneId = forcedSprintId ?? box.taigaSprintId;
      let sprintName = forcedSprintName ?? box.taigaSprintName;
      if (!milestoneId) {
        const projectId = await resolveProjectId(box.taigaProject);
        const sprints = await fetchTaigaSprints(projectId);
        const active = sprints.find((s) => !s.closed) ?? sprints[0];
        if (!active) {
          overlay.toast(t('toast.backlogEmpty', { slug: box.taigaProject }));
          overlay.setSprintBadge('Sem sprints', false);
          return;
        }
        milestoneId = active.id;
        sprintName = active.name;
      }
      const stories = await fetchSprintStories(milestoneId);
      const n = world.syncSprintStories(boxId, stories, milestoneId, sprintName);
      overlay.setSprintBadge(sprintName || `Sprint #${milestoneId}`, true);
      if (n === 0) overlay.toast(t('toast.backlogEmpty', { slug: box.taigaProject }));
      else if (n > 0) {
        overlay.toast(t('toast.backlogSynced', { name: box.name, n }));
        await repo.saveScene(world.toSnapshot()).catch(() => {});
        void flushCloudSyncNow();
      }
    } catch (err) {
      overlay.toast(err instanceof TaigaError ? t(err.message) : t('ui.taiga.httpError'));
    }
  }

  // PR4.15 â€” Abre o seletor modal de Sprints do projeto vinculado Ã  caixa
  async function openSprintSelector(boxId: string): Promise<void> {
    const box = world.getBox(boxId);
    if (!box || !box.taigaProject) {
      overlay.toast(t('toast.backlogNoSlug'));
      return;
    }

    overlay.toast(t('ui.sprintLoading'));
    try {
      const projectId = await resolveProjectId(box.taigaProject);
      const sprints = await fetchTaigaSprints(projectId);
      if (sprints.length === 0) {
        overlay.toast(t('ui.sprintNoSprints'));
        return;
      }

      overlay.showSprintPickerModal({
        boxName: box.name,
        projectName: box.taigaProject,
        currentSprintId: box.taigaSprintId,
        sprints,
        onSelect: async (selected) => {
          world.setBoxSprint(box.id, selected.id, selected.name);
          await syncSprint(box.id, selected.id, selected.name);
          await repo.saveScene(world.toSnapshot()).catch(() => {});
          overlay.toast(t('toast.sprintChanged', { name: selected.name }));
        },
      });
    } catch (err) {
      overlay.toast(err instanceof TaigaError ? t(err.message) : t('ui.taiga.httpError'));
    }
  }

  // PR4.4 â€” Building View: prÃ©dio 3D com andares = caixas (primeira tela ao carregar)
  const buildingHost = document.body || sceneRoot;
  const buildingView = new BuildingView();
  buildingView.mount(buildingHost);
  buildingView.setBoxes(world.listBoxes());
  buildingView.selectFloor(world.getCurrentBoxId());

  // A primeira tela a ser renderizada Ã© sempre o prÃ©dio 3D
  const skipBuilding =
    typeof window !== 'undefined' &&
    window.location.search.includes('nobuilding=1');

  // â”€â”€ Dashboard: stats, busca global e dots de match â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // PR4.16 â€” persistÃªncia TRAVADA enquanto o muro de login estÃ¡ de pÃ©: sem
  // isso o flush de 2 s (e o PUT da nuvem) gravaria o mundo ZERADO por cima
  // da cena do usuÃ¡rio â€” logout nunca pode apagar dado salvo.
  let persistLocked = false;
  /** Timer do PUT pendente na nuvem (declarado cedo p/ o muro cancelÃ¡-lo). */
  let cloudSyncTimer = 0;

  // PR4.16 â€” duas visÃµes do mesmo app: prÃ©dio 1 = PESSOAL (caixas locais,
  // dados gravados na conta) e prÃ©dio 2 = TRABALHO (projetos do Taiga).
  // O snapshot guarda as DUAS; a visÃ£o ativa decide o que a UI mostra.
  let viewMode: 'personal' | 'work' = 'personal';
  /** Slugs dos projetos do Taiga dos quais sou membro (null = sem Taiga). */
  let mySlugs: Set<string> | null = null;
  /** Caixas da visÃ£o ativa â€” o que lista, pilha 3D, busca e resumo mostram. */
  let viewBoxes: BoxEntityData[] = [];

  const updateBuildingStats = () => {
    const rawStats = world.getBoxStats();
    const boxes = (viewBoxes.length > 0 ? viewBoxes : world.listBoxes()).map((box) => {
      const s = rawStats.find((r) => r.boxId === box.id);
      return {
        boxId:     box.id,
        notes:     s?.notes     ?? 0,
        photos:    s?.photos    ?? 0,
        documents: s?.documents ?? 0,
        others:    s?.others    ?? 0,
        noteItems: s?.noteItems ?? [],
      };
    });
    buildingView.setStats({ boxes });
  };

  /**
   * PR4.16 â€” recalcula as caixas visÃ­veis (isolamento Taiga Ã— visÃ£o ativa)
   * e sincroniza lista, pilha 3D, resumo e botÃ£o ðŸ /ðŸ¢ do HUD.
   */
  const isWorkBox = (b: BoxEntityData): boolean => {
    if (b.viewScope === 'work') return true;
    if (b.viewScope === 'personal') return false;
    return !!(
      b.taigaProject ||
      b.category === 'taiga' ||
      b.category === 'negocio' ||
      b.type === 'backlog' ||
      b.type === 'sprint'
    );
  };

  const refreshBoxes = (): void => {
    const base = world
      .listBoxes()
      .filter((b) => mySlugs === null || !b.taigaProject || mySlugs.has(b.taigaProject));
    let vis =
      viewMode === 'work'
        ? base.filter((b) => isWorkBox(b))
        : base.filter((b) => !isWorkBox(b));
    if (viewMode === 'work' && vis.length === 0) {
      viewMode = 'personal';
      vis = base.filter((b) => !isWorkBox(b));
    }
    viewBoxes = vis;
    // Caixa ativa fora da visÃ£o atual? Pula para a primeira da visÃ£o â€”
    // senÃ£o a pessoa ficaria "dentro" de um prÃ©dio que nÃ£o estÃ¡ na lista.
    if (vis.length > 0 && !vis.some((b) => b.id === world.getCurrentBoxId())) {
      world.setCurrentBox(vis[0]!.id);
    }
    buildingView.setBoxes(vis);
    buildingView.setLinks(world.listLinks());
    buildingView.selectFloor(world.getCurrentBoxId());
    updateBuildingStats();
    overlay.setViewMode(viewMode);
  };
  updateBuildingStats();

  // PR4.12 â€” Abre o modal de perfil de usuÃ¡rio unificado
  async function openUserProfileModal(): Promise<void> {
    const customAvatar = await repo.getSetting<string | null>('userAvatar', null);
    const me = await fetchTaigaMe().catch(() => null);
    const token = getTaigaToken();
    const isAuth = !!me || !!auth.current();

    overlay.showUserProfileModal({
      name: me?.fullName || me?.username || auth.current()?.email || 'Visitante',
      email: me?.email || auth.current()?.email,
      username: me?.username,
      photo: customAvatar || me?.photo || null,
      isAuth,
      taigaConnected: !!token && !!me,
      onChangePhoto: (dataUrl) => {
        void repo.setSetting('userAvatar', dataUrl);
        buildingView.setUserProfile({
          name: me?.fullName || me?.username || 'UsuÃ¡rio',
          email: me?.email,
          photo: dataUrl,
          isAuth: true,
        });
        overlay.toast(t('ui.profile.changePhoto') + ': ' + t('ui.profile.passSuccess'));
      },
      onChangePassword: async (curPass, newPass) => {
        try {
          await changeTaigaPassword(curPass, newPass);
          return { ok: true };
        } catch (err: unknown) {
          const msg = err instanceof TaigaError ? t(err.message) : t('ui.taiga.httpError');
          return { ok: false, error: msg };
        }
      },
      onSignOut: () => {
        signOutReal();
      },
      onConnectTaiga: async (user, pass, tok) => {
        try {
          if (user && pass) {
            const newToken = await loginTaiga(user, pass);
            setTaigaToken(newToken);
          } else if (tok) {
            setTaigaToken(tok);
          }
          const newMe = await fetchTaigaMe();
          if (newMe) {
            overlay.toast(`${t('ui.taiga.authSuccess')} (${newMe.fullName})`);
            forceWall = false; // conexÃ£o Taiga = sessÃ£o â†’ muro pode descer
            void initUserBuilding();
            return { ok: true };
          } else {
            setTaigaToken(null);
            return { ok: false, error: t('ui.taiga.invalidCredentials') };
          }
        } catch (err: unknown) {
          setTaigaToken(null);
          const msg = err instanceof TaigaError ? t(err.message) : t('ui.taiga.invalidCredentials');
          return { ok: false, error: msg };
        }
      },
      // PR4.12 fix â€” login/cadastro com conta do app (cloudflareAuth)
      onAppAuth: async (email, password) => {
        try {
          const res = await auth.signIn(email, password);
          if (res.ok) {
            overlay.toast(t('toast.authWelcome', { email: auth.current()!.email }));
            forceWall = false; // login explÃ­cito â†’ muro pode descer
            void initUserBuilding();
            return { ok: true };
          }
          return { ok: false, error: res.error };
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : t('toast.authFailed');
          return { ok: false, error: msg };
        }
      },
      loadTronHistory: async () => {
        if (!isAuth) return null;
        const { fetchTronMatchHistory } = await import('../game/tronMultiplayer');
        return fetchTronMatchHistory({
          taigaToken: token,
          taigaName: me?.fullName || me?.username || null,
        });
      },
      cloudSync: auth.current()
        ? {
            checkCloud: async () => {
              const remote = await auth.getRemoteScene();
              if (!remote) return { ok: true, objects: 0, notes: 0, boxes: 0 };
              const notes = remote.objects.filter(
                (o) => typeof o.meta?.noteText === 'string',
              ).length;
              return {
                ok: true,
                objects: remote.objects.length,
                notes,
                boxes: remote.boxes?.length ?? 0,
              };
            },
            saveNow: async () => {
              const snap = world.toSnapshot();
              const notes = snap.objects.filter(
                (o) => typeof o.meta?.noteText === 'string',
              ).length;
              const ok = await auth.putRemoteScene(snap);
              return { ok, objects: snap.objects.length, notes };
            },
            listBackups: () => auth.listSceneBackups(),
            restoreBackup: async (backupId) => {
              const snap = await auth.getSceneBackup(backupId);
              if (!snap || !Array.isArray(snap.objects)) return { ok: false, objects: 0 };
              world.loadSnapshot(snap);
              await repo.saveScene(world.toSnapshot()).catch(() => {});
              await auth.putRemoteScene(world.toSnapshot()).catch(() => false);
              overlay.toast(
                t('ui.profile.cloudBackupRestored', { objects: snap.objects.length }),
              );
              return { ok: true, objects: snap.objects.length };
            },
          }
        : undefined,
    });
  }

  // PR4.12 â€” Carrega o PrÃ©dio 3D do UsuÃ¡rio com tela de loading e sincronizaÃ§Ã£o automÃ¡tica
  // PR4.14 â€” Muro de login: sem sessÃ£o confirmada NADA Ã© carregado (nem cena,
  // nem caixas, nem o demo) â€” e o modal de login/cadastro abre na cara.
  let loginWalled = false;
  /**
   * PR4.16 â€” muro FORÃ‡ADO: alguÃ©m saiu do sistema e o backend nÃ£o deu para
   * confirmar a sessÃ£o (API fora / cookie ainda valendo). Sem este flag o
   * fail-open do PR4.14 religaria a cena â€” e o pedido Ã© claro: depois de
   * sair, sÃ³ pode sobrar a tela de login.
   */
  let forceWall = false;

  /**
   * PR4.16 â€” muro de login REAL: nada do prÃ©dio/caixas fica visÃ­vel nem
   * clicÃ¡vel (vÃ©u cobre cena e HUD, sÃ³ o modal de login fica por cima) e o
   * mundo em memÃ³ria Ã© zerado. O que estÃ¡ SALVO nÃ£o Ã© tocado: a persistÃªncia
   * fica travada atÃ© o prÃ³ximo login, para o flush de 2 s nunca gravar o
   * mundo limpo por cima da cena do usuÃ¡rio.
   */
  const raiseLoginWall = (): void => {
    loginWalled = true;
    persistLocked = true;
    if (cloudSyncTimer) {
      window.clearTimeout(cloudSyncTimer);
      cloudSyncTimer = 0;
    }

    // Mundo em memÃ³ria zerado: nenhuma caixa nem objeto para ver/clicar
    for (const o of world.listObjects()) world.removeObject(o.id);
    for (const b of world.listBoxes()) {
      if (b.id === 'box-default') continue; // sala raiz nÃ£o Ã© removÃ­vel
      world.removeBoxEntity(b.id);
    }

    // PrÃ©dio, painÃ©is da cena e demais flutuantes fechados
    buildingView.hide();
    buildingView.closePanels();
    buildingView.hideLoading();
    overlay.hideBoxesPanel();
    overlay.hideContextMenu();
    overlay.hideThemeMenu();
    overlay.hideBuildingBack();
    overlay.hideAuthModal();
    overlay.setFavoriteFilterActive(false);
    buildingView.setFavoriteFilter(false);
    overlay.setViewSwitchVisible(false);
    overlay.setAuthState(null);

    // VÃ©u + tela de login na cara (abas Conta do BumpTop Ã— Taiga FNDE)
    overlay.setAuthWall(true);
    void openUserProfileModal();
  };

  /** PR4.16 â€” sair do sistema: muro na hora e sÃ³ depois confirma com o backend. */
  const signOutReal = (): void => {
    setTaigaToken(null);
    forceWall = true;
    raiseLoginWall();
    overlay.toast(t('ui.taiga.tokenRemoved'));
    void auth
      .signOut()
      .catch(() => {})
      .then(() => initUserBuilding()); // sessÃ£o confirmada ou nÃ£o, o muro fica
  };

  async function initUserBuilding(): Promise<void> {
    // Com ?nobuilding=1 o prÃ©dio fica invisÃ­vel (container opacity 0), mas o
    // loadingOverlay Ã© filho dele com pointer-events:auto â†’ bloqueava a cena
    // inteira nos ~1.5s iniciais (cliques do menu de contexto "nÃ£o abriam").
    if (!skipBuilding) {
      buildingView.showLoading(t('ui.building.loading'), t('ui.building.loadingSub'));
    }

    // 1) SessÃµes ANTES de qualquer carga de cena (Ã© o que decide o muro)
    initTaigaTokenFromUrl();
    const token = getTaigaToken();
    let me: TaigaUser | null = null;
    if (token) {
      try {
        me = await fetchTaigaMe();
      } catch {}
    }
    const appSession = auth.current() ?? (await auth.getSession().catch(() => null));

    // Visitante CONFIRMADO = sem Taiga, sem conta e o backend de auth respondeu
    // dizendo "nÃ£o autenticado". Sem backend (dev/preview sem /api, rede fora)
    // a sessÃ£o fica indeterminada â†’ fail-open, segue o modo demo normal.
    // `forceWall` cobre o caso de saÃ­da do sistema com a API fora: aÃ­ o muro
    // nÃ£o depende da confirmaÃ§Ã£o do backend.
    if (forceWall || (!me && !appSession && auth.isSessionKnown())) {
      raiseLoginWall();
      return; // sem snapshot, sem seedDemoScene, sem caixas: visitante vÃª zero
    }

    // 2) Carrega cena persistida (sÃ³ autenticados chegam aqui)
    //    Quando hÃ¡ conta do app logada, a nuvem tem prioridade sobre o cache local/demo.
    const currentOwner = appSession
      ? `app:${appSession.email}`
      : me
        ? `taiga:${me.id}`
        : 'anon';
    const prevOwner = typeof localStorage !== 'undefined' ? localStorage.getItem('bumptop.sceneOwner') : null;
    const switchedAccount = !!prevOwner && prevOwner !== currentOwner;
    if (switchedAccount) {
      for (const o of world.listObjects()) world.removeObject(o.id);
      for (const b of world.listBoxes()) {
        if (b.id !== 'box-default') world.removeBoxEntity(b.id);
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('bumptop.sceneOwner', currentOwner);
    }

    let loadedFromCloud = false;
    if (appSession) {
      try {
        const remote = await auth.getRemoteScene();
        const remoteHasBoxes = !!(remote && Array.isArray(remote.boxes) && remote.boxes.length > 1);
        if (remote && ((Array.isArray(remote.objects) && remote.objects.length > 0) || remoteHasBoxes)) {
          world.loadSnapshot(remote);
          blueprint.sync(world);
          await repo.saveScene(world.toSnapshot()).catch(() => {});
          loadedFromCloud = true;
          overlay.toast(t('toast.cloudRestored', { n: remote.objects?.length ?? 0 }));
        } else {
          overlay.toast(t('toast.cloudEmpty'));
        }
      } catch {
        overlay.toast(t('toast.cloudCheckFailed'));
      }
    }
    if (!loadedFromCloud) {
      if (switchedAccount) {
        if (!me) seedDemoScene(world);
      } else {
        try {
          const saved = await repo.loadScene();
          const hasBoxes = !!(saved && Array.isArray(saved.boxes) && saved.boxes.length > 1);
          if (saved && ((Array.isArray(saved.objects) && saved.objects.length > 0) || hasBoxes)) {
            world.loadSnapshot(saved);
            blueprint.sync(world);
          } else if (!me) {
            seedDemoScene(world);
          }
        } catch {
          if (!me) seedDemoScene(world);
        }
      }
    }
    // Muro abaixo e persistÃªncia religada: a partir daqui a cena pode ser salva
    persistLocked = false;

    // 3) Avatar customizado salvo
    const customAvatar = await repo.getSetting<string | null>('userAvatar', null);

    // 4) Projetos do Taiga (isolamento: sÃ³ os de MEMBRO â€” o /projects tambÃ©m
    //    devolve os pÃºblicos do servidor, que nÃ£o sÃ£o "do usuÃ¡rio")
    mySlugs = null;
    if (me) {
      const photo = customAvatar || me.photo || null;
      buildingView.setUserProfile({
        name: me.fullName || me.username,
        email: me.email,
        photo,
        isAuth: true,
      });

      try {
        const allProjects = await fetchTaigaProjects();
        const projects = pickMyProjects(allProjects);
        mySlugs = new Set(projects.map((p) => p.slug));
        if (projects.length > 0) {
          let changed = false;
          const dismissedRaw =
            typeof localStorage !== 'undefined'
              ? localStorage.getItem(`bumptop.dismissedTaiga.${currentOwner}`)
              : null;
          const dismissed = new Set<string>(dismissedRaw ? (JSON.parse(dismissedRaw) as string[]) : []);
          for (const p of projects) {
            const existing = world.listBoxes().find((b) => b.taigaProject === p.slug);
            if (!existing && !dismissed.has(`backlog:${p.slug}`)) {
              const cleanName = p.name.trim();
              const boxTitle = cleanName.toLowerCase().startsWith('backlog') ? cleanName : `Backlog ${cleanName}`;
              world.addBoxEntity(boxTitle, undefined, 'backlog', p.slug);
              changed = true;
            }
          }

          // Se tem o projeto principal Marcos Prescricionais, garante também caixa de Sprint
          const marcos = projects.find((p) => p.slug.includes('marcos'));
          if (marcos && !dismissed.has(`sprint:${marcos.slug}`)) {
            const hasSprint = world.listBoxes().some(
              (b) => (b.type === 'sprint' || b.type === 'kanban') && b.taigaProject === marcos.slug,
            );
            if (!hasSprint) {
              const marcosClean = marcos.name.trim();
              const sprintTitle = marcosClean.toLowerCase().startsWith('sprint') ? marcosClean : `Sprint - ${marcosClean}`;
              world.addBoxEntity(sprintTitle, undefined, 'sprint', marcos.slug);
              changed = true;
            }
          }

          // Limpeza: caixa de projeto visÃ­vel no servidor mas do qual NÃƒO sou
          // membro (sincronizaÃ§Ãµes antigas) sai de cena â€” com os cards dentro.
          const visibleSlugs = new Set(allProjects.map((p) => p.slug));
          for (const b of world.listBoxes()) {
            if (!b.taigaProject) continue; // caixas locais/notes sÃ£o do usuÃ¡rio
            if (visibleSlugs.has(b.taigaProject) && !mySlugs.has(b.taigaProject)) {
              for (const o of world.listObjects()) {
                if (o.meta?.boxId === b.id) world.removeObject(o.id);
              }
              world.removeBoxEntity(b.id);
              changed = true;
            }
          }

          if (changed) {
            await repo.saveScene(world.toSnapshot()).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('Erro ao sincronizar projetos do Taiga no prÃ©dio:', err);
      }
    } else if (appSession) {
      // Autenticado sÃ³ na conta do app (sem Taiga) â€” cena local/demo disponÃ­vel
      buildingView.setUserProfile({
        name: appSession.email,
        email: appSession.email,
        photo: customAvatar,
        isAuth: true,
      });
    } else {
      // Fail-open sem backend: visitante em modo demo (sem dados de ninguÃ©m)
      buildingView.setUserProfile({
        name: 'Entrar / Perfil',
        photo: customAvatar,
        isAuth: false,
      });
    }

    // 5) Caixas exibidas: isolamento Taiga (sÃ³ MEUS projetos) Ã— visÃ£o ativa
    //    (prÃ©dio 1 pessoal Ã— prÃ©dio 2 trabalho). Sem Taiga, sÃ³ o pessoal.
    if (me || world.listBoxes().some(isWorkBox)) {
      const savedView = await repo.getSetting<string>('viewMode', 'personal').catch(() => 'personal');
      viewMode = savedView === 'work' ? 'work' : 'personal';
    } else {
      viewMode = 'personal';
    }
    overlay.setViewSwitchVisible(!!me || world.listBoxes().some(isWorkBox));
    refreshBoxes();

    // PR4.14/4.16 â€” saiu do muro (login/cadastro): reabre o dashboard e
    // abaixas o vÃ©u que cobria cena e HUD.
    if (loginWalled) {
      loginWalled = false;
      overlay.setAuthWall(false);
      if (!skipBuilding) buildingView.show();
    }

    // 6) Remove loading
    buildingView.hideLoading();
  }

  buildingView.onProfileClick(() => {
    void openUserProfileModal();
  });

  // Dispara a inicializaÃ§Ã£o e sincronizaÃ§Ã£o do PrÃ©dio do usuÃ¡rio
  void initUserBuilding();

  // Busca global no dashboard do prÃ©dio
  buildingView.onSearch((query) => {
    if (!query.trim()) {
      buildingView.setSearchMatches([], '');
      return;
    }
    const rawStats = world.getBoxStats();
    // PR4.16 â€” busca sÃ³ na visÃ£o ativa (pessoal Ã— trabalho): o nÃºmero do
    // andar precisa bater com a lista/pilha mostrada na tela.
    const boxes = viewBoxes.length > 0 ? viewBoxes : world.listBoxes();
    const matches: import('../building/BuildingView').SearchMatch[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      const s = rawStats.find((r) => r.boxId === box.id);
      if (!s) continue;
      const q = query.toLowerCase();
      for (const note of s.noteItems) {
        const hay = `${note.label}\n${note.text}`.toLowerCase();
        if (hay.includes(q)) {
          matches.push({ itemId: note.id, boxId: box.id, label: note.label, floorNum: i + 1 });
        }
      }
    }
    buildingView.setSearchMatches(matches, query);
  });

  // Clique em dot â†’ navega atÃ© a nota especÃ­fica
  buildingView.onItemDotClick((itemId, boxId) => {
    buildingView.hide(() => {
      overlay.hideBuildingBack();
      const box = world.getBox(boxId);
      if (box) {
        world.setCurrentBox(boxId);
        world.flyToBox(boxId);
        world.flyToObject(itemId);
        overlay.showBuildingBack();
        setTimeout(() => overlay.setZoomSliderValue(world.getCamera().distance), 600);
      }
    });
  });

  // PR4.13 â€” Ã­cones do HUD (â˜° Andares / ðŸ“Š Resumo) espelham o estado dos
  // painÃ©is: aceso = aberto. show() dispara a sincronizaÃ§Ã£o inicial.
  buildingView.onPanelsChange((floors, summary) => {
    overlay.setPanelActive('floors', floors);
    overlay.setPanelActive('summary', summary);
  });
  overlay.setPanelActive('floors', buildingView.isPanelOpen('floors'));
  overlay.setPanelActive('summary', buildingView.isPanelOpen('summary'));

  if (!skipBuilding) {
    buildingView.show();
  }
  buildingView.onFloorClick((boxId) => {
    // Fade-out prÃ©dio â†’ entra na caixa e voa a cÃ¢mera para ela
    buildingView.hide(() => {
      overlay.hideBuildingBack();
      const box = world.getBox(boxId);
      if (box) {
        world.setCurrentBox(boxId);
        world.flyToBox(boxId);
        overlay.toast(t('toast.buildingEntered', { name: box.name }));
        overlay.showBuildingBack();
        void syncBacklog(boxId); // PR4.5 â€” backlog: puxa as stories do Taiga
        void syncSprint(boxId);  // PR4.6 â€” sprint: distribui stories nas raias
        // Sincroniza barra de zoom com a distÃ¢ncia destino do flyToBox (~90)
        setTimeout(() => overlay.setZoomSliderValue(world.getCamera().distance), 600);
      }
    });
  });

  // PR4.16 â€” favorito do andar: grava no snapshot e re-renderiza a lista.
  // PersistÃªncia imediata (nÃ£o espera o SAVE_INTERVAL): o usuÃ¡rio espera
  // que a estrela sobreviva a um F5 assim que ela acende/apaga.
  buildingView.onFloorFavorite((boxId, isFavorite) => {
    if (!world.setBoxFavorite(boxId, isFavorite)) return;
    refreshBoxes();
    if (!persistLocked) repo.saveScene(world.toSnapshot()).catch(() => {});
    const box = world.getBox(boxId);
    overlay.toast(
      isFavorite
        ? t('toast.favoriteAdded', { name: box?.name ?? '' })
        : t('toast.favoriteRemoved', { name: box?.name ?? '' })
    );
  });

  // Input semÃ¢ntico: injeta o resolvedor de piso (sem three no adapter)
  const resolveFloor = makeFloorResolver(renderer);
  const input = new PointerInput(resolveFloor);
  input.attach(renderer.getCanvas());

  // Listener de aÃ§Ãµes â†’ world (e menu de contexto p/ overlay)
  // Alvo atual do menu de contexto (atualizado a cada abertura)
  let ctxTarget: string | null = null;
  // Alvos da aÃ§Ã£o: a seleÃ§Ã£o INTEIRA se o item clicado estÃ¡ nela, senÃ£o sÃ³ ele
  let ctxTargets: string[] = [];
  // Ponto de chÃ£o onde o menu foi aberto (p/ criar nota adesiva)
  let ctxFloorPoint: { x: number; y: number; z: number } | null = null;
  /** PR10 â€” alvo e tela do menu secundÃ¡rio "ConfiguraÃ§Ãµes da imagem". */
  let ctxPhotoId: string | null = null;
  let ctxScreen: { x: number; y: number } = { x: 0, y: 0 };
  // Rastreio de arraste p/ detectar "soltar em pasta" (moveInto, M2)
  let dragSourceId: string | null = null;
  let wallDrawStart: { x: number; z: number } | null = null;
  let pendingLinkSource: { type: 'object' | 'box' | 'room'; id: string } | null = null;
  /**
   * Ãšltima pasta sob o cursor durante o arraste (excluindo o arrastado).
   * A pasta Ã© empurrada pelo corpo cinemÃ¡tico do arrastado e pode deslizar
   * para fora do raio de captura antes do soltar â€” o cursor ainda conta
   * como "sobre a pasta" se estiver perto de onde ela foi vista por Ãºltimo.
   */
  let dropCandidate: { id: string; world: { x: number; y: number; z: number } } | null = null;
  /** Mesmo raio de captura do pickAt (unidades de mundo). */
  const DROP_RADIUS = 13;
  const distXZ = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
    Math.hypot(a.x - b.x, a.z - b.z);

  /** Feedback de escala (P0): limite ("nÃ£o dÃ¡ para mais!") ou % atual. */
  const toastScale = (r: {
    changed: number;
    limit: 'max' | 'min' | null;
    scale: number | null;
  }) => {
    if (r.limit === 'max') overlay.toast(t('toast.scaleMax'));
    else if (r.limit === 'min') overlay.toast(t('toast.scaleMin'));
    else if (r.changed > 0 && r.scale != null)
      overlay.toast(t('toast.scalePct', { pct: Math.round(r.scale * 100) }));
    else overlay.toast(t('toast.nothingToScale'));
  };

  /** PersistÃªncia imediata de um objeto (notas e nomes): nÃ£o espera o flush de 2 s. */
  const persistObject = (id: string) => {
    const o = world.getObject(id);
    if (o) repo.upsertObject(o).catch((e) => console.warn('save do objeto falhou', e));
  };
  /** Remove o objeto do banco logo apÃ³s apagÃ¡-lo do mundo (ex.: nota esvaziada). */
  const forgetObject = (id: string) => {
    repo.deleteObject(id).catch(() => {});
  };

  /** PR12 â€” abre o EDITOR RICO da nota (modal grande estilo Keep) e salva. */
  const openNoteEditor = (id: string, isNew = false) => {
    const o = world.getObject(id);
    if (!o) return;
    void overlay
      .editNoteRich({
        title: (o.meta.noteTitle as string) ?? '',
        text: (o.meta.noteText as string) ?? '',
        bg: (o.meta.noteBg as string) ?? undefined,
        drawing: (o.meta.noteDrawing as string) ?? null,
        reminder: typeof o.meta.noteReminder === 'number' ? (o.meta.noteReminder as number) : null,
      })
      .then((draft) => {
        // Nota NOVA vazia (sem texto, tÃ­tulo e desenho) = nÃ£o criar (Keep).
        // PR4.17 â€” nota EXISTENTE nunca Ã© apagada pelo editor: mesmo que o
        // rascunho venha vazio por qualquer motivo, a anotaÃ§Ã£o fica (em
        // branco) em vez de sumir do mundo e do banco. Perder nota Ã© pior
        // que nota em branco â€” apagar continua possÃ­vel pelo menu.
        const empty =
          draft.text.trim() === '' && draft.title.trim() === '' && draft.drawing === null;
        if (empty && isNew) {
          world.removeObject(id);
          forgetObject(id);
          overlay.toast(t('toast.noteRemoved'));
          return;
        }
        if (empty && !isNew) {
          console.warn('editor devolveu nota vazia â€” mantendo a anotaÃ§Ã£o (anti-perda PR4.17)');
        }
        world.setNoteText(id, draft.text);
        world.setNoteMeta(id, {
          noteTitle: draft.title,
          noteBg: draft.bg,
          noteReminder: draft.reminder,
          noteDrawing: draft.drawing,
        });
        // 1Âº lembrete â†’ pede permissÃ£o de notificaÃ§Ã£o (push)
        if (draft.reminder !== null && 'Notification' in window && Notification.permission === 'default') {
          void Notification.requestPermission().catch(() => {});
        }
        persistObject(id);
        if (auth.current() && !persistLocked) {
          void flushCloudSyncNow().then((ok) => {
            if (ok) overlay.toast(isNew ? `${t('toast.noteCreated')} Â· ${t('toast.noteSavedDb')}` : t('toast.noteSavedDb'));
            else overlay.toast(t('ui.profile.cloudSavedErr'));
          });
        } else if (isNew) {
          overlay.toast(t('toast.noteCreated'));
        }
      });
  };

  /** Abre um objeto: preview in-app (item 3) / importado / download / toasts. */
  const openAndShow = (id: string) => {
    void files.openObject(id).then((r) => {
      if (r.kind === 'preview') overlay.showPreview(r);
      else if (r.kind === 'imported') overlay.toast(t('toast.folderImported'));
      else if (r.kind === 'downloaded') overlay.toast(t('toast.downloading'));
      else if (r.kind === 'unsupported')
        // Objeto demo ou sem arquivo real atrÃ¡s (ex.: cena inicial) â€” antes era
        // silencioso e parecia "duplo-clique nÃ£o funciona".
        overlay.toast(t('toast.unsupportedFile'));
      else if (r.kind === 'error') overlay.toast(t('toast.openFailed'));
    });
  };

  /** PR9 â€” abre um arquivo PELO CAMINHO (itens do modal de pasta). */
  const openPathAndShow = (path: string) => {
    void files.openPath(path).then((r) => {
      if (r.kind === 'preview') overlay.showPreview(r);
      else if (r.kind === 'downloaded') overlay.toast(t('toast.downloading'));
      else if (r.kind === 'error') overlay.toast(t('toast.openFailed'));
    });
  };

  /**
   * PR9 â€” modal de vidro com o conteÃºdo de uma pasta (duplo-clique).
   * Item-pasta navega (re-render do modal); item-arquivo abre.
   */
  const showFolderContents = (path: string, fallbackName: string) => {
    // PR10 â€” id do Ã­cone da pasta (para extrair perto dela e repintar o contador)
    const dirId =
      world.listObjects().find((o) => o.meta.fsPath === path)?.id ?? undefined;
    void files.listFolder(path).then((items) => {
      overlay.showFolderModal({
        name: fallbackName,
        items,
        onOpen: (p, isDir) => {
          if (isDir) showFolderContents(p, p.split('/').pop() ?? p);
          else openPathAndShow(p);
        },
        onClose: () => {},
        // PR10 â€” excluir o arquivo de dentro da pasta (tomba + apaga)
        onDelete: (p) => {
          void files.deletePath(p).then(() => {
            if (dirId) void files.updateFolderCount(dirId);
            overlay.toast(t('toast.fileDeleted'));
            showFolderContents(path, fallbackName); // reabre atualizado
          });
        },
        // PR10 â€” tirar da pasta: move p/ a raiz e devolve o Ã­cone Ã  mesa
        onExtract: (p) => {
          void files.extractFromFolder(p, dirId).then((id) => {
            if (dirId) void files.updateFolderCount(dirId);
            if (id) persistObject(id);
            overlay.toast(t(id ? 'toast.itemExtracted' : 'toast.openFailed'));
            showFolderContents(path, fallbackName); // reabre atualizado
          });
        },
      });
    });
  };

  overlayRoot.addEventListener('ctxaction', (e) => {
    const a = (e as CustomEvent<string>).detail;
    if (a === 'open' && ctxTarget) {
      openAndShow(ctxTarget);
    } else if (a === 'photoConfig' && ctxTarget) {
      // PR10 â€” menu SECUNDÃRIO de configuraÃ§Ãµes da imagem: abre outro menu
      // de contexto com as opÃ§Ãµes da foto. O alvo fica guardado em ctxPhotoId
      // (ctxTarget Ã© limpo ao fim deste handler).
      ctxPhotoId = ctxTarget;
      const framed = world.getObject(ctxPhotoId)?.meta.photoFrame !== false;
      overlay.showContextMenu(ctxScreen, [
        {
          label: `${t('menu.photoFrame')} (${framed ? 'âœ“' : 'âœ—'})`,
          action: 'photoFrame',
        },
        { label: t('menu.scaleUp'), action: 'photoScaleUp' },
        { label: t('menu.scaleDown'), action: 'photoScaleDown' },
        { label: t('menu.rotate'), action: 'photoRotate' },
      ]);
      return; // mantÃ©m ctxPhotoId para as aÃ§Ãµes do menu secundÃ¡rio
    } else if (a === 'photoFrame' && ctxPhotoId) {
      const cur = world.getObject(ctxPhotoId)?.meta.photoFrame !== false;
      void files.applyPhotoFrame(ctxPhotoId, !cur).then((ok) => {
        overlay.toast(t(ok ? (cur ? 'toast.frameOff' : 'toast.frameOn') : 'toast.openFailed'));
      });
      ctxPhotoId = null;
    } else if ((a === 'photoScaleUp' || a === 'photoScaleDown') && ctxPhotoId) {
      toastScale(world.scaleSelection(a === 'photoScaleUp' ? 1 : -1, [ctxPhotoId]));
      ctxPhotoId = null;
    } else if (a === 'photoRotate' && ctxPhotoId) {
      world.rotateSelection(Math.PI / 4, [ctxPhotoId]);
      ctxPhotoId = null;
    } else if (a === 'saveFile' && ctxTarget) {
      // PR8: baixa uma cÃ³pia p/ a pasta Downloads (o navegador nÃ£o abre o
      // Explorer num caminho â€” isso sÃ³ num app desktop empacotado)
      void files.downloadObject(ctxTarget).then((r) => {
        if (r.kind === 'downloaded') overlay.toast(t('toast.saved', { name: r.name }));
        else if (r.kind === 'error') overlay.toast(t('toast.saveFailed'));
        else overlay.toast(t('toast.unsupportedFile'));
      });
    } else if (a === 'openDir') {
      void (async () => {
        const ok = await files.requestDirectory();
        if (!ok) {
          overlay.toast(t('toast.selectionCancelled'));
          return;
        }
        const r = await files.importDirectory();
        overlay.toast(t('toast.dirStats', { total: r.total, files: r.files, thumbs: r.thumbs }));
        await files.savePath();
      })();
    } else if (a === 'rotate' && ctxTargets.length > 0) {
      const n = world.rotateSelection(Math.PI / 4, ctxTargets);
      overlay.toast(n > 0 ? t('toast.rotated', { n }) : t('toast.nothingToGrid'));
    } else if (a === 'makePile') {
      const loose = ctxTargets.filter((id) => !world.inPile(id) && !world.isPinned(id));
      const base = world.createPileFrom(loose);
      overlay.toast(base ? t('toast.lassoPiled', { n: loose.length }) : t('toast.nothingToPile2'));
    } else if (a === 'toggleWallPin') {
      const on = world.toggleAutoWallPin();
      overlay.toast(t(on ? 'toast.wallPinOn' : 'toast.wallPinOff'));
    } else if (a === 'physicsLevel') {
      const level = world.togglePhysicsLevel();
      overlay.toast(t(level === 2 ? 'toast.physicsLevel2' : 'toast.physicsLevel1'));
    } else if (a === 'toggleShowNames') {
      const on = world.toggleShowNames();
      repo.setSetting('showNames', on).catch(() => {});
      overlay.toast(t(on ? 'toast.showNamesOn' : 'toast.showNamesOff'));
    } else if (a === 'exportScene') {
      // Backup manual da cena (itens + pilhas + notas) em JSON
      const json = JSON.stringify(world.toSnapshot());
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `bumptop-cena-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      overlay.toast(t('toast.sceneExported'));
    } else if (a === 'importScene') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.onchange = () => {
        const f = input.files?.[0];
        if (!f) return;
        void f
          .text()
          .then((txt) => {
            const snap: unknown = JSON.parse(txt);
            const objs = (snap as { objects?: unknown[] } | null)?.objects;
            if (!Array.isArray(objs)) throw new Error('formato invÃ¡lido');
            world.loadSnapshot(snap as Parameters<typeof world.loadSnapshot>[0]);
            const n = objs.length;
            return repo.saveScene(world.toSnapshot()).then(() => n);
          })
          .then((n) => overlay.toast(t('toast.sceneImported', { n })))
          .catch((e) => {
            console.warn('import falhou', e);
            overlay.toast(t('toast.sceneImportFailed'));
          });
      };
      input.click();
    } else if (a === 'delete' && ctxTargets.length > 0) {
      // Multi-select: se o item clicado estÃ¡ na seleÃ§Ã£o, exclui a seleÃ§Ã£o
      // inteira; senÃ£o sÃ³ o item clicado (Fase 7)
      const ids = ctxTargets;
      // Objetos de FS (pasta/arquivo com fsPath): o Ã­cone sai da cena E o
      // conteÃºdo Ã© apagado do sandbox (OPFS) â€” e o caminho Ã© "tombado" p/ o
      // watcher de 5 s nÃ£o recriar o Ã­cone (bug: pasta excluÃ­da ressuscitava).
      // Objetos demo (sem fsPath): sÃ³ o Ã­cone sai, como antes.
      for (const id of ids) {
        if (typeof world.getObject(id)?.meta.fsPath === 'string') void files.deleteFsObject(id);
        else world.removeObject(id);
      }
      if (ids.length > 1) overlay.toast(t('toast.deleted', { n: ids.length }));
    } else if (a === 'rename' && ctxTarget) {
      const id = ctxTarget;
      const current = world.getObject(id)?.label ?? '';
      const pos = world.getObject(id)!.pose.position;
      const screen = renderer.projectToScreen(pos);
      void overlay
        .editNote({ x: screen.x + 40, y: screen.y - 80 }, current, t('ui.namePlaceholder'))
        .then((text) => {
          const next = text.trim();
          if (next !== '' && next !== current) {
            world.renameObject(id, next);
            persistObject(id);
            overlay.toast(t('toast.renamed'));
          }
        });
    } else if (a === 'autoPile') {
      const n = world.autoStackByType();
      overlay.toast(n > 0 ? t('toast.pilesCreated', { n }) : t('toast.nothingToPile'));
    } else if (a === 'toggleAutoAlign') {
      const on = world.toggleAutoAlign();
      overlay.toast(on ? t('toast.autoAlignOn') : t('toast.autoAlignOff'));
    } else if (a === 'toggleExplodingPiles') {
      const on = world.toggleExplodingPiles();
      overlay.toast(on ? t('toast.explodingPilesOn') : t('toast.explodingPilesOff'));
    } else if (a === 'pileLayout' && ctxTarget) {
      world.togglePileLayout(ctxTarget);
    } else if (a === 'fanOut' && ctxTarget) {
      world.fanOutPile(ctxTarget);
      overlay.toast(t('toast.pileFanned'));
    } else if (a === 'breakPile' && ctxTarget) {
      world.breakPile(ctxTarget);
    } else if (a === 'shakePile' && ctxTarget) {
      world.shakePile(ctxTarget);
    } else if (a === 'pilePage' && ctxTarget) {
      world.nextPilePage(ctxTarget);
    } else if (a === 'pin' && ctxTarget) {
      const pinned = world.togglePin(ctxTarget);
      overlay.toast(pinned ? t('toast.pinned') : t('toast.unpinned'));
    } else if (a === 'gridView') {
      // P0 â€” Grid View da seleÃ§Ã£o
      const n = world.gridViewSelection(ctxTargets);
      overlay.toast(n > 0 ? t('toast.gridApplied') : t('toast.nothingToGrid'));
    } else if (a === 'sortBySize' || a === 'sortByType') {
      // P0 â€” Sort by Size / Sort by Type
      const bySize = a === 'sortBySize';
      const n = world.sortSelection(bySize ? 'size' : 'type', ctxTargets);
      overlay.toast(
        n > 0 ? t(bySize ? 'toast.sortedBySize' : 'toast.sortedByType') : t('toast.nothingToGrid'),
      );
    } else if (a === 'duplicate') {
      // P0 â€” Duplicar seleÃ§Ã£o
      const n = world.duplicateSelection(ctxTargets);
      overlay.toast(n > 0 ? t('toast.duplicated', { n }) : t('toast.nothingToDuplicate'));
    } else if (a === 'scaleUp' || a === 'scaleDown') {
      // P0 â€” Escala com feedback de limite
      toastScale(world.scaleSelection(a === 'scaleUp' ? 1 : -1, ctxTargets));
    } else if (a === 'newNote' && ctxFloorPoint) {
      // PR12 â€” cria a nota e abre o EDITOR RICO direto (modal grande)
      const id = world.addStickyNote(
        { x: ctxFloorPoint.x, y: 1.2, z: ctxFloorPoint.z },
        '',
      );
      openNoteEditor(id, true);
    } else if (a === 'newFolder' && ctxFloorPoint) {
      // Pasta virtual na cena (item 6): diretÃ³rio no FS + Ã­cone de pasta
      void files.createFolder(t('menu.newFolderName'), ctxFloorPoint).then((r) => {
        if (!r) overlay.toast(t('toast.folderCreateFailed'));
        else {
          persistObject(r.id);
          overlay.toast(t('toast.folderCreated', { name: r.name }));
        }
      });
    } else if (a === 'editNote' && ctxTarget && world.isStickyNote(ctxTarget)) {
      // PR12 â€” menu "Editar nota" abre o EDITOR RICO
      openNoteEditor(ctxTarget);
    } else if (a === 'drawWall' && ctxFloorPoint) {
      wallDrawStart = { x: ctxFloorPoint.x, z: ctxFloorPoint.z };
      blueprint.setWallPreview(wallDrawStart, wallDrawStart);
      overlay.toast(t('toast.wallPickB'));
    } else if (a === 'addRoom' && ctxFloorPoint) {
      const box = world.getBox(world.getCurrentBoxId());
      if (box) {
        const screen = renderer.projectToScreen(ctxFloorPoint);
        void overlay
          .editNote({ x: screen.x, y: screen.y }, '', 'Nome da sala (ex.: FamÃ­lia, SaÃºde, Proposta)')
          .then((name) => {
            const clean = name.trim();
            if (!clean) return;
            const rm = world.addBoxRoom(box.id, {
              name: clean,
              x: ctxFloorPoint!.x - box.pos.x,
              z: ctxFloorPoint!.z - box.pos.z,
              w: 75,
              d: 75,
              color: '#38bdf8',
            });
            if (rm) {
              blueprint.sync(world);
              refreshBoxes();
              void flushCloudSyncNow();
              overlay.toast(t('toast.roomCreated', { name: rm.name }));
            }
          });
      }
    } else if (a === 'linkFrom') {
      if (ctxTarget) {
        pendingLinkSource = { type: 'object', id: ctxTarget };
        overlay.toast(t('toast.linkPickTarget'));
      } else if (ctxFloorPoint) {
        const rm = world.getRoomAt(world.getCurrentBoxId(), ctxFloorPoint.x, ctxFloorPoint.z);
        pendingLinkSource = rm
          ? { type: 'room', id: rm.id }
          : { type: 'box', id: world.getCurrentBoxId() };
        overlay.toast(t('toast.linkPickTarget'));
      }
    } else if (a === 'linkTo' && pendingLinkSource) {
      const target = ctxTarget
        ? { type: 'object' as const, id: ctxTarget }
        : ctxFloorPoint
          ? (() => {
              const rm = world.getRoomAt(world.getCurrentBoxId(), ctxFloorPoint.x, ctxFloorPoint.z);
              return rm
                ? { type: 'room' as const, id: rm.id }
                : { type: 'box' as const, id: world.getCurrentBoxId() };
            })()
          : null;
      if (target && target.id !== pendingLinkSource.id) {
        world.addLink({
          fromType: pendingLinkSource.type,
          fromId: pendingLinkSource.id,
          toType: target.type,
          toId: target.id,
          color: '#fb923c',
        });
        pendingLinkSource = null;
        blueprint.sync(world);
        refreshBoxes();
        void flushCloudSyncNow();
        overlay.toast(t('toast.linkCreated'));
      }
    } else if (a === 'loadTaigaBoard') {
      const box = world.getBox(world.getCurrentBoxId());
      if (box?.taigaProject) {
        void loadTaigaBoardIntoBox(box.id, box.taigaProject);
      } else if (box) {
        // Sem projeto vinculado ainda: abre o modal para o usuário escolher qual projeto carregar
        overlayRoot.dispatchEvent(new CustomEvent('contextaction', { detail: 'configProject' }));
      }
    } else if (a === 'configProject') {
      const box = world.getBox(world.getCurrentBoxId());
      if (box) {
        void (async () => {
          const taigaProjects = getTaigaToken()
            ? pickMyProjects(await fetchTaigaProjects().catch(() => []))
                .map((p) => ({ slug: p.slug, name: p.name }))
            : [];
          overlay.showBoxConfigModal({
            box,
            otherBoxes: world
              .listBoxes()
              .filter((b) => b.id !== box.id)
              .map((b) => ({ id: b.id, name: b.name })),
            taigaProjects,
            onSaveMeta: (patch) => {
              world.updateBoxMeta(box.id, patch);
              refreshBoxes();
              void flushCloudSyncNow();
            },
            onApplyTemplate: (tpl) => {
              world.applyBoxTemplate(box.id, tpl);
              blueprint.sync(world);
              refreshBoxes();
              void flushCloudSyncNow();
              overlay.toast(t('toast.templateApplied'));
            },
            onLoadTaigaBoard: (projectSlug, sprintId) => loadTaigaBoardIntoBox(box.id, projectSlug, sprintId),
            loadProjectSprints: async (projectSlug) => {
              const pid = await resolveProjectId(projectSlug);
              const sprints = await fetchTaigaSprints(pid);
              return sprints.map((s) => ({ id: s.id, name: s.name, closed: s.closed }));
            },
            onRemoveWall: (wid) => {
              world.removeBoxWall(box.id, wid);
              blueprint.sync(world);
              refreshBoxes();
              void flushCloudSyncNow();
            },
            onRemoveRoom: (rid) => {
              world.removeBoxRoom(box.id, rid);
              blueprint.sync(world);
              refreshBoxes();
              void flushCloudSyncNow();
            },
            onLinkToBox: (targetBoxId, label) => {
              world.addLink({
                fromType: 'box',
                fromId: box.id,
                toType: 'box',
                toId: targetBoxId,
                label,
                color: '#fb923c',
              });
              blueprint.sync(world);
              refreshBoxes();
              void flushCloudSyncNow();
              overlay.toast(t('toast.linkCreated'));
            },
          });
        })();
      }
    }
    ctxTarget = null;
    ctxTargets = [];
  });

  world.onLassoMenu((screen, ids) => {
    ctxTargets = ids;
    ctxTarget = ids[0] ?? null;
    const items: ContextMenuItem[] = [
      { label: t('menu.scaleUp'), action: 'scaleUp', hint: t('hint.scaleUp') },
      { label: t('menu.duplicate'), action: 'duplicate', hint: t('hint.duplicate') },
      { label: t('menu.rotate'), action: 'rotate', hint: t('hint.rotate') },
      { label: t('menu.makePile'), action: 'makePile', hint: t('hint.makePile') },
      { label: t('menu.gridView'), action: 'gridView', hint: t('hint.gridView') },
      { label: t('menu.sortBySize'), action: 'sortBySize', hint: t('hint.sortBySize') },
      { label: t('menu.sortByType'), action: 'sortByType', hint: t('hint.sortByType') },
      { label: t('menu.scaleDown'), action: 'scaleDown', hint: t('hint.scaleDown') },
      { label: t('menu.delete'), action: 'delete', danger: true, hint: t('hint.delete') },
    ];
    overlay.showContextMenu(screen, items);
  });

  input.setListener((action: InputAction) => {
    if (action.type === 'context') {
      ctxTarget = world.pickObjectAt(action.world, action.screen);
      ctxScreen = { ...action.screen };
      // Alvos: seleÃ§Ã£o inteira se o item clicado estÃ¡ selecionado, senÃ£o sÃ³ ele
      const selected = world.getSelectedIds();
      ctxTargets = ctxTarget
        ? selected.includes(ctxTarget)
          ? selected
          : [ctxTarget]
        : [];
      const items: ContextMenuItem[] = [];
      if (ctxTarget) items.push({ label: t('menu.open'), action: 'open', hint: t('hint.open') });
      if (
        ctxTarget &&
        typeof world.getObject(ctxTarget)?.meta.fsPath === 'string' &&
        world.getObject(ctxTarget)?.meta.isDir !== true
      ) {
        items.push({ label: t('menu.saveFile'), action: 'saveFile', hint: t('hint.saveFile') });
      }
      items.push({ label: t('menu.openDir'), action: 'openDir', hint: t('hint.openDir') });
      if (ctxTarget) {
        if (world.isStickyNote(ctxTarget)) {
          items.push({ label: t('menu.editNote'), action: 'editNote', hint: t('hint.editNote') });
        }
        // PR10 â€” imagens ganham o menu secundÃ¡rio de configuraÃ§Ãµes (molduraâ€¦)
        const ctxObj = world.getObject(ctxTarget);
        const fsPathCtx = ctxObj?.meta.fsPath;
        if (
          typeof fsPathCtx === 'string' &&
          ctxObj?.meta.isDir !== true &&
          isImagePath(fsPathCtx)
        ) {
          items.push({ label: t('menu.photoConfig'), action: 'photoConfig' });
        }
        items.push({ label: t('menu.rename'), action: 'rename', hint: t('hint.rename') });
        items.push({
          label: t('menu.pileLayout'),
          action: 'pileLayout',
          hint: t('hint.pileLayout'),
        });
        if (world.inPile(ctxTarget)) {
          items.push({ label: t('menu.fanOut'), action: 'fanOut', hint: t('hint.fanOut') });
          items.push({
            label: t('menu.breakPile'),
            action: 'breakPile',
            danger: true,
            hint: t('hint.breakPile'),
          });
          items.push({
            label: t('menu.shakePile'),
            action: 'shakePile',
            hint: t('hint.shakePile'),
          });
        }
        if (world.isGridPile(ctxTarget)) {
          items.push({ label: t('menu.pilePage'), action: 'pilePage', hint: t('hint.pilePage') });
        }
        const pinned = world.isPinned(ctxTarget);
        items.push({
          label: pinned ? t('menu.unpin') : t('menu.pin'),
          action: 'pin',
          hint: pinned ? t('hint.unpin') : t('hint.pin'),
        });
        // P0 â€” operaÃ§Ãµes sobre a SELEÃ‡ÃƒO (grade, ordenar, duplicar, escala)
        items.push({ label: t('menu.gridView'), action: 'gridView', hint: t('hint.gridView') });
        items.push({
          label: t('menu.sortBySize'),
          action: 'sortBySize',
          hint: t('hint.sortBySize'),
        });
        items.push({
          label: t('menu.sortByType'),
          action: 'sortByType',
          hint: t('hint.sortByType'),
        });
        items.push({
          label: t('menu.duplicate'),
          action: 'duplicate',
          hint: t('hint.duplicate'),
        });
        items.push({ label: t('menu.scaleUp'), action: 'scaleUp', hint: t('hint.scaleUp') });
        items.push({ label: t('menu.scaleDown'), action: 'scaleDown', hint: t('hint.scaleDown') });
        items.push({ label: t('menu.rotate'), action: 'rotate', hint: t('hint.rotate') });
        if (ctxTargets.length >= 2) {
          items.push({ label: t('menu.makePile'), action: 'makePile', hint: t('hint.makePile') });
        }
        items.push({ label: t('menu.linkFrom'), action: 'linkFrom' });
        if (pendingLinkSource && pendingLinkSource.id !== ctxTarget) {
          items.push({ label: t('menu.linkTo'), action: 'linkTo' });
        }
        items.push({ label: t('menu.delete'), action: 'delete', danger: true, hint: t('hint.delete') });
      }
      // ChÃ£o vazio â†’ criar nota adesiva + auto-pilha por tipo (M6 / Fase 7) + toggles P1
      if (!ctxTarget) {
        ctxFloorPoint = { ...action.world };
        items.push({ label: t('menu.newNote'), action: 'newNote', hint: t('hint.newNote') });
        items.push({ label: t('menu.newFolder'), action: 'newFolder', hint: t('hint.newFolder') });
        items.push({ label: t('menu.drawWall'), action: 'drawWall' });
        items.push({ label: t('menu.addRoom'), action: 'addRoom' });
        items.push({ label: t('menu.configProject'), action: 'configProject' });
        if (world.getBox(world.getCurrentBoxId())?.category === 'taiga' || world.getBox(world.getCurrentBoxId())?.taigaProject) {
          items.push({ label: t('menu.loadTaigaBoard'), action: 'loadTaigaBoard' });
        }
        items.push({ label: t('menu.linkFrom'), action: 'linkFrom' });
        if (pendingLinkSource) {
          items.push({ label: t('menu.linkTo'), action: 'linkTo' });
        }
        items.push({ label: t('menu.autoPile'), action: 'autoPile', hint: t('hint.autoPile') });
        items.push({
          label: `${t('menu.toggleAutoAlign')} (${world.isAutoAlign() ? 'âœ“' : 'âœ—'})`,
          action: 'toggleAutoAlign',
          hint: t('hint.toggleAutoAlign'),
        });
        items.push({
          label: `${t('menu.toggleExplodingPiles')} (${world.isExplodingPiles() ? 'âœ“' : 'âœ—'})`,
          action: 'toggleExplodingPiles',
          hint: t('hint.toggleExplodingPiles'),
        });
        items.push({
          label: `${t('menu.toggleWallPin')} (${world.isAutoWallPin() ? 'âœ“' : 'âœ—'})`,
          action: 'toggleWallPin',
          hint: t('hint.toggleWallPin'),
        });
        items.push({
          label: t('menu.physicsLevel', { n: world.getPhysicsLevel() }),
          action: 'physicsLevel',
          hint: t('hint.physicsLevel'),
        });
        items.push({
          label: `${t('menu.toggleShowNames')} (${world.isShowNames() ? 'âœ“' : 'âœ—'})`,
          action: 'toggleShowNames',
          hint: t('hint.toggleShowNames'),
        });
        items.push({ label: t('menu.exportScene'), action: 'exportScene', hint: t('hint.exportScene') });
        items.push({ label: t('menu.importScene'), action: 'importScene', hint: t('hint.importScene') });
      }
      overlay.showContextMenu(action.screen, items);
      return;
    }
    if (action.type === 'doubleTap') {
      const target = world.pickObjectAt(action.world);
      if (target) openAndShow(target);
      return;
    }

    // Desenho interativo de parede TRON (Ponto A -> Ponto B)
    if (wallDrawStart) {
      if ((action.type === 'hover' || action.type === 'pointerMove') && 'world' in action) {
        blueprint.setWallPreview(wallDrawStart, action.world);
        return;
      }
      if (action.type === 'pointerDown' && 'world' in action) {
        const box = world.getBox(world.getCurrentBoxId());
        if (box) {
          const w = world.addBoxWall(
            box.id,
            wallDrawStart.x - box.pos.x,
            wallDrawStart.z - box.pos.z,
            action.world.x - box.pos.x,
            action.world.z - box.pos.z,
          );
          if (w) {
            blueprint.sync(world);
            refreshBoxes();
            void flushCloudSyncNow();
            overlay.toast(t('toast.wallCreated'));
          }
        }
        wallDrawStart = null;
        blueprint.setWallPreview(null, null);
        return;
      }
    }

    // PR4.11 â€” Hover sobre itens do Taiga exibe o tÃ­tulo completo em tooltip flutuante
    if (action.type === 'hover') {
      const hoverId = world.pickObjectAt(action.world, action.screen);
      const hoverObj = hoverId ? world.getObject(hoverId) : null;
      if (hoverObj?.meta?.taigaStoryId !== undefined) {
        const fullTitle = hoverObj.label || (hoverObj.meta.taigaSubject as string) || '';
        overlay.setHoverTooltip(fullTitle, action.screen);
      } else {
        overlay.setHoverTooltip(null, null);
      }
    } else if (action.type === 'pointerDown') {
      overlay.setHoverTooltip(null, null);
    }

    // Soltar em pasta â†’ move o arquivo (M2)
    if (action.type === 'pointerDown') {
      dragSourceId = world.pickObjectAt(action.world, action.screen);
      dropCandidate = null;
    }
    // Durante o arraste: lembra a ÃšLTIMA pasta sob o cursor (excluindo o
    // arrastado). A pasta Ã© empurrada pelo corpo cinemÃ¡tico do arrastado e
    // pode ter deslizado para fora do raio de captura no momento do soltar.
    if (action.type === 'pointerMove' && dragSourceId) {
      const hover = world.pickObjectAt(action.world, action.screen, dragSourceId);
      if (hover && world.getObject(hover)?.meta.isDir === true) {
        dropCandidate = { id: hover, world: { ...action.world } };
      }
    }
    world.processAction(action);
    if (action.type === 'pointerUp' && dragSourceId) {
      // Exclui o prÃ³prio arrastado: ele estÃ¡ sob o cursor (dâ‰ˆ0) e sem o
      // exclude ele sempre "ganha" o pick â†’ dropTarget === dragSourceId â†’
      // o moveInto nunca dispara (bug: itens nÃ£o entram nas pastas).
      let dropTarget = world.pickObjectAt(action.world, action.screen, dragSourceId);
      // A pasta empurrada: se durante a aproximaÃ§Ã£o ela esteve sob o cursor e
      // o cursor ainda estÃ¡ perto de onde ela estava, aceita como alvo.
      if (
        dropCandidate &&
        (dropTarget === null || world.getObject(dropTarget)?.meta.isDir !== true) &&
        distXZ(action.world, dropCandidate.world) <= DROP_RADIUS
      ) {
        dropTarget = dropCandidate.id;
      }
      const src = world.getObject(dragSourceId);
      if (
        dropTarget &&
        dropTarget !== dragSourceId &&
        src?.meta.fsPath !== undefined &&
        world.getObject(dropTarget)?.meta.isDir === true
      ) {
        const srcId = dragSourceId;
        void files.moveInto(srcId, dropTarget).then((ok) => {
          overlay.toast(ok ? t('toast.fileMoved') : t('toast.moveFailed'));
        });
      }
      dropCandidate = null;
      dragSourceId = null;
    }
  });

  // -------------------------------------------------------------------------
  // PR8 â€” arrastar arquivo DO SISTEMA (Explorer/Finder) para a cena
  // -------------------------------------------------------------------------
  const canvas = renderer.getCanvas();
  canvas.addEventListener('pointerleave', () => overlay.setHoverTooltip(null, null));
  const acceptsFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  canvas.addEventListener('dragover', (e) => {
    if (!acceptsFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    canvas.classList.add('drop-file');
  });
  canvas.addEventListener('dragleave', () => canvas.classList.remove('drop-file'));
  canvas.addEventListener('drop', (e) => {
    canvas.classList.remove('drop-file');
    if (!acceptsFiles(e)) return;
    e.preventDefault();
    const list = [...e.dataTransfer!.files];
    if (list.length === 0) return;
    // resolveFloor espera coordenada LOCAL do canvas (client âˆ’ rect)
    const r = canvas.getBoundingClientRect();
    const at = resolveFloor({ x: e.clientX - r.left, y: e.clientY - r.top });
    void files.importFiles(list, at).then((res) => {
      const msg = t('toast.filesAdded', { n: res.files });
      overlay.toast(
        res.skipped ? `${msg} Â· ${t('toast.filesSkipped', { n: res.skipped ?? 0 })}` : msg,
      );
    });
  });

  // -------------------------------------------------------------------------
  // PR8/PR14 â€” clique numa nota adesiva abre o EDITOR RICO direto (sem o
  // card escuro de leitura). Clique vs. arrastar (moveu >6 px). O
  // duplo-clique tambÃ©m abre (fallback â€” normalmente o 1Âº clique jÃ¡ abriu
  // o modal, que cobre o canvas e engole o resto do duplo-clique).
  // -------------------------------------------------------------------------
  // PR: clique simples na nota apenas seleciona/foca; o duplo-clique (2 cliques) abre o editor
  let downScreen: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) downScreen = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('click', (e) => {
    const down = downScreen;
    downScreen = null;
    // Foi arrasto, nÃ£o clique
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
  });

  // Duplo-clique (desktop) â†’ em pilha: abre em leque; em nota: edita texto;
  // no chÃ£o vazio: fecha leques; senÃ£o: abre o objeto (M2/Fase 7)
  const onDblClick = (e: MouseEvent) => {
    const rect = renderer.getCanvas().getBoundingClientRect();
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const { direction } = renderer.screenToRay(screen);
    const worldPt = resolveFloor(screen);
    const target = world.pickObjectAt(worldPt, screen);
    if (!target) {
      // Parede (item 4): clique projetado fora da sala â†’ foca a cÃ¢mera nela
      // (direction.y >= 0 = raio nÃ£o atinge o chÃ£o â€” "cÃ©u", nÃ£o Ã© parede)
      if (direction.y < -1e-4) {
        const wall = world.pickWall(worldPt);
        if (wall !== null) {
          world.focusWall(wall);
          return;
        }
      }
      // ChÃ£o vazio â†’ fecha a pilha aberta em grade (PR9) e/ou leques
      if (world.closeOpenPile()) overlay.toast(t('toast.pileClosed'));
      if (world.collapseFanOuts() > 0) overlay.toast(t('toast.fansClosed'));
      return;
    }
    // Item de pilha â†’ ABRE em grade sobre painel de vidro (PR9); se jÃ¡ Ã© a
    // pilha aberta, o duplo-clique fecha (toggle, como o âœ•)
    if (world.inPile(target)) {
      if (world.isPileOpen(target)) world.closeOpenPile();
      else world.openPileGrid(target);
      return;
    }
    // Pasta (com fsPath) â†’ modal de vidro com o conteÃºdo (PR9); o menu
    // "Abrir" continua importando os itens para a cena
    const alvoObj = world.getObject(target);
    if (alvoObj?.meta?.taigaStoryId !== undefined) {
      void (async () => {
        try {
          const itemType =
            (alvoObj.meta.taigaItemType as 'userstory' | 'epic' | 'task' | undefined) ?? 'userstory';
          const detail = await fetchStoryDetail(alvoObj.meta.taigaStoryId as number, itemType);
          if (!detail.projectSlug && typeof alvoObj.meta.taigaProjectSlug === 'string') {
            detail.projectSlug = alvoObj.meta.taigaProjectSlug as string;
          }
          if (detail.description) alvoObj.meta.taigaDescription = detail.description;
          if (detail.comments && detail.comments.length > 0) {
            alvoObj.meta.taigaCommentsText = detail.comments.map((c) => `${c.author}: ${c.text}`).join('\n');
          }
          overlay.showStoryModal(detail);
        } catch {
          overlay.toast(t('ui.taiga.httpError'));
        }
      })();
      return;
    }
    if (alvoObj?.meta.isDir === true && typeof alvoObj.meta.fsPath === 'string') {
      showFolderContents(alvoObj.meta.fsPath as string, alvoObj.label ?? 'Pasta');
      return;
    }
    if (world.isStickyNote(target)) {
      // Fallback: se o 1Âº clique nÃ£o abriu o editor (ex.: foi arrasto),
      // o duplo-clique abre. O caso normal o modal jÃ¡ cobre o canvas.
      openNoteEditor(target);
      return;
    }
    openAndShow(target);
  };
  renderer.getCanvas().addEventListener('dblclick', onDblClick);

  // Resize
  const resize = () => {
    const w = sceneRoot.clientWidth || window.innerWidth;
    const h = sceneRoot.clientHeight || window.innerHeight;
    renderer.resize(w, h);
    world.setCamera(world.getCamera()); // forÃ§a re-render
  };
  window.addEventListener('resize', resize);
  resize();

  // Teclado: presets de cÃ¢mera (1â€“4), reset (0), escala (+/âˆ’), tema (T),
  // renomear (F2), excluir (Delete)
  const themeIdxRef = { value: themeIdx % THEMES.length };
  const onKey = (e: KeyboardEvent) => {
    // NÃ£o rouba atalhos enquanto o usuÃ¡rio digita (editor rico contentEditable, inputs ou modais abertos)
    const tgt = e.target as HTMLElement | null;
    const tag = tgt?.tagName;
    if (
      tag === 'TEXTAREA' ||
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tgt?.isContentEditable ||
      !!document.querySelector(
        '.note-rich-backdrop, .note-editor, .auth-modal, .user-profile-modal, .tron-grid-modal',
      )
    ) {
      return;
    }
    if (e.key >= '1' && e.key <= '4') {
      world.setCameraPreset(Number(e.key));
    } else if (e.key === '0') {
      // Reset Camera (P0) â€” mesma vista do botÃ£o (preset 1)
      world.setCameraPreset(1);
    } else if (e.key === '+' || e.key === '=') {
      // P0 â€” escala da seleÃ§Ã£o com feedback de limite
      toastScale(world.scaleSelection(1));
    } else if (e.key === '-' || e.key === '_') {
      toastScale(world.scaleSelection(-1));
    } else if (e.key === 'PageUp') {
      // PR11 â€” zoom da cÃ¢mera: aproximar (delta na escala do wheel: ~Â±100)
      world.zoomCamera(-80);
    } else if (e.key === 'PageDown') {
      // PR11 â€” zoom da cÃ¢mera: afastar
      world.zoomCamera(80);
    } else if (e.key === 'F2') {
      // Renomear o selecionado (Fase 7)
      const id = world.getSelectedId();
      if (!id) return;
      const current = world.getObject(id)?.label ?? '';
      const screen = renderer.projectToScreen(world.getObject(id)!.pose.position);
      e.preventDefault();
      void overlay
        .editNote({ x: screen.x + 40, y: screen.y - 80 }, current, t('ui.namePlaceholder'))
        .then((text) => {
          const next = text.trim();
          if (next !== '' && next !== current) {
            world.renameObject(id, next);
            persistObject(id);
            overlay.toast(t('toast.renamed'));
          }
        });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      // Excluir seleÃ§Ã£o mÃºltipla (Fase 7)
      const ids = world.getSelectedIds();
      if (ids.length === 0) return;
      for (const id of ids) world.removeObject(id);
      if (ids.length > 1) overlay.toast(t('toast.deleted', { n: ids.length }));
    }
  };
  window.addEventListener('keydown', onKey);

  // Reset Camera (P0): botÃ£o na barra de ferramentas (overlay) â†’ preset 1
  const onResetCamera = () => {
    world.setCameraPreset(1);
    // Sincroniza a barra de zoom com a nova distÃ¢ncia
    overlay.setZoomSliderValue(world.getCamera().distance);
  };
  overlayRoot.addEventListener('resetcamera', onResetCamera);

  // SeleÃ§Ã£o de temas via menu suspenso do topo
  overlayRoot.addEventListener('themechange', (e) => {
    const { index, name, theme } = (e as CustomEvent).detail as {
      index: number;
      name: string;
      theme: (typeof THEMES)[0];
    };
    themeIdxRef.value = index;
    world.setTheme(theme);
    overlay.setThemeActive(name);
    void repo.setSetting('themeIndex', index);
    overlay.toast(t('toast.theme', { name: t(`theme.${name}`) || name }));
  });

  // PR15 â€” botÃ£o "Modo laÃ§o" (seleÃ§Ã£o mÃºltipla no toque): liga/desliga o
  // modo no World e sincroniza o estado visual do botÃ£o (+ toast de ajuda)
  overlayRoot.addEventListener('lassomode', () => {
    world.setLassoMode(!world.isLassoMode());
  });
  world.onLassoModeChanged((on) => {
    overlay.setLassoModeActive(on);
    overlay.toast(t(on ? 'toast.lassoOn' : 'toast.lassoOff'));
  });

  // PR18 â€” busca nas notas: campo abre/fecha pelo botÃ£o ðŸ”; digitar filtra
  // (debounce no overlay), Enter/â€º voam para o prÃ³ximo match, â€¹ volta
  overlayRoot.addEventListener('searchtoggle', () => {
    const abrir = !overlay.isSearchBarVisible();
    overlay.showSearchBar(abrir);
    if (!abrir) world.endSearch();
  });
  overlayRoot.addEventListener('searchclose', () => {
    overlay.showSearchBar(false);
    world.endSearch();
  });
  overlayRoot.addEventListener('searchquery', (e) => {
    const q = (e as CustomEvent).detail as string;
    const ids = world.searchNotes(q);
    const st = world.getSearchState();
    overlay.setSearchCount(st ? Math.max(0, st.index + 1) : 0, ids.length);
    if (q.trim() !== '' && ids.length === 0) overlay.toast(t('toast.searchNone', { q: q.trim() }));
  });
  overlayRoot.addEventListener('searchnext', (e) => {
    world.gotoSearchMatch((e as CustomEvent).detail as 1 | -1);
    const st = world.getSearchState();
    if (st) overlay.setSearchCount(st.index + 1, st.ids.length);
  });

  // =========================================================================
  // PR4a â€” Control Manager: engrenagem abre o painel com as CAIXAS (espaÃ§os
  // chÃ£o+4 paredes onde pastas/arquivos/notas acontecem); clicar numa caixa
  // fecha o painel, vira a caixa ATIVA e voa atÃ© ela (anim. da busca, PR18)
  // =========================================================================
  overlayRoot.addEventListener('settingstoggle', () => {
    if (overlay.isBoxesPanelVisible()) {
      overlay.hideBoxesPanel();
      return;
    }
    const cur = world.getCurrentBoxId();
    const boxes = (viewBoxes.length > 0 ? viewBoxes : world.listBoxes()).map((b) => ({
      id: b.id,
      label: b.name,
      current: b.id === cur,
    }));
    overlay.showBoxesPanel(boxes);
  });
  overlayRoot.addEventListener('boxgoto', (e) => {
    const id = (e as CustomEvent).detail as string;
    world.setCurrentBox(id);
    world.flyToBox(id);
    void syncBacklog(id); // PR4.5 â€” backlog: atualiza as stories ao entrar
    void syncSprint(id);  // PR4.6 â€” sprint: atualiza raias ao entrar
    // Sincroniza barra de zoom com a distÃ¢ncia destino do flyToBox (~90)
    setTimeout(() => overlay.setZoomSliderValue(world.getCamera().distance), 600);
  });
  // PR4.2 â€” CRUD de caixas: criar (nome automÃ¡tico "Caixa n"), renomear,
  // excluir (itens voltam p/ a Caixa Comum) â€” o painel re-renderiza em cima
  const reopenBoxesPanel = () => {
    refreshBoxes();
    if (!overlay.isBoxesPanelVisible()) return;
    const cur = world.getCurrentBoxId();
    overlay.showBoxesPanel(
      (viewBoxes.length > 0 ? viewBoxes : world.listBoxes()).map((b) => ({
        id: b.id,
        label: b.name,
        current: b.id === cur,
        type: b.type,
      })),
    );
  };
  overlayRoot.addEventListener('boxcreate', (e) => {
    // PR4.5/4.9 â€” detail virou objeto { type, project, projectName, sprintId, sprintName }
    const raw = (e as CustomEvent).detail as
      | string
      | { type?: string; project?: string; projectName?: string; sprintId?: number; sprintName?: string };
    const rawType = (typeof raw === 'string' ? raw : raw?.type) || 'comum';
    const isTpl = rawType.startsWith('tpl:');
    const tplKind = isTpl ? (rawType.slice(4) as 'negocio' | 'taiga' | 'personal') : null;
    const type = isTpl ? 'comum' : rawType;
    const project = typeof raw === 'string' ? '' : (raw?.project ?? '');
    const projectName = typeof raw === 'string' ? '' : (raw?.projectName ?? '');
    const sprintId = typeof raw === 'string' ? undefined : raw?.sprintId;
    const sprintName = typeof raw === 'string' ? '' : (raw?.sprintName ?? '');

    const n = world.listBoxes().length;
    let boxName = t('ui.boxNewName', { n });
    const refTitle = projectName || project;
    if (tplKind === 'negocio') {
      boxName = `Negócio ${n}`;
    } else if (tplKind === 'taiga') {
      boxName = refTitle ? `Taiga · ${refTitle}` : `Taiga ${n}`;
    } else if (tplKind === 'personal') {
      boxName = `Pessoal ${n}`;
    } else if (type === 'backlog' && refTitle) {
      boxName = `Backlog ${refTitle}`;
    } else if (type === 'sprint' && refTitle) {
      boxName = sprintName ? `${sprintName} - ${refTitle}` : `Sprint ${refTitle}`;
    }

    const box = world.addBoxEntity(
      boxName,
      undefined,
      type as 'comum' | 'root' | 'kanban' | 'backlog' | 'sprint',
      project,
    );
    const targetScope: 'personal' | 'work' =
      tplKind === 'negocio' || tplKind === 'taiga' || type === 'backlog' || type === 'sprint' || !!project
        ? 'work'
        : tplKind === 'personal'
          ? 'personal'
          : viewMode;
    box.viewScope = targetScope;

    if (project && tplKind === 'taiga') box.taigaProject = project;
    if (sprintId !== undefined) {
      box.taigaSprintId = sprintId;
    }
    if (sprintName) {
      box.taigaSprintName = sprintName;
    }
    if (tplKind) {
      world.applyBoxTemplate(box.id, tplKind);
    }
    blueprint.sync(world);
    if (viewMode !== targetScope) {
      viewMode = targetScope;
      overlay.setViewMode(viewMode);
      repo.setSetting('viewMode', viewMode).catch(() => {});
    }
    overlay.setViewSwitchVisible(!!getTaigaToken() || world.listBoxes().some(isWorkBox));
    overlay.toast(t('toast.boxCreated', { name: box.name }));
    if (project && typeof localStorage !== 'undefined') {
      const ownerKey = localStorage.getItem('bumptop.sceneOwner') || 'anon';
      const dk = `bumptop.dismissedTaiga.${ownerKey}`;
      try {
        const arr = JSON.parse(localStorage.getItem(dk) || '[]') as string[];
        const next = arr.filter((k) => k !== `${type === 'sprint' ? 'sprint' : 'backlog'}:${project}`);
        localStorage.setItem(dk, JSON.stringify(next));
      } catch {}
    }
    void repo.saveScene(world.toSnapshot()).catch(() => {});
    void flushCloudSyncNow();
    refreshBoxes();
    if (tplKind || type === 'sprint' || type === 'backlog') {
      overlay.hideBoxesPanel();
      if (buildingView.isVisible()) {
        buildingView.hide(() => {
          overlay.showBuildingBack();
        });
      } else {
        overlay.showBuildingBack();
      }
    } else {
      reopenBoxesPanel();
    }
    world.setCurrentBox(box.id);
    world.flyToBox(box.id);
    if (tplKind === 'taiga') {
      void loadTaigaBoardIntoBox(box.id, project || undefined, sprintId);
    } else if (type === 'backlog') {
      if (!box.taigaProject && getTaigaToken()) {
        void fetchTaigaProjects()
          .then((all) => {
            const first = pickMyProjects(all)[0];
            if (first) box.taigaProject = first.slug;
            return syncBacklog(box.id);
          })
          .catch(() => syncBacklog(box.id));
      } else {
        void syncBacklog(box.id);
      }
    } else if (type === 'sprint') {
      if (!box.taigaProject && getTaigaToken()) {
        void fetchTaigaProjects()
          .then((all) => {
            const first = pickMyProjects(all)[0];
            if (first) box.taigaProject = first.slug;
            return syncSprint(box.id, sprintId, sprintName);
          })
          .catch(() => syncSprint(box.id, sprintId, sprintName));
      } else {
        void syncSprint(box.id, sprintId, sprintName);
      }
    }
  });
  overlayRoot.addEventListener('boxrename', (e) => {
    const { id, name } = (e as CustomEvent).detail as { id: string; name: string };
    world.renameBox(id, name);
    void repo.saveScene(world.toSnapshot()).catch(() => {});
    void flushCloudSyncNow();
    reopenBoxesPanel();
  });
  overlayRoot.addEventListener('boxdelete', (e) => {
    const id = (e as CustomEvent).detail as string;
    const targetBox = world.getBox(id);
    if (targetBox?.taigaProject && typeof localStorage !== 'undefined') {
      const ownerKey = localStorage.getItem('bumptop.sceneOwner') || 'anon';
      const dk = `bumptop.dismissedTaiga.${ownerKey}`;
      try {
        const arr = new Set<string>(JSON.parse(localStorage.getItem(dk) || '[]') as string[]);
        arr.add(`${targetBox.type === 'sprint' || targetBox.type === 'kanban' ? 'sprint' : 'backlog'}:${targetBox.taigaProject}`);
        localStorage.setItem(dk, JSON.stringify([...arr]));
      } catch {}
    }
    const moved = world.removeBoxEntity(id);
    if (moved !== null) overlay.toast(t('toast.boxDeleted', { n: moved }));
    void repo.saveScene(world.toSnapshot()).catch(() => {});
    void flushCloudSyncNow();
    reopenBoxesPanel();
  });

  // PR4.4 â€” Building View: toggle prÃ©dio e voltar ao prÃ©dio
  overlayRoot.addEventListener('buildingtoggle', () => {
    if (buildingView.isVisible()) {
      buildingView.hide();
      const curBox = world.getBox(world.getCurrentBoxId());
      if (curBox?.type === 'sprint' || (curBox?.type === 'kanban' && curBox?.taigaProject)) {
        overlay.setSprintBadge(curBox.taigaSprintName || 'Sprint', true);
      }
    } else {
      // #58 (mobile): ao abrir o prÃ©dio o badge de sprint nÃ£o faz sentido;
      // PR4.16: refreshBoxes sincroniza lista/resumo/ðŸ ðŸ¢ da visÃ£o ativa.
      overlay.hideSprintBadge();
      refreshBoxes();
      buildingView.show();
    }
  });

  // PR4.13 â€” â˜° Andares / ðŸ“Š Resumo: abrem e fecham TAMBÃ‰M no ambiente das
  // caixas (os painÃ©is saem do dashboard do prÃ©dio e flutuam sobre a cena).
  overlayRoot.addEventListener('floorspanel', () => {
    if (buildingView.togglePanel('floors')) updateBuildingStats();
  });
  overlayRoot.addEventListener('statspanel', () => {
    if (buildingView.togglePanel('summary')) updateBuildingStats();
  });

  // PR4.16 â€” â­ do HUD: filtra andares/projetos (lista E pilha 3D) pelos
  // favoritos. Se ainda nÃ£o hÃ¡ nenhum, a lista explica em vez de ficar vazia.
  overlayRoot.addEventListener('favoritefilter', (e) => {
    const on = (e as CustomEvent<{ on: boolean }>).detail.on;
    buildingView.setFavoriteFilter(on);
    overlay.toast(t(on ? 'toast.filterFavOn' : 'toast.filterFavOff'));
  });

  // PR4.16 â€” ðŸ /ðŸ¢ do HUD: alterna prÃ©dio 1 (pessoal) Ã— prÃ©dio 2 (trabalho).
  // O snapshot guarda as duas visÃµes; sÃ³ muda o que a UI mostra.
  overlayRoot.addEventListener('viewswitch', (e) => {
    viewMode = (e as CustomEvent<{ mode: 'personal' | 'work' }>).detail.mode;
    refreshBoxes();
    repo.setSetting('viewMode', viewMode).catch(() => {});
    overlay.toast(t(viewMode === 'work' ? 'toast.viewWork' : 'toast.viewPersonal'));
  });

  // PR4.16 â€” clicar no vÃ©u do muro reabre o login (fechar o modal nÃ£o pode
  // deixar a pessoa presa numa tela sem saÃ­da).
  overlayRoot.addEventListener('authwallreopen', () => {
    if (loginWalled) void openUserProfileModal();
  });
  overlayRoot.addEventListener('buildingback', () => {
    overlay.hideBuildingBack();
    // #58 (mobile): esconde o badge de sprint; PR4.16: refreshBoxes recalcula
    // a visÃ£o ativa (setBoxes + selectFloor + stats + ðŸ /ðŸ¢).
    overlay.hideSprintBadge();
    refreshBoxes();
    buildingView.show(() => {
      overlay.toast(t('toast.buildingBack'));
    });
  });

  // PR4.15 â€” Seletor de Sprint do Taiga na caixa ativa ou pelo painel de caixas
  overlayRoot.addEventListener('sprintpick', () => {
    const curId = world.getCurrentBoxId();
    void openSprintSelector(curId);
  });
  overlayRoot.addEventListener('boxsprintpick', (e) => {
    const id = (e as CustomEvent).detail as string;
    void openSprintSelector(id);
  });

  // TRON Light Cycles — Modo Game (imersivo no ambiente 3D do BumpTop + Ranking/Nickname para logados)
  let activeTronGame: { dispose: () => void } | null = null;
  let launchingTron = false;
  let openingGameModal = false;
  overlayRoot.addEventListener('gamemode', () => {
    if (activeTronGame || launchingTron || openingGameModal) return;
    openingGameModal = true;
    void (async () => {
      try {
        const { fetchTronRanking, submitTronScore, getSavedTronNickname } = await import('../game/tronRanking');
        const {
          createTronRoom,
          joinTronRoom,
          fetchTronRoom,
          startTronRoom,
        } = await import('../game/tronMultiplayer');
        const appSession = auth.current();
        const taigaToken = getTaigaToken();
        let cachedMe: TaigaUser | null = null;
        try {
          const rawMe = localStorage.getItem('bumptop_taiga_me');
          if (rawMe) cachedMe = JSON.parse(rawMe) as TaigaUser;
        } catch {}
        const taigaMe = taigaToken
          ? await Promise.race<TaigaUser | null>([
              fetchTaigaMe().catch(() => cachedMe),
              new Promise((r) => setTimeout(() => r(cachedMe), 700)),
            ])
          : null;
      const isLoggedIn = !!appSession || !!taigaMe;
      const mpAuth = {
        taigaToken,
        taigaName: taigaMe?.fullName || taigaMe?.username || null,
        localUserId: appSession?.email || (taigaMe ? `taiga:${taigaMe.id}` : null),
      };
      const taigaBoxes = taigaMe
        ? world
            .listBoxes()
            .filter((b) => !!b.taigaProject)
            .map((b) => ({ id: b.id, name: b.name, taigaProject: b.taigaProject! }))
        : [];
      const defaultNick =
        getSavedTronNickname() ||
        taigaMe?.fullName ||
        taigaMe?.username ||
        appSession?.email?.split('@')[0] ||
        '';

      overlay.showTronGameGridModal(
        (playerColor, nickname, mode, splitOrientation, onlineRoom) => {
          const wasInBuilding = buildingView.isVisible();
          let boxId = world.getCurrentBoxId();
          if (mode === 'online' && onlineRoom?.taigaProject) {
            const matchBox = world.listBoxes().find((b) => b.taigaProject === onlineRoom.taigaProject);
            if (matchBox) boxId = matchBox.id;
          }
          const prevShowNames = world.isShowNames();
          const chosenNick = nickname || getSavedTronNickname() || defaultNick || undefined;

          const launchTron = () => {
            if (activeTronGame || launchingTron) return;
            launchingTron = true;
            overlayRoot.style.display = 'none';
            if (prevShowNames) world.setShowNames(false);
            const prevPersistLocked = persistLocked;
            persistLocked = true;
            void import('../game/TronGameView')
              .then(({ TronGameView }) => {
                if (activeTronGame) activeTronGame.dispose();
                activeTronGame = new TronGameView({
                  parent: document.body || sceneRoot,
                  renderer,
                  world,
                  playerColor,
                  mode: mode ?? 'solo',
                  splitOrientation: splitOrientation ?? 'vertical',
                  boxId,
                  onlineOpts:
                    mode === 'online' && onlineRoom
                      ? { room: onlineRoom, auth: mpAuth }
                      : undefined,
                  rankingOpts: {
                    isLoggedIn,
                    onScoreSubmit: (score, level) =>
                      submitTronScore({
                        nickname: chosenNick,
                        score,
                        level,
                        taigaToken,
                        taigaName: taigaMe?.fullName || taigaMe?.username || null,
                      }),
                  },
                  onExit: () => {
                    activeTronGame = null;
                    launchingTron = false;
                    persistLocked = prevPersistLocked;
                    overlayRoot.style.display = '';
                    if (prevShowNames) world.setShowNames(true);
                    if (wasInBuilding) buildingView.show();
                  },
                });
              })
              .catch(() => {
                persistLocked = prevPersistLocked;
              })
              .finally(() => {
                launchingTron = false;
              });
          };

          if (wasInBuilding) {
            buildingView.hide(launchTron);
          } else {
            launchTron();
          }
        },
        {
          isLoggedIn,
          initialNickname: defaultNick,
          taigaBoxes,
          loadRanking: isLoggedIn
            ? () =>
                fetchTronRanking({
                  taigaToken,
                  taigaName: taigaMe?.fullName || taigaMe?.username || null,
                })
            : undefined,
          onSaveNickname: isLoggedIn
            ? async (nickname) => {
                const res = await submitTronScore({
                  nickname,
                  score: 0,
                  level: 1,
                  taigaToken,
                  taigaName: taigaMe?.fullName || taigaMe?.username || null,
                });
                overlay.toast(t('ui.tron.nicknameSaved'));
                return res;
              }
            : undefined,
          onCreateOnlineRoom: (p) => createTronRoom({ ...p, auth: mpAuth }),
          onJoinOnlineRoom: (p) => joinTronRoom({ ...p, auth: mpAuth }),
          onPollOnlineRoom: (code) => fetchTronRoom(code, mpAuth),
          onStartOnlineRoom: (code) => startTronRoom(code, mpAuth),
          kanbanOpts: {
            isFndeLoggedIn: Boolean(taigaMe),
            loadKanbanRanking: isLoggedIn
              ? async () => {
                  const { fetchKanbanRanking } = await import('../game/kanbanRanking');
                  return fetchKanbanRanking({
                    taigaToken,
                    taigaName: taigaMe?.fullName || taigaMe?.username || defaultNick || null,
                  });
                }
              : undefined,
            onCreateKanbanRoom: async ({ characterId, voiceEnabled }) => {
              const { createKanbanRoom } = await import('../game/kanbanMultiplayer');
              const nick =
                taigaMe?.fullName ||
                taigaMe?.username ||
                defaultNick ||
                appSession?.email?.split('@')[0] ||
                'Jogador';
              return createKanbanRoom({
                nickname: nick,
                characterId,
                voiceEnabled,
                auth: mpAuth,
              });
            },
            onJoinKanbanRoom: async ({ code, characterId }) => {
              const { joinKanbanRoom } = await import('../game/kanbanMultiplayer');
              const nick =
                taigaMe?.fullName ||
                taigaMe?.username ||
                defaultNick ||
                appSession?.email?.split('@')[0] ||
                'Jogador';
              return joinKanbanRoom({
                code,
                nickname: nick,
                characterId,
                auth: mpAuth,
              });
            },
            onStartKanban: (characterId, onlineRoom) => {
              const wasInBuilding = buildingView.isVisible();
              const boxId = world.getCurrentBoxId();
              const prevShowNames = world.isShowNames();

              const launchKanban = () => {
                if (activeTronGame || launchingTron) return;
                launchingTron = true;
                overlayRoot.style.display = 'none';
                if (prevShowNames) world.setShowNames(false);
                const prevPersistLocked = persistLocked;
                persistLocked = true;
                void import('../game/KanbanGameView')
                  .then(({ KanbanGameView }) => {
                    if (activeTronGame) activeTronGame.dispose();
                    activeTronGame = new KanbanGameView({
                      parent: document.body || sceneRoot,
                      renderer,
                      world,
                      boxId,
                      characterId,
                      onlineOpts: onlineRoom ? { room: onlineRoom, auth: mpAuth } : undefined,
                      rankingOpts: {
                        isLoggedIn,
                        onScoreSubmit: async (timeSeconds, score, characterName) => {
                          const { submitKanbanScore } = await import('../game/kanbanRanking');
                          return submitKanbanScore({
                            userName:
                              taigaMe?.fullName ||
                              taigaMe?.username ||
                              defaultNick ||
                              appSession?.email?.split('@')[0] ||
                              'Jogador',
                            characterName,
                            timeSeconds,
                            score,
                            taigaToken,
                            taigaName: taigaMe?.fullName || taigaMe?.username || null,
                          });
                        },
                      },
                      onExit: () => {
                        activeTronGame?.dispose();
                        activeTronGame = null;
                        launchingTron = false;
                        persistLocked = prevPersistLocked;
                        overlayRoot.style.display = '';
                        if (prevShowNames) world.setShowNames(true);
                        if (wasInBuilding) buildingView.show();
                      },
                    });
                  })
                  .catch(() => {
                    persistLocked = prevPersistLocked;
                    overlayRoot.style.display = '';
                  })
                  .finally(() => {
                    launchingTron = false;
                  });
              };

              if (wasInBuilding) {
                buildingView.hide(launchKanban);
              } else {
                launchKanban();
              }
            },
          },
        },
      );
      } catch (err) {
        console.error('Erro ao abrir Modo Game:', err);
        overlay.toast(t('ui.taiga.httpError'));
      } finally {
        openingGameModal = false;
      }
    })();
  });

  // =========================================================================
  // PR27 / PR4.12 â€” Conta (login/cadastro) + Perfil unificado
  // =========================================================================
  overlayRoot.addEventListener('authtoggle', () => {
    void openUserProfileModal();
  });
  overlayRoot.addEventListener('authswitch', () => {
    const mode = overlay.getAuthMode() === 'in' ? 'up' : 'in';
    overlay.showAuthModal({ mode, email: overlay.getAuthEmail(), error: null });
  });
  overlayRoot.addEventListener('authsubmit', (e) => {
    void (async () => {
      const { email, password, mode } = (e as CustomEvent).detail as {
        email: string;
        password: string;
        mode: 'in' | 'up';
      };
      // ValidaÃ§Ã£o local (i18n imediato, sem roundtrip)
      const clean = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
        overlay.showAuthModal({ mode, email, error: t('toast.authBadEmail') });
        return;
      }
      if (password.length < 8) {
        overlay.showAuthModal({ mode, email, error: t('toast.authBadPassword') });
        return;
      }
      const res =
        mode === 'up' ? await auth.signUp(clean, password) : await auth.signIn(clean, password);
      if (!res.ok) {
        const key =
          res.error === 'AUTH_RATE'
            ? 'toast.authRate'
            : res.error === 'AUTH_BAD_EMAIL'
              ? 'toast.authBadEmail'
              : res.error === 'AUTH_BAD_PASSWORD'
                ? 'toast.authBadPassword'
                : res.error === 'AUTH_UNAVAILABLE'
                  ? 'toast.authUnavailable'
                  : 'toast.authFailed';
        overlay.showAuthModal({ mode, email, error: t(key) });
        return;
      }
      overlay.hideAuthModal();
      overlay.setAuthState(auth.current());
      overlay.toast(t('toast.authWelcome', { email: auth.current()!.email }));
      // PR4.14/4.16 â€” saiu do muro: (re)monta o prÃ©dio e a cena da conta
      forceWall = false;
      void initUserBuilding();
    })();
  });
  overlayRoot.addEventListener('authsignout', () => {
    // PR4.16 â€” mesmo caminho do "Sair do Sistema" do perfil: muro real
    signOutReal();
    overlay.hideAuthModal();
    overlay.toast(t('toast.authBye'));
  });
  // authclose: o modal jÃ¡ se esconde sozinho no overlay; nada a fazer aqui.

  /**
   * Login (aqui ou no resume abaixo): a NUVEM manda quando existe â€”
   * restaura o snapshot da conta; conta vazia â†’ sobe a cena local (1Âª vez).
   * Deslogar: mantÃ©m a cena local do browser (nada Ã© apagado).
   */
  const onLogin = () => {
    void (async () => {
      // PR4.16 â€” muro de pÃ© (logout): o mundo em memÃ³ria estÃ¡ zerado; nada
      // sobe nem desce da nuvem senÃ£o o PUT apagaria a cena da conta.
      if (persistLocked) return;
      if (document.querySelector('.note-rich-backdrop, .note-editor')) return;
      const remote = await auth.getRemoteScene();
      if (persistLocked || forceWall) return; // saiu do sistema no meio do fetch
      if (document.querySelector('.note-rich-backdrop, .note-editor')) return;
      if (remote && Array.isArray(remote.objects) && remote.objects.length > 0) {
        world.loadSnapshot(remote);
        await repo.saveScene(world.toSnapshot()).catch(() => {});
        overlay.toast(t('toast.cloudRestored', { n: remote.objects.length }));
      } else {
        const snap = world.toSnapshot();
        // NÃ£o sobrescrever a nuvem se a cena atual estiver vazia ou for apenas a cena demo padrÃ£o
        if (snap.objects.length === 0 || isDemoSeedSnapshot(snap)) return;
        const ok = await auth.putRemoteScene(snap);
        if (ok) overlay.toast(t('toast.cloudUploaded', { n: snap.objects.length }));
        else console.warn('sync inicial na nuvem falhou (segue em modo local)');
      }
    })();
  };
  auth.onChanged((session) => {
    if (session) onLogin();
  });
  // Atualiza o badge de sessÃ£o (o carregamento inicial da cena jÃ¡ ocorre em initUserBuilding)
  void auth.getSession().then((s) => {
    overlay.setAuthState(s);
  });

  // Sync por snapshot (spec PR27): PUT com debounce e fila serializada para evitar
  // que um PUT antigo sobrescreva uma ediÃ§Ã£o mais recente.
  let cloudSyncInFlight = false;
  let cloudSyncQueued = false;
  const flushCloudSyncNow = async (): Promise<boolean> => {
    if (cloudSyncTimer) {
      window.clearTimeout(cloudSyncTimer);
      cloudSyncTimer = 0;
    }
    if (persistLocked) return false;
    if (cloudSyncInFlight) {
      cloudSyncQueued = true;
      return true;
    }
    cloudSyncInFlight = true;
    try {
      const snap = world.toSnapshot();
      if ((snap.objects.length > 0 || (snap.boxes && snap.boxes.length > 0)) && !isDemoSeedSnapshot(snap)) {
        await repo.saveScene(snap).catch(() => {});
      }
      if (!auth.current()) return false;
      const hasContent = snap.objects.length > 0 || (snap.boxes?.length ?? 0) > 1;
      if (!hasContent || isDemoSeedSnapshot(snap)) return false;
      return await auth.putRemoteScene(snap);
    } finally {
      cloudSyncInFlight = false;
      if (cloudSyncQueued) {
        cloudSyncQueued = false;
        void flushCloudSyncNow();
      }
    }
  };

  const queueCloudSync = () => {
    if (!auth.current()) return;
    if (persistLocked) return; // muro de pÃ©: nÃ£o subir snapshot zerado
    if (cloudSyncTimer) return; // jÃ¡ hÃ¡ um PUT agendado â€” nÃ£o resetar
    cloudSyncTimer = window.setTimeout(() => {
      cloudSyncTimer = 0;
      void flushCloudSyncNow().then((ok) => {
        if (!ok && auth.current() && !persistLocked) {
          console.warn('sync na nuvem falhou (seguindo em modo local)');
        }
      });
    }, 3000);
  };

  // A (resize por arraste): estado do gesto
  let resizeGesture: { startScale: number; center: { x: number; y: number; z: number }; dist0: number } | null = null;

  // Handle de resize: callback do overlay â€” inicia listeners globais p/ move/up
  overlay.onResizeStart((e: PointerEvent) => {
    const bounds = world.getSelectionBounds();
    if (!bounds) return;
    const center = bounds.center;
    const screenCenter = renderer.projectToScreen(center);
    if (!screenCenter.visible) return;
    const dx = e.clientX - screenCenter.x;
    const dy = e.clientY - screenCenter.y;
    const dist0 = Math.hypot(dx, dy);
    if (dist0 < 1) return;
    const ids = world.getSelectedIds();
    let avgScale = 1;
    if (ids.length > 0) {
      let sum = 0;
      for (const id of ids) {
        const obj = world.getObject(id);
        if (obj) sum += obj.scale > 0 ? obj.scale : 1;
      }
      avgScale = sum / ids.length;
    }
    resizeGesture = { startScale: avgScale, center, dist0 };

    // Listeners globais p/ o gesto de resize
    const onMove = (me: PointerEvent) => {
      if (!resizeGesture) return;
      const dx = me.clientX - screenCenter.x;
      const dy = me.clientY - screenCenter.y;
      const dist = Math.hypot(dx, dy);
      const factor = dist / resizeGesture.dist0;
      const targetScale = resizeGesture.startScale * factor;
      world.setScaleSelection(targetScale);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      resizeGesture = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    e.preventDefault();
    e.stopPropagation();
  });

  // PR11 â€” handle de rotaÃ§Ã£o: clique reseta (reto), arrastar gira em Y
  overlay.onRotateStart((e: PointerEvent) => {
    const ids = world.getSelectedIds();
    if (ids.length === 0) return;
    const id = ids[0];
    const obj = world.getObject(id);
    if (!obj) return;
    // Clique simples (sem movimento) = reseta rotaÃ§Ã£o para 0 (reto)
    const rot0 = obj.pose.rotation;
    const startScreen = { x: e.clientX, y: e.clientY };
    let moved = false;
    const onMove = (me: PointerEvent) => {
      const dx = me.clientX - startScreen.x;
      if (Math.abs(dx) > 4) moved = true;
      // Giro em torno do eixo Y proporcional ao movimento horizontal
      const angle = (dx * 0.01) % (Math.PI * 2);
      const q = { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) };
      // Aplica delta sobre a rotaÃ§Ã£o inicial (quat = q * rot0)
      const r = rot0;
      const next = {
        x: r.w * q.x + r.x * q.w + r.y * q.z - r.z * q.y,
        y: r.w * q.y - r.x * q.z + r.y * q.w + r.z * q.x,
        z: r.w * q.z + r.x * q.y - r.y * q.x + r.z * q.w,
        w: r.w * q.w - r.x * q.x - r.y * q.y - r.z * q.z,
      };
      // rotateSelectionTo jÃ¡ marca o mundo como dirty
      world.rotateSelectionTo(id, next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) {
        // Clique parado â†’ reseta rotaÃ§Ã£o (reto)
        world.rotateSelectionTo(id, { x: 0, y: 0, z: 0, w: 1 });
        overlay.toast(t('toast.rotationReset'));
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    e.preventDefault();
    e.stopPropagation();
  });

  // PR11 â€” barra deslizÃ¡vel de zoom: converte distÃ¢ncia â†” slider (funciona no prÃ©dio e na sala)
  overlay.onZoomSlider((distance: number) => {
    if (buildingView.isVisible()) {
      const bDist = 25 + ((distance - 70) / 530) * 260;
      buildingView.setZoomDistance(bDist);
      return;
    }
    world.setCamera({ ...world.getCamera(), distance });
  });
  buildingView.onZoomChange((bDist) => {
    if (!buildingView.isVisible()) return;
    const mapped = 70 + ((bDist - 25) / 260) * 530;
    overlay.setZoomSliderValue(mapped);
  });
  // Inicializa o slider com a distÃ¢ncia do preset 1 (distance: 329)
  overlay.setZoomSliderValue(329);
  overlay.onPileCloseClick(() => {
    if (world.closeOpenPile()) overlay.toast(t('toast.pileClosed'));
  });

  // Pile Widget Halo (P1): aÃ§Ãµes do anel de widgets da pilha
  overlay.onPileHaloAction((pileId, action) => {
    switch (action) {
      case 'grid':
        world.togglePileGrid(pileId);
        break;
      case 'fan':
        world.togglePileFan(pileId);
        break;
      case 'leaf':
        world.navigatePile(pileId, 1);
        break;
      case 'messy':
        world.togglePileMessy(pileId);
        break;
      case 'break':
        world.breakPile(pileId);
        break;
    }
  });

  // AÃ§Ãµes de Scrub (P1 â€” Dwell & Scrub)
  overlay.onScrubItemSelect((pileId, itemId) => {
    world.selectScrubItem(pileId, itemId);
  });
  overlay.onScrubHover?.((pileId, index) => {
    world.setScrubIndex(pileId, index);
  });

  // Flush imediato de persistÃªncia: o rAF do loop morre com a aba oculta,
  // entÃ£o salvamos na hora em que ela esconde/recarrega (fecha a janela de perda
  // de atÃ© 2 s do SAVE_INTERVAL â€” cobre notas, pose, pilhas e cÃ¢mera).
  // A PRIMEIRA falha de save vira toast: antes era sÃ³ console.warn e o usuÃ¡rio
  // sÃ³ descobria a perda quando o F5 zerava a cena (bug do fallback idb-sqlite).
  let saveFailToastShown = false;
  const flushNow = () => {
    // PR4.16 â€” muro de pÃ©: NUNCA gravar o mundo zerado do logout por cima
    // da cena salva do usuÃ¡rio (o dado continua no repo/nuvem, intacto).
    if (persistLocked) return;
    repo
      .saveScene(world.toSnapshot())
      .then(() => queueCloudSync())
      .catch((e) => {
        console.warn('save falhou', e);
        if (!saveFailToastShown) {
          saveFailToastShown = true;
          overlay.toast(t('toast.saveFailed'));
        }
      });
  };
  const onVisibilityFlush = () => {
    if (document.visibilityState === 'hidden') flushNow();
  };

  // Main loop com flush de persistÃªncia + handle de resize + halo de pilha
  const loop = new MainLoop({
    world,
    onRender: () => {
      renderer.render();
      // Atualiza handle de resize (A): projeta 8 cantos do bbox â†’ AABB tela â†’ canto sup-dir
      const bounds = world.getSelectionBounds();
      if (bounds && world.getSelectedIds().length > 0) {
        const { min, max } = bounds;
        const corners = [
          { x: min.x, y: min.y, z: min.z },
          { x: max.x, y: min.y, z: min.z },
          { x: min.x, y: max.y, z: min.z },
          { x: max.x, y: max.y, z: min.z },
          { x: min.x, y: min.y, z: max.z },
          { x: max.x, y: min.y, z: max.z },
          { x: min.x, y: max.y, z: max.z },
          { x: max.x, y: max.y, z: max.z },
        ];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let anyVisible = false;
        for (const c of corners) {
          const s = renderer.projectToScreen(c);
          if (s.visible) {
            anyVisible = true;
            minX = Math.min(minX, s.x);
            minY = Math.min(minY, s.y);
            maxX = Math.max(maxX, s.x);
            maxY = Math.max(maxY, s.y);
          }
        }
        if (anyVisible) {
          overlay.setResizeHandle({ x: maxX, y: minY });
          // PR11 â€” handle de rotaÃ§Ã£o no canto oposto (inf-esq)
          overlay.setRotateHandle({ x: minX, y: maxY });
        } else {
          overlay.setResizeHandle(null);
          overlay.setRotateHandle(null);
        }
      } else {
        overlay.setResizeHandle(null);
        overlay.setRotateHandle(null);
      }

      // Atualiza animaÃ§Ã£o da arquitetura procedural TRON (paredes, salas, links de energia)
      blueprint.sync(world);
      blueprint.tick(performance.now() * 0.001);

      // PR9 â€” pilha aberta em grade: painel de vidro no piso + botÃ£o âœ•
      const aberta = world.getOpenGridPile();
      if (aberta) {
        renderer.setPilePanel({ x: aberta.center.x, z: aberta.center.z, hw: aberta.hw, hd: aberta.hd });
        const topo = renderer.projectToScreen({
          x: aberta.center.x,
          y: 4,
          z: aberta.center.z - aberta.hd,
        });
        overlay.setPileCloseBtn(topo.visible ? { x: topo.x, y: topo.y } : null);
      } else {
        renderer.setPilePanel(null);
        overlay.setPileCloseBtn(null);
      }

      // Atualiza Pile Widget Halo (P1): projeta topo central da pilha â†’ tela
      const haloState = world.getPileHaloState();      if (haloState) {
        const center = world.getPileCenter(haloState.pileId);
        if (center) {
          const s = renderer.projectToScreen(center);
          if (s.visible) {
            overlay.setPileHalo({
              pileId: haloState.pileId,
              screen: { x: s.x, y: s.y },
              layout: haloState.layout,
              messy: haloState.messy,
              itemCount: haloState.itemCount,
            });
          } else {
            overlay.setPileHalo(null);
          }
        } else {
          overlay.setPileHalo(null);
        }
      } else {
        overlay.setPileHalo(null);
      }

      // Atualiza Dwell Ring (P1 â€” Dwell & Scrub): projeta centro da pilha â†’ tela
      const dwellState = world.getDwellRingState();
      if (dwellState) {
        const center = world.getPileCenter(dwellState.pileId);
        if (center) {
          const s = renderer.projectToScreen(center);
          if (s.visible) {
            overlay.setDwellRing({
              pileId: dwellState.pileId,
              screen: { x: s.x, y: s.y },
              progress: dwellState.progress,
              active: dwellState.active,
            });
          } else {
            overlay.setDwellRing(null);
          }
        } else {
          overlay.setDwellRing(null);
        }
      } else {
        overlay.setDwellRing(null);
      }

      // Atualiza Scrub Strip (P1 â€” Faixa de miniaturas do scrub): projeta centro da pilha â†’ tela
      const scrubState = world.getScrubStripState();
      if (scrubState) {
        const center = world.getPileCenter(scrubState.pileId);
        if (center) {
          const s = renderer.projectToScreen(center);
          if (s.visible) {
            overlay.setScrubStrip({
              pileId: scrubState.pileId,
              screen: { x: s.x, y: s.y },
              items: scrubState.items,
              activeIndex: scrubState.activeIndex,
            });
          } else {
            overlay.setScrubStrip(null);
          }
        } else {
          overlay.setScrubStrip(null);
        }
      } else {
        overlay.setScrubStrip(null);
      }

      // PR18/PR20 â€” destaques da busca: um retÃ¢ngulo na BORDA da nota;
      // o match atual ganha o estilo `.cur` (voar atÃ© ele Ã© do world).
      // O tamanho vem dos 8 cantos da caixa projetados na tela â€” o destaque
      // "veste" a nota em qualquer Ã¢ngulo de cÃ¢mera (chÃ£o/parede).
      const searchState = world.getSearchState();
      if (searchState && searchState.ids.length > 0) {
        const markers: Array<{ id: string; x: number; y: number; w: number; h: number; cur: boolean }> = [];
        for (let i = 0; i < searchState.ids.length; i++) {
          const o = world.getObject(searchState.ids[i]);
          if (!o) continue;
          const he = o.meta.halfExtents;
          if (!he) continue;
          const s0 = renderer.projectToScreen(o.pose.position);
          if (!s0.visible) continue;
          const esc = o.scale > 0 ? o.scale : 1;
          // 4 cantos da FACE DE CIMA da nota (+he.y) rotacionados pela pose â†’
          // envelope na tela (a face de baixo, projetada em perspectiva,
          // deslocava o destaque para fora da nota)
          let minX = s0.x, maxX = s0.x, minY = s0.y, maxY = s0.y;
          for (let c = 0; c < 4; c++) {
            const off = rotateVec3ByQuat(
              {
                x: (c & 1 ? 1 : -1) * he.x * esc,
                y: he.y * esc,
                z: (c & 2 ? 1 : -1) * he.z * esc,
              },
              o.pose.rotation,
            );
            const s = renderer.projectToScreen({
              x: o.pose.position.x + off.x,
              y: o.pose.position.y + off.y,
              z: o.pose.position.z + off.z,
            });
            if (!s.visible) continue;
            minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
            minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
          }
          markers.push({
            id: searchState.ids[i],
            x: (minX + maxX) / 2,
            y: (minY + maxY) / 2,
            w: maxX - minX,
            h: maxY - minY,
            cur: i === searchState.index,
          });
        }
        overlay.setSearchMarkers(markers);
      } else {
        overlay.setSearchMarkers(null);
      }
    },
    onFlush: () => {
      if (activeTronGame) return;
      flushNow();
    },
  });
  loop.start();

  // PersistÃªncia (item A): salva ao esconder a aba e ao descarregar a pÃ¡gina
  document.addEventListener('visibilitychange', onVisibilityFlush);
  window.addEventListener('pagehide', flushNow);

  // Watcher de pasta (M2): polling + diff, pausado com a aba oculta
  const WATCH_MS = 5000;
  const watcher = window.setInterval(() => {
    if (document.hidden) return;
    void files.syncDirectory().then((d) => {
      if (d.added || d.removed) {
        overlay.toast(t('toast.folderUpdated', { added: d.added, removed: d.removed }));
      }
    });
  }, WATCH_MS);

  // PR12 â†’ alarme REAL do lembrete. O beep antigo era perdido: um AudioContext
  // novo nascia "suspended" fora de gesture (autoplay policy) e o toast sumia em
  // 2,6 s. Agora: bipes por ~12 s (param no 1Âº clique/tecla), banner fixo atÃ©
  // dispensar e Notification do sistema (clÃ¡ssica ou via service worker da PWA).
  let alarmCtx: AudioContext | null = null;
  let alarmTimer: number | null = null;

  const getAlarmCtx = (): AudioContext | null => {
    try {
      if (!alarmCtx) {
        const Ctx =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return null;
        alarmCtx = new Ctx();
      }
      if (alarmCtx.state === 'suspended') void alarmCtx.resume().catch(() => {});
      return alarmCtx;
    } catch {
      return null;
    }
  };

  // autoplay policy: Ã¡udio sÃ³ toca apÃ³s interaÃ§Ã£o do usuÃ¡rio â€” destravamos o
  // contexto em QUALQUER clique/tecla para o prÃ³ximo bipe valer.
  const unlockAudio = () => {
    if (alarmCtx?.state === 'suspended') void alarmCtx.resume().catch(() => {});
  };
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);

  const stopAlarm = () => {
    if (alarmTimer !== null) {
      window.clearInterval(alarmTimer);
      alarmTimer = null;
    }
  };

  const startAlarm = () => {
    stopAlarm();
    const ac = getAlarmCtx();
    let left = 15; // 15 bipes Ã— 800 ms â‰ˆ 12 s de alarme
    const chirp = () => {
      if (!ac) return;
      try {
        const t0 = ac.currentTime;
        for (const [freq, off] of [
          [880, 0],
          [1175, 0.18],
        ] as const) {
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.type = 'triangle';
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.0001, t0 + off);
          gain.gain.exponentialRampToValueAtTime(0.25, t0 + off + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.16);
          osc.connect(gain);
          gain.connect(ac.destination);
          osc.start(t0 + off);
          osc.stop(t0 + off + 0.18);
        }
      } catch {
        // sem Ã¡udio (ex.: headless) â€” o banner e a notificaÃ§Ã£o ainda avisam
      }
    };
    chirp();
    alarmTimer = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        stopAlarm();
        return;
      }
      unlockAudio();
      chirp();
    }, 800);
    // o usuÃ¡rio viu o aviso? o 1Âº clique/tecla encerra o alarme
    const halt = () => {
      stopAlarm();
      window.removeEventListener('pointerdown', halt);
      window.removeEventListener('keydown', halt);
    };
    window.addEventListener('pointerdown', halt);
    window.addEventListener('keydown', halt);
  };

  /** NotificaÃ§Ã£o do sistema: desktop usa a clÃ¡ssica; Android exige SW da PWA. */
  const notifySystem = (title: string, body: string) => {
    try {
      if (!('Notification' in window)) return;
      if (Notification.permission === 'default') {
        // nunca pediu â†’ tenta agora (o banner cobre caso o usuÃ¡rio negue)
        void Notification.requestPermission()
          .then((p) => {
            if (p === 'granted') notifySystem(title, body);
          })
          .catch(() => {});
        return;
      }
      if (Notification.permission !== 'granted') return;
      try {
        new Notification(title, { body });
      } catch {
        // Android lanÃ§a aqui â†’ mostra via service worker da PWA
        void navigator.serviceWorker?.ready
          .then((reg) => reg.showNotification(title, { body, tag: 'bumptop-reminder' }))
          .catch(() => {});
      }
    } catch {
      // sem Notification (contexto inseguro) â€” banner + som avisam
    }
  };

  const checkReminders = () => {
    const now = Date.now();
    for (const o of world.listObjects()) {
      if ((o.typeFlags & TypeFlags.StickyNote) === 0) continue;
      if (typeof o.meta.noteReminder !== 'number') continue;
      if (o.meta.noteReminderFired === true) continue;
      if ((o.meta.noteReminder as number) > now) continue;
      world.markNoteReminderFired(o.id);
      persistObject(o.id);
      const nome =
        (o.meta.noteTitle as string) ||
        (o.meta.noteText as string)?.slice(0, 40) ||
        t('ui.noteTitle');
      startAlarm();
      overlay.alarm(t('toast.reminderDue', { title: nome }));
      notifySystem(nome, ((o.meta.noteText as string) ?? '').slice(0, 120));
    }
  };
  checkReminders(); // checagem imediata no bootstrap (vencidos ao carregar)
  const REMIND_MS = 5000; // era 10 s â€” 5 s de latÃªncia mÃ¡xima no alarme
  const remitter = window.setInterval(checkReminders, REMIND_MS);

  return {
    world,
    repo,
    loop,
    files,
    renderer,
    overlay,
    auth,
    dispose() {
      loop.stop();
      window.clearInterval(watcher);
      window.clearInterval(remitter);
      input.detach();
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibilityFlush);
      window.removeEventListener('pagehide', flushNow);
      overlayRoot.removeEventListener('resetcamera', onResetCamera);
      renderer.getCanvas().removeEventListener('dblclick', onDblClick);
      renderer.dispose();
      physics.dispose();
      repo.close();
      buildingView.dispose();
    },
  };
}

const DEMO_SEED_LABELS = new Set([
  'relatorio.pdf',
  'foto.jpg',
  'notas.txt',
  'planilha.xlsx',
  'apresentacao.pptx',
  'codigo.zip',
  'Minha Pasta',
]);

function isDemoSeedSnapshot(snap: ReturnType<World['toSnapshot']>): boolean {
  if (snap.objects.length === 0 || snap.objects.length > DEMO_SEED_LABELS.size) return false;
  if (snap.boxes && snap.boxes.some((b) => b.id !== 'box-default')) return false;
  return snap.objects.every(
    (o) =>
      !o.meta?.noteText &&
      !o.meta?.fsPath &&
      typeof o.label === 'string' &&
      DEMO_SEED_LABELS.has(o.label),
  );
}

/** CenÃ¡rio de demonstraÃ§Ã£o: cards finos deitados na mesa com Ã­cone e rÃ³tulo. */
function seedDemoScene(world: World): void {
  const colors = ['#4f9cff', '#ff6b6b', '#51cf66', '#ffd43b', '#cc5de8', '#ff922b'];
  const labels = ['relatorio.pdf', 'foto.jpg', 'notas.txt', 'planilha.xlsx', 'apresentacao.pptx', 'codigo.zip'];
  for (let i = 0; i < 6; i++) {
    const x = (i % 3) * 26 - 26;
    const z = Math.floor(i / 3) * 26 - 13;
    // Fichas finas deitadas no chÃ£o (halfExtents.y = 0.6)
    const id = world.addBox({ x, y: 0.8, z }, { x: 7, y: 0.6, z: 8.5 }, colors[i], labels[i]);
    // Textura do card com Ã­cone + nome impresso
    world.setObjectThumb(id, iconForExt(labels[i].split('.').pop() ?? '', labels[i]));
  }
  // Um empilhado p/ testar depois
  const pileId = world.addBox({ x: 50, y: 0.8, z: 0 }, { x: 7, y: 0.6, z: 8.5 }, '#20c997', 'Minha Pasta');
  world.setObjectThumb(pileId, iconForExt('folder', 'Minha Pasta'));
}

// O filesystem real (Modo A/B) entra no M2; placeholder p/ tipar o contexto.
export type FileSystemLike = IFileSystem;

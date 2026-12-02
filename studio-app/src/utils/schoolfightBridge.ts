import JSZip from 'jszip';
import { githubGetContents, githubPutFile } from './githubClient';
import { loadImage, removeBackgroundFromImageData, triggerDownload } from './imageProcessing';
import type { BgRemovalMode } from '../types/sprite';

export const STUDIO_STORAGE_KEY = 'schoolfight_studio_v13';
export const CLOUD_SYNC_CFG_KEY = 'schoolfight_cloud_sync_cfg_v1';
export const CALIBRATOR_STORAGE_KEY = 'schoolfight_size_calibrator_v1';
export const IDB_NAME = 'SchoolFightCustomSpritesDB_v1';
export const IDB_STORE = 'sheets';
export const LIVE_SYNC_CHANNEL = 'schoolfight_live_sync_v1';

export interface ActionCalibrationTransform {
  scalePct: number;
  offsetX: number;
  offsetY: number;
  updatedAt?: number;
}

export function isInternalSpriteRecordKey(sheetKey: string): boolean {
  return (
    sheetKey.startsWith('turnaround:') ||
    sheetKey.startsWith('bg:') ||
    sheetKey.startsWith('item:') ||
    sheetKey.startsWith('raw_base:')
  );
}

export function formatKeyCodeLabel(code?: string | null): string {
  if (!code) return '未綁定';
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'Space') return 'Space';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  return code;
}

export function loadCalibratorTransforms(): Record<string, ActionCalibrationTransform> {
  try {
    const raw = localStorage.getItem(CALIBRATOR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ActionCalibrationTransform>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCalibratorTransforms(map: Record<string, ActionCalibrationTransform>): void {
  try {
    localStorage.setItem(CALIBRATOR_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export async function clearActionBaseAndCalibration(sheetKey: string): Promise<void> {
  await LocalSpriteDB.deleteSheet(`raw_base:${sheetKey}`);
  const cur = loadCalibratorTransforms();
  if (cur[sheetKey]) {
    delete cur[sheetKey];
    saveCalibratorTransforms(cur);
  }
}

export const CORE_HERO_DEFAULT_KEYS: Record<string, string> = {
  dash: 'ShiftLeft',
  lightAttack: 'Numpad4',
  heavyAttack: 'Numpad5',
  special: 'Numpad0',
  jump: 'Space',
};

export type SuperArmorMode = 'none' | 'attack' | 'hits' | 'always';
export type KnockbackMode = 'normal' | 'resist' | 'immune';
export type WallSlamMode = 'off' | 'dashLight' | 'heavy' | 'all';
export type CharacterRole = 'hero' | 'boss' | 'monster' | 'custom';
export type ActionTriggerType =
  | 'on_idle'
  | 'on_move'
  | 'on_attack'
  | 'on_hurt'
  | 'on_ko'
  | 'on_low_hp'
  | 'on_spawn'
  | 'custom';

export interface ActionFxConfig {
  shake?: number;
  flashColor?: string;
  trailColor?: string;
  sfxPitch?: number;
}

export interface CombatParams {
  scale: number;
  hp: number;
  superArmor: SuperArmorMode;
  armorHits: number;
  flinchOnHit: boolean;
  hitstunMult: number;
  knockbackMode: KnockbackMode;
  wallSlamMode: WallSlamMode;
  speedMult: number;
  dmgMult: number;
}

export interface StudioActionItem {
  id: string;
  label: string;
  sheetKey: string;
  file: string;
  cols: number;
  rows: number;
  frameCount: number;
  fps: number;
  loop: boolean;
  trigger: ActionTriggerType;
  condition: string;
  priority: number;
  triggerDesc?: string;
  key?: string | null;
  custom?: boolean;
  builtin?: boolean;
  fx?: ActionFxConfig;
}

export interface StudioCharacter {
  id: string;
  name: string;
  role: CharacterRole;
  enemyKey?: string;
  builtin?: boolean;
  turnaround?: string;
  turnaroundBuiltin?: boolean;
  actions: StudioActionItem[];
}

export interface StudioBackgroundItem {
  id: string;
  name: string;
  stage: number;
  parallax: number;
  file: string;
  builtin?: boolean;
}

export interface StudioSupplyItem {
  id: string;
  name: string;
  effect: 'heal' | 'power' | 'score' | 'shield' | 'speed';
  value: number;
  file: string;
  builtin?: boolean;
}

export interface CustomSheetRecord {
  sheetKey: string;
  actionId?: string;
  dataUrl: string;
  cols: number;
  rows: number;
  frameCount: number;
  fps: number;
  anchorX: number;
  anchorY: number;
  loop?: boolean;
  trigger?: ActionTriggerType;
  condition?: string;
  fx?: ActionFxConfig;
  updatedAt: number;
}

export interface StudioStorageData {
  allOverrides: Record<
    string,
    Array<{
      id: string;
      label: string;
      fps: number;
      key?: string | null;
      cols: number;
      rows: number;
      frameCount: number;
      custom?: boolean;
      sheetKey: string;
      triggerDesc?: string;
      loop?: boolean;
      trigger?: ActionTriggerType;
      condition?: string;
    }>
  >;
  combatParams: Record<string, CombatParams>;
  viewMode?: 'list' | 'grid';
  extraChars: Array<{
    id: string;
    name: string;
    role: 'custom';
    turnaround?: string;
    actions: StudioActionItem[];
  }>;
  extraBackgrounds?: StudioBackgroundItem[];
  extraItems?: StudioSupplyItem[];
}

export interface CloudSyncConfig {
  repo: string;
  branch: string;
  token: string;
  autoUpload: boolean;
  smartAutoGrid: boolean;
}

export const TRIGGER_LABELS: Record<ActionTriggerType, string> = {
  on_idle: '待機循環 (on_idle)',
  on_move: '移動／奔跑 (on_move)',
  on_attack: '發動攻擊 (on_attack)',
  on_hurt: '受擊硬直 (on_hurt)',
  on_ko: '擊倒退場 (on_ko)',
  on_low_hp: '低血量暴走 (on_low_hp)',
  on_spawn: '登場瞬間 (on_spawn)',
  custom: '自訂條件觸發 (custom)',
};

export const BASE_ENEMY_STATS: Record<
  string,
  {
    hp: number;
    scale: number;
    armor: boolean;
    variants?: Array<{ id: string; label: string; rgb: [number, number, number] }>;
  }
> = {
  whale_boss: { hp: 620, scale: 1.22, armor: true },
  donghua_boss: { hp: 760, scale: 2.02, armor: true },
  boss: { hp: 520, scale: 1.45, armor: true },
  zebra_rush: {
    hp: 132,
    scale: 1.06,
    armor: false,
    variants: [
      { id: 'white', label: '墨白', rgb: [252, 252, 255] },
      { id: 'grey', label: '鐵灰', rgb: [212, 220, 232] },
      { id: 'brown', label: '赤棕', rgb: [248, 234, 214] },
      { id: 'gold', label: '白金', rgb: [255, 246, 208] },
      { id: 'blue', label: '冰藍', rgb: [224, 244, 255] },
    ],
  },
  joey_kangaroo: {
    hp: 138,
    scale: 1.08,
    armor: false,
    variants: [
      { id: 'white', label: '琥珀棕', rgb: [224, 145, 72] },
      { id: 'grey', label: '銀灰', rgb: [168, 178, 194] },
      { id: 'pink', label: '草莓粉', rgb: [251, 146, 188] },
      { id: 'cream', label: '雪奶白', rgb: [252, 238, 212] },
      { id: 'blue', label: '晴空藍', rgb: [132, 188, 248] },
    ],
  },
  kangaroo: { hp: 128, scale: 1.04, armor: false },
  zebra: { hp: 120, scale: 1.04, armor: false },
  koala: { hp: 118, scale: 1.02, armor: false },
  capybara: { hp: 182, scale: 1.08, armor: true },
  fat_tiger: { hp: 155, scale: 1.04, armor: false },
  cactus: { hp: 134, scale: 1.05, armor: false },
  wizard_ghost: { hp: 126, scale: 1.06, armor: false },
  penguin_king: { hp: 155, scale: 1.08, armor: true },
  penguin_ice: { hp: 122, scale: 1.02, armor: false },
  rabbit: {
    hp: 96,
    scale: 0.98,
    armor: false,
    variants: [
      { id: 'white', label: '雪白', rgb: [255, 250, 248] },
      { id: 'pink', label: '粉櫻', rgb: [255, 186, 214] },
      { id: 'milktea', label: '奶茶', rgb: [250, 218, 162] },
      { id: 'lavender', label: '芋紫', rgb: [218, 188, 255] },
      { id: 'mint', label: '薄荷', rgb: [176, 244, 212] },
    ],
  },
  ghost: {
    hp: 112,
    scale: 1.02,
    armor: false,
    variants: [
      { id: 'white', label: '蒼白', rgb: [248, 250, 255] },
      { id: 'iceblue', label: '冰藍', rgb: [174, 236, 255] },
      { id: 'purple', label: '紫焰', rgb: [224, 192, 255] },
      { id: 'green', label: '螢光綠', rgb: [178, 248, 212] },
      { id: 'pink', label: '櫻粉', rgb: [255, 202, 228] },
    ],
  },
  sheep: {
    hp: 132,
    scale: 1.04,
    armor: false,
    variants: [
      { id: 'white', label: '雲白', rgb: [255, 248, 236] },
      { id: 'pink', label: '粉莓', rgb: [255, 192, 216] },
      { id: 'gold', label: '黃金', rgb: [255, 226, 122] },
      { id: 'blue', label: '天藍', rgb: [168, 224, 255] },
      { id: 'mint', label: '薄荷', rgb: [178, 246, 208] },
    ],
  },
  pig: { hp: 118, scale: 1.04, armor: false },
  slime: { hp: 95, scale: 1.04, armor: false },
  slime_mini: { hp: 48, scale: 0.68, armor: false },
  mushroom: { hp: 88, scale: 0.98, armor: false },
  puffer: { hp: 124, scale: 1.04, armor: true },
  star: { hp: 98, scale: 1.0, armor: false },
};

export function getDefaultCombatParams(char: Pick<StudioCharacter, 'id' | 'role' | 'enemyKey'>): CombatParams {
  if (char.role === 'hero') {
    return {
      scale: 1.0,
      hp: 140,
      superArmor: 'none',
      armorHits: 3,
      flinchOnHit: true,
      hitstunMult: 1.0,
      knockbackMode: 'normal',
      wallSlamMode: 'off',
      speedMult: 1.0,
      dmgMult: 1.0,
    };
  }
  const snap = (char.enemyKey && BASE_ENEMY_STATS[char.enemyKey]) || null;
  return {
    scale: snap ? snap.scale : 1.0,
    hp: snap ? snap.hp : 120,
    superArmor: snap?.armor ? 'attack' : 'none',
    armorHits: char.role === 'boss' ? 4 : 3,
    flinchOnHit: true,
    hitstunMult: 1.0,
    knockbackMode: 'normal',
    wallSlamMode: 'off',
    speedMult: 1.0,
    dmgMult: 1.0,
  };
}

export function isCombatParamsModified(
  char: Pick<StudioCharacter, 'id' | 'role' | 'enemyKey'>,
  current?: Partial<CombatParams>
): boolean {
  if (!current) return false;
  const def = getDefaultCombatParams(char);
  const c = { ...def, ...current };
  return (
    Math.abs(c.scale - def.scale) > 0.005 ||
    c.hp !== def.hp ||
    c.superArmor !== def.superArmor ||
    (c.superArmor === 'hits' && c.armorHits !== def.armorHits) ||
    c.flinchOnHit !== def.flinchOnHit ||
    Math.abs(c.hitstunMult - def.hitstunMult) > 0.01 ||
    c.knockbackMode !== def.knockbackMode ||
    c.wallSlamMode !== def.wallSlamMode ||
    Math.abs(c.speedMult - def.speedMult) > 0.01 ||
    Math.abs(c.dmgMult - def.dmgMult) > 0.01
  );
}

// ============================================================================
// Condition Parser Bridge
// ============================================================================
interface GlobalWithCatalog {
  GameCatalog?: {
    characters?: Array<Record<string, unknown>>;
    backgrounds?: Array<Record<string, unknown>>;
    items?: Array<Record<string, unknown>>;
  };
  ConditionParser?: {
    validateCondition: (cond: string) => { ok: boolean; error?: string };
    WHITELIST?: string[];
  };
}

export function validateTriggerCondition(cond: string): { ok: boolean; error?: string } {
  if (!cond || !cond.trim()) return { ok: true };
  const cp = (window as unknown as GlobalWithCatalog).ConditionParser;
  if (cp?.validateCondition) {
    return cp.validateCondition(cond);
  }
  if (cond.length > 200) return { ok: false, error: '條件式過長（上限 200 字元）' };
  return { ok: true };
}

// ============================================================================
// Local IndexedDB (SchoolFightCustomSpritesDB_v1)
// ============================================================================
function openSpriteDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('此瀏覽器不支援 IndexedDB'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'sheetKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const LocalSpriteDB = {
  async getAllSheets(): Promise<Record<string, CustomSheetRecord>> {
    try {
      const db = await openSpriteDB();
      const rows = await new Promise<CustomSheetRecord[]>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => {
          db.close();
          resolve((req.result as CustomSheetRecord[]) || []);
        };
        req.onerror = () => {
          db.close();
          resolve([]);
        };
      });
      const map: Record<string, CustomSheetRecord> = {};
      for (const r of rows) {
        if (r?.sheetKey) map[r.sheetKey] = r;
      }
      return map;
    } catch {
      return {};
    }
  },

  async putSheet(record: CustomSheetRecord): Promise<void> {
    const db = await openSpriteDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async deleteSheet(sheetKey: string): Promise<void> {
    try {
      const db = await openSpriteDB();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(sheetKey);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      });
    } catch {
      // ignore
    }
  },

  async clearAll(): Promise<void> {
    try {
      const db = await openSpriteDB();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      });
    } catch {
      // ignore
    }
  },
};

// ============================================================================
// LocalStorage State & Cloud Sync Config
// ============================================================================
export function loadStudioStorage(): StudioStorageData {
  try {
    const raw = localStorage.getItem(STUDIO_STORAGE_KEY);
    if (!raw) {
      return { allOverrides: {}, combatParams: {}, viewMode: 'list', extraChars: [] };
    }
    const parsed = JSON.parse(raw) as Partial<StudioStorageData>;
    return {
      allOverrides: parsed.allOverrides || {},
      combatParams: parsed.combatParams || {},
      viewMode: parsed.viewMode === 'grid' ? 'grid' : 'list',
      extraChars: Array.isArray(parsed.extraChars) ? parsed.extraChars : [],
      extraBackgrounds: Array.isArray(parsed.extraBackgrounds) ? parsed.extraBackgrounds : [],
      extraItems: Array.isArray(parsed.extraItems) ? parsed.extraItems : [],
    };
  } catch {
    return { allOverrides: {}, combatParams: {}, viewMode: 'list', extraChars: [] };
  }
}

export function saveStudioStorage(data: StudioStorageData): void {
  try {
    localStorage.setItem(STUDIO_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
  broadcastLiveSync({ type: 'studio-updated', at: Date.now() });
}

export function loadCloudSyncCfg(): CloudSyncConfig {
  try {
    const raw = localStorage.getItem(CLOUD_SYNC_CFG_KEY);
    if (!raw) {
      return {
        repo: 'snell0804/SchoolFight-TV',
        branch: 'main',
        token: '',
        autoUpload: false,
        smartAutoGrid: true,
      };
    }
    const c = JSON.parse(raw) as Partial<CloudSyncConfig>;
    return {
      repo: c.repo || 'snell0804/SchoolFight-TV',
      branch: c.branch || 'main',
      token: c.token || '',
      autoUpload: Boolean(c.autoUpload),
      smartAutoGrid: c.smartAutoGrid !== false,
    };
  } catch {
    return {
      repo: 'snell0804/SchoolFight-TV',
      branch: 'main',
      token: '',
      autoUpload: false,
      smartAutoGrid: true,
    };
  }
}

export function saveCloudSyncCfg(patch: Partial<CloudSyncConfig>): CloudSyncConfig {
  const next = { ...loadCloudSyncCfg(), ...patch };
  try {
    localStorage.setItem(CLOUD_SYNC_CFG_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function broadcastLiveSync(payload: Record<string, unknown>): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(LIVE_SYNC_CHANNEL);
    ch.postMessage(payload);
    ch.close();
  } catch {
    // ignore
  }
}

// ============================================================================
// Catalog Loading & Merging
// ============================================================================
export function resolveAssetUrl(relativePath: string, cacheBust?: number): string {
  if (!relativePath) return '';
  if (relativePath.startsWith('data:') || relativePath.startsWith('http')) return relativePath;
  const clean = relativePath.replace(/^\.?\//, '');
  // If hosted inside SchoolFight-TV (same origin has GameCatalog), resolve relative to ./
  const hasLocalCatalog = Boolean((window as unknown as GlobalWithCatalog).GameCatalog);
  const base = hasLocalCatalog ? `./${clean}` : `https://snell0804.github.io/SchoolFight-TV/${clean}`;
  return cacheBust ? `${base}?t=${cacheBust}` : base;
}

export function loadMergedCatalog(
  storage: StudioStorageData,
  idbMap: Record<string, CustomSheetRecord>
): {
  characters: StudioCharacter[];
  backgrounds: StudioBackgroundItem[];
  items: StudioSupplyItem[];
} {
  const catalog = (window as unknown as GlobalWithCatalog).GameCatalog;
  const rawChars = catalog?.characters || [];
  const rawBgs = catalog?.backgrounds || [];
  const rawItems = catalog?.items || [];

  const characters: StudioCharacter[] = rawChars.map((c) => {
    const cid = String(c.id || '');
    const ovList = storage.allOverrides[cid] || [];
    const ovMap = new Map(ovList.map((o) => [o.id, o]));
    const rawActions = Array.isArray(c.actions) ? (c.actions as Array<Record<string, unknown>>) : [];

    const mergedActions: StudioActionItem[] = rawActions.map((a) => {
      const aid = String(a.id || '');
      const sk = String(a.sheetKey || aid);
      const ov = ovMap.get(aid);
      const rec = idbMap[sk];
      const cols = rec?.cols || ov?.cols || Number(a.cols) || 5;
      const rows = rec?.rows || ov?.rows || Number(a.rows) || 2;
      const frameCount =
        rec?.frameCount || ov?.frameCount || Number(a.frames) || cols * rows;
      const fps =
        typeof rec?.fps === 'number'
          ? rec.fps
          : typeof ov?.fps === 'number'
            ? ov.fps
            : Number(a.fps) || 12;

      return {
        id: aid,
        label: ov?.label || String(a.label || aid),
        sheetKey: sk,
        file: String(a.webp || a.png || `assets/${sk}_sheet.webp`),
        cols,
        rows,
        frameCount,
        fps,
        loop: typeof rec?.loop === 'boolean' ? rec.loop : (ov?.loop ?? Boolean(a.loop)),
        trigger: (rec?.trigger || ov?.trigger || (a.trigger as ActionTriggerType) || 'on_attack'),
        condition: rec?.condition ?? ov?.condition ?? String(a.condition || ''),
        priority: Number(a.priority) || 0,
        key:
          ov && ov.key !== undefined
            ? ov.key
            : cid === 'kuromi'
              ? (CORE_HERO_DEFAULT_KEYS[aid] ?? null)
              : null,
        builtin: true,
        fx: rec?.fx,
      };
    });

    // Append custom actions stored in allOverrides for built-in characters
    for (const ov of ovList) {
      if (ov.custom && !mergedActions.some((m) => m.id === ov.id)) {
        const sk = ov.sheetKey || ov.id;
        const rec = idbMap[sk];
        const cols = rec?.cols || ov.cols || 5;
        const rows = rec?.rows || ov.rows || 2;
        mergedActions.push({
          id: ov.id,
          label: ov.label || ov.id,
          sheetKey: sk,
          file: `assets/${sk}_sheet.webp`,
          cols,
          rows,
          frameCount: rec?.frameCount || ov.frameCount || cols * rows,
          fps: rec?.fps || ov.fps || 14,
          loop: rec?.loop ?? ov.loop ?? false,
          trigger: rec?.trigger || ov.trigger || 'on_attack',
          condition: rec?.condition ?? ov.condition ?? '',
          priority: 10,
          key: ov.key ?? null,
          custom: true,
          builtin: false,
          fx: rec?.fx,
        });
      }
    }

    const customTurnaround = idbMap[`turnaround:${cid}`]?.dataUrl;

    return {
      id: cid,
      name: String(c.name || cid),
      role: (c.role as CharacterRole) || 'monster',
      enemyKey: c.enemyKey ? String(c.enemyKey) : undefined,
      builtin: true,
      turnaround: customTurnaround || (c.turnaround ? String(c.turnaround) : `assets/turnarounds/${cid}_turnaround.webp`),
      turnaroundBuiltin: !customTurnaround && Boolean(c.turnaroundBuiltin),
      actions: mergedActions,
    };
  });

  // Append user-created custom characters
  for (const ec of storage.extraChars || []) {
    if (characters.some((c) => c.id === ec.id)) continue;
    const customTurnaround = idbMap[`turnaround:${ec.id}`]?.dataUrl;
    characters.push({
      id: ec.id,
      name: ec.name,
      role: 'custom',
      builtin: false,
      turnaround: customTurnaround || ec.turnaround,
      actions: (ec.actions || []).map((a) => {
        const sk = a.sheetKey || a.id;
        const rec = idbMap[sk];
        const cols = rec?.cols || a.cols || 5;
        const rows = rec?.rows || a.rows || 2;
        return {
          ...a,
          sheetKey: sk,
          file: a.file || `assets/${sk}_sheet.webp`,
          cols,
          rows,
          frameCount: rec?.frameCount || a.frameCount || cols * rows,
          fps: rec?.fps || a.fps || 14,
          loop: rec?.loop ?? a.loop ?? false,
          trigger: rec?.trigger || a.trigger || 'on_attack',
          condition: rec?.condition ?? a.condition ?? '',
          priority: a.priority ?? 10,
          custom: true,
          fx: rec?.fx || a.fx,
        };
      }),
    });
  }

  const backgrounds: StudioBackgroundItem[] = [
    ...rawBgs.map((b) => ({
      id: String(b.id),
      name: String(b.name || b.id),
      stage: Number(b.stage) || 1,
      parallax: Number(b.parallax) || 1.0,
      file: String(b.webp || b.png || `assets/${b.id}.webp`),
      builtin: true,
    })),
    ...(storage.extraBackgrounds || []),
  ];

  const items: StudioSupplyItem[] = [
    ...rawItems.map((it) => ({
      id: String(it.id),
      name: String(it.name || it.id),
      effect: (it.effect as StudioSupplyItem['effect']) || 'heal',
      value: Number(it.value) || 30,
      file: String(it.webp || it.png || `assets/${it.id}.webp`),
      builtin: true,
    })),
    ...(storage.extraItems || []),
  ];

  return { characters, backgrounds, items };
}

// ============================================================================
// Normalize Uploaded Sheet to Fixed 256x256 Logical Grid Cells (Anchor 128, 228)
// ============================================================================
export async function normalizeImageToGameSheet(
  srcDataUrl: string,
  opts: {
    cols: number;
    rows: number;
    frameCount: number;
    bgRemoval: BgRemovalMode;
    tolerance?: number;
    padTo256: boolean;
  }
): Promise<string> {
  const img = await loadImage(srcDataUrl);
  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = img.naturalWidth;
  rawCanvas.height = img.naturalHeight;
  const rctx = rawCanvas.getContext('2d', { willReadFrequently: true })!;
  rctx.drawImage(img, 0, 0);

  if (opts.bgRemoval !== 'none') {
    const imgData = rctx.getImageData(0, 0, rawCanvas.width, rawCanvas.height);
    const cleaned = removeBackgroundFromImageData(imgData, opts.bgRemoval, opts.tolerance ?? 42);
    rctx.putImageData(cleaned, 0, 0);
  }

  const cols = Math.max(1, opts.cols);
  const rows = Math.max(1, opts.rows);
  if (!opts.padTo256 || (rawCanvas.width === cols * 256 && rawCanvas.height === rows * 256)) {
    return rawCanvas.toDataURL('image/png');
  }

  const total = Math.max(1, Math.min(cols * rows, opts.frameCount || cols * rows));
  const sw = rawCanvas.width / cols;
  const sh = rawCanvas.height / rows;
  const out = document.createElement('canvas');
  out.width = cols * 256;
  out.height = rows * 256;
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';

  const targetH = 196;
  const baseScale = Math.min(
    targetH / Math.max(1, sh),
    (256 - 24) / Math.max(1, sw),
    (256 - 28) / Math.max(1, sh)
  );
  const dw = Math.round(sw * baseScale);
  const dh = Math.round(sh * baseScale);
  const ox = Math.round((256 - dw) / 2);
  const oy = Math.max(8, Math.min(256 - dh - 8, 228 - dh));

  for (let i = 0; i < total; i++) {
    const cIdx = i % cols;
    const rIdx = Math.floor(i / cols);
    octx.drawImage(rawCanvas, cIdx * sw, rIdx * sh, sw, sh, cIdx * 256 + ox, rIdx * 256 + oy, dw, dh);
  }
  return out.toDataURL('image/png');
}

export async function dataUrlToWebpDataUrl(srcDataUrl: string, quality = 0.95): Promise<string> {
  const img = await loadImage(srcDataUrl);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  return c.toDataURL('image/webp', quality);
}

// ============================================================================
// GitHub Cloud Push (Sheet + assets/cloud_manifest.json)
// ============================================================================
export async function pushSheetAndManifestToCloud(params: {
  repoFull: string;
  branch: string;
  token: string;
  sheetKey: string;
  targetFilePath: string;
  pngOrWebpDataUrl: string;
  cols: number;
  rows: number;
  frameCount: number;
  characters: StudioCharacter[];
  storage: StudioStorageData;
}): Promise<{ pagesUrl: string }> {
  const [owner, repo] = params.repoFull.split('/');
  if (!owner || !repo) throw new Error('GitHub Repo 格式須為 owner/repo');
  if (!params.token.trim()) {
    throw new Error('請先於雲端同步列填入具備 Contents 寫入權限的 GitHub Token (ghp_...)');
  }

  const isWebp = params.targetFilePath.toLowerCase().endsWith('.webp');
  const uploadDataUrl = isWebp
    ? await dataUrlToWebpDataUrl(params.pngOrWebpDataUrl, 0.95)
    : params.pngOrWebpDataUrl;

  const sheetRes = await githubPutFile({
    owner,
    repo,
    branch: params.branch,
    path: params.targetFilePath,
    contentBase64: uploadDataUrl,
    message: `Update ${params.targetFilePath} (${params.cols}x${params.rows}) via SpriteForge Studio`,
    token: params.token.trim(),
  });

  await syncManifestToCloud({
    repoFull: params.repoFull,
    branch: params.branch,
    token: params.token,
    characters: params.characters,
    storage: params.storage,
    updatedSheet: {
      sheetKey: params.sheetKey,
      file: params.targetFilePath,
      cols: params.cols,
      rows: params.rows,
      frameCount: params.frameCount,
    },
  });

  return { pagesUrl: sheetRes.pagesUrl };
}

export async function syncManifestToCloud(params: {
  repoFull: string;
  branch: string;
  token: string;
  characters: StudioCharacter[];
  storage: StudioStorageData;
  updatedSheet?: {
    sheetKey: string;
    file: string;
    cols: number;
    rows: number;
    frameCount: number;
  };
}): Promise<void> {
  const [owner, repo] = params.repoFull.split('/');
  if (!owner || !repo) throw new Error('GitHub Repo 格式須為 owner/repo');
  if (!params.token.trim()) {
    throw new Error('請先填入具備寫入權限的 GitHub Token (ghp_...)');
  }

  const manifestPath = 'assets/cloud_manifest.json';
  let existingSha: string | undefined;
  let existingObj: Record<string, unknown> = {};

  try {
    const cur = await githubGetContents({
      owner,
      repo,
      branch: params.branch,
      path: manifestPath,
      token: params.token.trim(),
    });
    if (cur.kind === 'file') {
      existingSha = cur.file.sha;
      if (cur.file.textContent) {
        existingObj = JSON.parse(cur.file.textContent) as Record<string, unknown>;
      }
    }
  } catch {
    // create fresh if missing
  }

  const now = Date.now();
  const sheets = ((existingObj.sheets as Record<string, unknown>) || {}) as Record<
    string,
    Record<string, unknown>
  >;
  if (params.updatedSheet) {
    sheets[params.updatedSheet.sheetKey] = {
      file: params.updatedSheet.file,
      cols: params.updatedSheet.cols,
      rows: params.updatedSheet.rows,
      frameCount: params.updatedSheet.frameCount,
      anchorX: 128,
      anchorY: 228,
      updatedAt: now,
    };
  }

  const allOverrides: StudioStorageData['allOverrides'] = {};
  for (const ch of params.characters) {
    allOverrides[ch.id] = ch.actions.map((a) => ({
      id: a.id,
      label: a.label,
      fps: a.fps,
      key: a.key ?? null,
      cols: a.cols,
      rows: a.rows,
      frameCount: a.frameCount,
      custom: Boolean(a.custom),
      sheetKey: a.sheetKey,
      loop: a.loop,
      trigger: a.trigger,
      condition: a.condition,
    }));
  }

  const nextManifest = {
    ...existingObj,
    format: 'schoolfight_cloud_manifest_v1',
    updatedAt: now,
    sheets,
    allOverrides,
    combatParams: params.storage.combatParams || {},
  };

  await githubPutFile({
    owner,
    repo,
    branch: params.branch,
    path: manifestPath,
    sha: existingSha,
    textContent: JSON.stringify(nextManifest, null, 2) + '\n',
    message: `Sync cloud_manifest.json via SpriteForge Studio`,
    token: params.token.trim(),
  });
}

// ============================================================================
// One-Click ZIP Export of All Character Animations + Studio Config
// ============================================================================
export async function exportAllGameAssetsZip(
  characters: StudioCharacter[],
  storage: StudioStorageData,
  idbMap: Record<string, CustomSheetRecord>,
  onProgress?: (done: number, total: number, label: string) => void
): Promise<void> {
  const zip = new JSZip();
  const allActions: Array<{ char: StudioCharacter; action: StudioActionItem }> = [];
  for (const ch of characters) {
    for (const act of ch.actions) {
      allActions.push({ char: ch, action: act });
    }
  }

  let done = 0;
  for (const item of allActions) {
    done++;
    onProgress?.(done, allActions.length, `${item.char.name} · ${item.action.label}`);
    const sk = item.action.sheetKey;
    const localRec = idbMap[sk];
    try {
      if (localRec?.dataUrl) {
        const b64 = localRec.dataUrl.split(',')[1];
        if (b64) {
          zip.file(`${item.char.id}/${sk}_sheet.png`, b64, { base64: true });
        }
      } else {
        const res = await fetch(resolveAssetUrl(item.action.file));
        if (res.ok) {
          const blob = await res.blob();
          const ext = item.action.file.split('.').pop() || 'webp';
          zip.file(`${item.char.id}/${sk}_sheet.${ext}`, blob);
        }
      }
    } catch {
      // skip missing asset
    }
  }

  zip.file(
    'studio_config.json',
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        charactersCount: characters.length,
        combatParams: storage.combatParams,
        allOverrides: storage.allOverrides,
        extraChars: storage.extraChars,
      },
      null,
      2
    )
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `SchoolFight_All_Sprites_${new Date().toISOString().slice(0, 10)}.zip`);
}

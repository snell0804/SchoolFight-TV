import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  Gamepad2,
  KeyRound,
  Layers,
  Loader2,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Scissors,
  UploadCloud,
} from 'lucide-react';
import type {
  CloudFileTarget,
  ParticleLayerConfig,
  SheetConfig,
  SliceSettings,
  SpriteFrame,
} from '../types/sprite';
import {
  renderExportSheetCanvas,
  triggerDownload,
} from '../utils/imageProcessing';
import { githubGetContents, githubPutFile } from '../utils/githubClient';

const SCHOOLFIGHT_OWNER = 'snell0804';
const SCHOOLFIGHT_REPO = 'SchoolFight-TV';
const SCHOOLFIGHT_BRANCH = 'main';
const HAS_LOCAL_GAME =
  typeof window !== 'undefined' && Boolean((window as unknown as { GameCatalog?: unknown }).GameCatalog);
const SCHOOLFIGHT_BASE_URL = HAS_LOCAL_GAME ? '.' : 'https://snell0804.github.io/SchoolFight-TV';
const SCHOOLFIGHT_GAME_URL = `${SCHOOLFIGHT_BASE_URL}/index.html`;
const SCHOOLFIGHT_MANIFEST_URL = `${SCHOOLFIGHT_BASE_URL}/assets/cloud_manifest.json`;

interface GameActionSheetItem {
  id: string;
  label: string;
  sheetKey: string;
  file: string;
  cols: number;
  rows: number;
  fps: number;
}

interface GameCharacterGroup {
  id: string;
  name: string;
  category: 'hero' | 'enemy';
  actions: GameActionSheetItem[];
}

const DEFAULT_HERO_ACTIONS = (prefix: string): GameActionSheetItem[] => [
  { id: 'idle', label: '待機 (Idle)', sheetKey: `${prefix}idle`, file: `assets/${prefix}idle_sheet.webp`, cols: 5, rows: 2, fps: 8.5 },
  { id: 'walk', label: '走路 (Walk)', sheetKey: `${prefix}walk`, file: `assets/${prefix}walk_sheet.webp`, cols: 5, rows: 2, fps: 11 },
  { id: 'run', label: '跑步 (Run)', sheetKey: `${prefix}run`, file: `assets/${prefix}run_sheet.webp`, cols: 5, rows: 2, fps: 17 },
  { id: 'dash', label: '衝刺閃身 (Dash)', sheetKey: `${prefix}dash`, file: `assets/${prefix}dash_sheet.webp`, cols: 5, rows: 2, fps: 25 },
  { id: 'lightAttack', label: '輕攻擊 (Light)', sheetKey: `${prefix}lightAttack`, file: `assets/${prefix}lightAttack_sheet.webp`, cols: 5, rows: 2, fps: 18 },
  { id: 'attack', label: '重攻擊 (Heavy)', sheetKey: `${prefix}attack`, file: `assets/${prefix}attack_sheet.webp`, cols: 5, rows: 2, fps: 16 },
  { id: 'dashLightAttack', label: '衝刺輕攻', sheetKey: `${prefix}dashLightAttack`, file: `assets/${prefix}dashLightAttack_sheet.webp`, cols: 5, rows: 2, fps: 18 },
  { id: 'dashAttack', label: '衝刺重攻', sheetKey: `${prefix}dashAttack`, file: `assets/${prefix}dashAttack_sheet.webp`, cols: 5, rows: 2, fps: 16 },
  { id: 'tornadoKick', label: '旋風腳 (Tornado)', sheetKey: `${prefix}tornadoKick`, file: `assets/${prefix}tornadoKick_sheet.webp`, cols: 5, rows: 2, fps: 18 },
  { id: 'special', label: '能量砲必殺 (Special)', sheetKey: `${prefix}special`, file: `assets/${prefix}special_sheet.webp`, cols: 5, rows: 2, fps: 14 },
  { id: 'hurt', label: '受傷 (Hurt)', sheetKey: `${prefix}hurt`, file: `assets/${prefix}hurt_sheet.webp`, cols: 5, rows: 2, fps: 15 },
  { id: 'victory', label: '勝利 (Victory)', sheetKey: `${prefix}victory`, file: `assets/${prefix}victory_sheet.webp`, cols: 5, rows: 2, fps: 10 },
];

const FALLBACK_GROUPS: GameCharacterGroup[] = [
  { id: 'adailing', name: '🎒 阿呆伶（綠運動服）', category: 'hero', actions: DEFAULT_HERO_ACTIONS('ad_') },
  { id: 'kuromi', name: '😈 呆呆伶（主角 1）', category: 'hero', actions: DEFAULT_HERO_ACTIONS('') },
  { id: 'redpanda', name: '🦊 超級帆（主角 2）', category: 'hero', actions: DEFAULT_HERO_ACTIONS('rp_') },
  { id: 'aqiang_boy', name: '📚 班長小強（主角 4）', category: 'hero', actions: DEFAULT_HERO_ACTIONS('boy_') },
];

const CHAR_LABELS: Record<string, string> = {
  adailing: '🎒 阿呆伶（主角 3）',
  kuromi: '😈 呆呆伶（主角 1）',
  redpanda: '🦊 超級帆（主角 2）',
  aqiang_boy: '📚 班長小強（主角 4）',
  enemy_cactus: '🌵 仙人掌怪',
  enemy_capybara: '🦫 水豚怪',
  enemy_fat_tiger: '🐯 胖虎',
  enemy_ghost: '👻 幽靈',
  enemy_wizard_ghost: '🧙 巫師幽靈',
  enemy_donghua_boss: '👹 東華大 Boss',
  enemy_kangaroo: '🦘 袋鼠拳手',
  enemy_zebra: '🦓 斑馬怪',
  enemy_koala: '🐨 無尾熊怪',
  enemy_pengking: '🐧 企鵝王',
  enemy_pengice: '🧊 冰企鵝',
  enemy_rabbit: '🐰 兔子怪',
  enemy_sheep: '🐑 綿羊怪',
  enemy_pig: '🐷 小豬怪',
  enemy_slime: '🟢 史萊姆',
  enemy_slime_mini: '🟢 小史萊姆',
  enemy_mushroom: '🍄 蘑菇怪',
  enemy_puffer: '🐡 河豚怪',
  enemy_star: '⭐ 星星怪',
};

interface SchoolFightGameViewProps {
  frames: SpriteFrame[];
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  githubToken: string;
  onChangeGithubToken: (token: string) => void;
  onImportCloudImageToSheet: (
    dataUrl: string,
    filename: string,
    customSlice?: SliceSettings,
    switchToSheet?: boolean,
    cloudTarget?: CloudFileTarget,
    recommendedFps?: number
  ) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const SchoolFightGameView: React.FC<SchoolFightGameViewProps> = ({
  frames,
  config,
  particleConfig,
  githubToken,
  onChangeGithubToken,
  onImportCloudImageToSheet,
  onNotify,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageWrapperRef = useRef<HTMLDivElement>(null);

  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [showBridge, setShowBridge] = useState<boolean>(true);
  const [groups, setGroups] = useState<GameCharacterGroup[]>(FALLBACK_GROUPS);
  const [selectedCharId, setSelectedCharId] = useState<string>('adailing');
  const [loadingSheetKey, setLoadingSheetKey] = useState<string | null>(null);
  const [pushingSheetKey, setPushingSheetKey] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [assetCacheBust, setAssetCacheBust] = useState<number>(() => Date.now());

  const gameIframeSrc = useMemo(() => {
    return reloadNonce > 0
      ? `${SCHOOLFIGHT_GAME_URL}?refresh=${reloadNonce}`
      : SCHOOLFIGHT_GAME_URL;
  }, [reloadNonce]);

  // Fetch live cloud_manifest.json from SchoolFight-TV GitHub Pages
  useEffect(() => {
    let cancelled = false;
    fetch(`${SCHOOLFIGHT_MANIFEST_URL}?t=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((manifest) => {
        if (cancelled || !manifest || typeof manifest !== 'object') return;
        const sheetsMap = (manifest.sheets ?? {}) as Record<
          string,
          { file?: string; cols?: number; rows?: number }
        >;
        const overrides = (manifest.allOverrides ?? {}) as Record<
          string,
          Array<{
            id?: string;
            label?: string;
            sheetKey?: string;
            cols?: number;
            rows?: number;
            fps?: number;
          }>
        >;

        const parsed: GameCharacterGroup[] = [];
        const heroOrder = ['adailing', 'kuromi', 'redpanda', 'aqiang_boy'];
        const allKeys = [
          ...heroOrder.filter((k) => Boolean(overrides[k])),
          ...Object.keys(overrides).filter((k) => !heroOrder.includes(k)),
        ];

        for (const charId of allKeys) {
          const rawList = overrides[charId];
          if (!Array.isArray(rawList) || rawList.length === 0) continue;
          const isHero = heroOrder.includes(charId);
          const actions: GameActionSheetItem[] = rawList
            .filter((item) => item && item.sheetKey)
            .map((item) => {
              const sk = String(item.sheetKey);
              const meta = sheetsMap[sk];
              return {
                id: String(item.id || sk),
                label: String(item.label || item.id || sk),
                sheetKey: sk,
                file: meta?.file || `assets/${sk}_sheet.webp`,
                cols: Math.max(1, Number(item.cols || meta?.cols || 5)),
                rows: Math.max(1, Number(item.rows || meta?.rows || 2)),
                fps: Math.max(1, Math.round(Number(item.fps || 12))),
              };
            });

          if (actions.length > 0) {
            parsed.push({
              id: charId,
              name: CHAR_LABELS[charId] || charId,
              category: isHero ? 'hero' : 'enemy',
              actions,
            });
          }
        }

        if (parsed.length > 0) {
          setGroups(parsed);
        }
      })
      .catch(() => {
        // Keep FALLBACK_GROUPS silently
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedCharId) ?? groups[0],
    [groups, selectedCharId]
  );

  const handleFocusGame = () => {
    iframeRef.current?.focus();
    try {
      iframeRef.current?.contentWindow?.focus();
    } catch {
      // Cross-origin focus ignored
    }
    onNotify('已聚焦遊戲視窗，可直接以鍵盤或手把遊玩');
  };

  const handleReloadGame = () => {
    setReloadNonce(Date.now());
    setAssetCacheBust(Date.now());
    onNotify('已重新載入校園格鬥 TV 遊戲畫面');
  };

  const handleFullscreen = () => {
    const el = stageWrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  const handleLoadActionToEditor = useCallback(
    async (action: GameActionSheetItem) => {
      setLoadingSheetKey(action.sheetKey);
      setBridgeError(null);
      setBridgeStatus(null);
      try {
        const assetUrl = `${SCHOOLFIGHT_BASE_URL}/${action.file}?t=${Date.now()}`;
        const res = await fetch(assetUrl);
        if (!res.ok) {
          throw new Error(`無法載入遊戲素材 ${action.file}（HTTP ${res.status}）`);
        }
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('素材轉換失敗'));
          reader.readAsDataURL(blob);
        });

        // Best-effort fetch SHA so user can 1-click overwrite back to GitHub later
        let resolvedSha = '';
        try {
          const ghMeta = await githubGetContents({
            owner: SCHOOLFIGHT_OWNER,
            repo: SCHOOLFIGHT_REPO,
            branch: SCHOOLFIGHT_BRANCH,
            path: action.file,
            token: githubToken.trim() || undefined,
          });
          if (ghMeta.kind === 'file') {
            resolvedSha = ghMeta.file.sha;
          }
        } catch {
          // Optional sha fetch; githubPutFile can also resolve sha automatically
        }

        const sliceSpec: SliceSettings = {
          mode: 'grid',
          cols: action.cols,
          rows: action.rows,
          margin: 0,
          spacing: 0,
          bgRemoval: 'none',
          tolerance: 42,
          minBlobSize: 16,
          alignMode: 'none',
        };

        const fileName = action.file.split('/').pop() || `${action.sheetKey}_sheet.webp`;
        await onImportCloudImageToSheet(
          dataUrl,
          fileName,
          sliceSpec,
          true,
          {
            owner: SCHOOLFIGHT_OWNER,
            repo: SCHOOLFIGHT_REPO,
            branch: SCHOOLFIGHT_BRANCH,
            path: action.file,
            sha: resolvedSha,
          },
          action.fps
        );
        onNotify(`已載入「${action.label}」(${action.cols}×${action.rows}) 進入精靈表工坊`);
      } catch (err) {
        setBridgeError(err instanceof Error ? err.message : '載入遊戲素材失敗');
      } finally {
        setLoadingSheetKey(null);
      }
    },
    [githubToken, onImportCloudImageToSheet, onNotify]
  );

  const handlePushCurrentSheetToGame = useCallback(
    async (action: GameActionSheetItem) => {
      if (frames.length === 0) {
        setBridgeError('目前工坊沒有影格可以推送，請先製作或載入 Sprite Sheet。');
        return;
      }
      setPushingSheetKey(action.sheetKey);
      setBridgeError(null);
      setBridgeStatus(null);
      try {
        const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
        const isWebp = action.file.toLowerCase().endsWith('.webp');
        const dataUrl = isWebp
          ? canvas.toDataURL('image/webp', 0.95)
          : canvas.toDataURL('image/png');

        await githubPutFile({
          owner: SCHOOLFIGHT_OWNER,
          repo: SCHOOLFIGHT_REPO,
          branch: SCHOOLFIGHT_BRANCH,
          path: action.file,
          contentBase64: dataUrl,
          message: `Update ${action.file} via SpriteForge Studio`,
          token: githubToken.trim() || undefined,
        });

        setAssetCacheBust(Date.now());
        setBridgeStatus(
          `已推送覆寫 ${action.file}！GitHub Pages 約 30 秒後更新，屆時點擊「重新載入遊戲」即可看到新動畫。`
        );
        onNotify(`已將目前 Sprite Sheet 推送至遊戲：${action.file}`);
      } catch (err) {
        setBridgeError(
          err instanceof Error
            ? err.message
            : '推送失敗，請確認已輸入具備寫入權限的 GitHub Token。'
        );
      } finally {
        setPushingSheetKey(null);
      }
    },
    [frames, config, particleConfig, githubToken, onNotify]
  );

  const handleDownloadAsGameWebp = useCallback(
    async (action: GameActionSheetItem) => {
      if (frames.length === 0) {
        setBridgeError('目前工坊沒有影格可以下載。');
        return;
      }
      try {
        const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('無法產生 WebP 圖片'))),
            'image/webp',
            0.95
          );
        });
        const fileName = action.file.split('/').pop() || `${action.sheetKey}_sheet.webp`;
        triggerDownload(blob, fileName);
        onNotify(`已下載遊戲專用檔名：${fileName}`);
      } catch (err) {
        setBridgeError(err instanceof Error ? err.message : '下載 WebP 失敗');
      }
    },
    [frames, config, particleConfig, onNotify]
  );

  return (
    <div className="h-full w-full flex flex-col bg-[#0B0D11] overflow-hidden">
      {/* Compact Arcade Toolbar */}
      <div className="h-11 px-4 border-b border-[#242935] bg-[#12151C] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Gamepad2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-[#E8ECF2] whitespace-nowrap">
            SchoolFight-TV · 校園格鬥 TV
          </span>
          <span className="hidden md:inline text-[11px] font-mono-num text-[#7D8798] truncate">
            snell0804.github.io/SchoolFight-TV/index.html
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleFocusGame}
            className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#D2D8E2] hover:text-white transition-colors whitespace-nowrap"
          >
            聚焦鍵盤控制
          </button>
          <button
            type="button"
            onClick={handleReloadGame}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#D2D8E2] hover:text-white transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" />
            重新載入
          </button>
          <button
            type="button"
            onClick={handleFullscreen}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#D2D8E2] hover:text-white transition-colors whitespace-nowrap"
            title="全螢幕遊玩"
          >
            <Maximize2 className="w-3 h-3" />
            全螢幕
          </button>
          <a
            href={SCHOOLFIGHT_GAME_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#2C3444] text-[#D2D8E2] hover:text-white transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3 h-3" />
            獨立視窗
          </a>
          <button
            type="button"
            onClick={() => setShowBridge((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              showBridge
                ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                : 'bg-[#1B202A] border-[#2C3444] text-[#D2D8E2] hover:text-white'
            }`}
          >
            {showBridge ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
            角色素材橋接
          </button>
        </div>
      </div>

      {/* Main Split: Live Embedded Game + Optional Right Asset Bridge Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Live Playable Game Iframe */}
        <div
          ref={stageWrapperRef}
          className="flex-1 min-w-0 h-full bg-[#07080B] relative"
        >
          <iframe
            ref={iframeRef}
            title="SchoolFight-TV 校園格鬥 TV"
            src={gameIframeSrc}
            allow="gamepad; fullscreen; autoplay; clipboard-read; clipboard-write"
            allowFullScreen
            className="w-full h-full border-0 block bg-[#07080B]"
          />
        </div>

        {/* Right Bridge Panel: Pull Game Sprites to Editor / Push Edited Sheet Back to Game */}
        {showBridge && (
          <aside className="w-[330px] shrink-0 border-l border-[#242935] bg-[#14171D] flex flex-col min-h-0">
            <div className="p-3.5 border-b border-[#222731] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#E8ECF2] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-blue-400" />
                  遊戲角色素材雙向橋接
                </h3>
                <span className="text-[10px] font-mono-num text-[#8D96A5]">
                  工坊 {frames.length} 幀
                </span>
              </div>

              <p className="text-[11px] text-[#8D96A5] leading-relaxed">
                可直接將《校園格鬥 TV》的任一角色動作表載入工坊微調，或把目前工坊的 Sprite Sheet 覆寫回遊戲。
              </p>

              {/* Character Picker */}
              <div className="space-y-1">
                <label className="text-[11px] text-[#8D96A5]">選擇遊戲角色／怪物</label>
                <select
                  value={activeGroup?.id || 'adailing'}
                  onChange={(e) => setSelectedCharId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded text-[#E8ECF2] focus:outline-none focus:border-blue-500"
                >
                  <optgroup label="可操控主角">
                    {groups
                      .filter((g) => g.category === 'hero')
                      .map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                  </optgroup>
                  {groups.some((g) => g.category === 'enemy') && (
                    <optgroup label="關卡怪物與 Boss">
                      {groups
                        .filter((g) => g.category === 'enemy')
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>

              {/* Optional GitHub Token for Direct Overwrite */}
              <div className="space-y-1">
                <label className="text-[11px] text-[#8D96A5] flex items-center gap-1">
                  <KeyRound className="w-3 h-3 text-amber-400" />
                  GitHub Token（直接推送覆寫遊戲用）
                </label>
                <input
                  type="password"
                  value={githubToken}
                  onChange={(e) => onChangeGithubToken(e.target.value)}
                  placeholder="ghp_...（僅下載 .webp 或載入編輯免填）"
                  className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded text-white placeholder:text-[#5B6475] focus:outline-none focus:border-blue-500"
                />
              </div>

              {bridgeStatus && (
                <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/35 text-[11px] text-emerald-200 flex items-start gap-1.5 leading-relaxed">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{bridgeStatus}</span>
                </div>
              )}

              {bridgeError && (
                <div className="p-2 rounded bg-red-500/10 border border-red-500/35 text-[11px] text-red-200 leading-relaxed">
                  {bridgeError}
                </div>
              )}
            </div>

            {/* Action Sprite Sheets List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {(activeGroup?.actions ?? []).map((action) => {
                const isLoading = loadingSheetKey === action.sheetKey;
                const isPushing = pushingSheetKey === action.sheetKey;
                const thumbUrl = `${SCHOOLFIGHT_BASE_URL}/${action.file}?t=${assetCacheBust}`;
                return (
                  <div
                    key={action.sheetKey}
                    className="p-2.5 rounded-md bg-[#0F1115] border border-[#252B37] hover:border-[#343E52] transition-colors space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#E8ECF2] truncate">
                        {action.label}
                      </span>
                      <span className="text-[10px] font-mono-num text-[#8D96A5] shrink-0">
                        {action.cols}×{action.rows} · {action.fps} FPS
                      </span>
                    </div>

                    <div className="h-16 rounded border border-[#232936] bg-checkerboard-sm flex items-center justify-center p-1 overflow-hidden">
                      <img
                        src={thumbUrl}
                        alt={action.label}
                        loading="lazy"
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>

                    <div className="text-[10px] font-mono-num text-[#737D8F] truncate">
                      {action.file}
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={Boolean(loadingSheetKey || pushingSheetKey)}
                        onClick={() => handleLoadActionToEditor(action)}
                        className="py-1 px-1.5 text-[11px] font-medium rounded bg-[#1B2230] hover:bg-[#252F42] disabled:opacity-50 border border-[#2E384D] text-[#D9E1EE] flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
                        title="將此動作表載入 SpriteForge Studio 編輯"
                      >
                        {isLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Scissors className="w-3 h-3 text-blue-400" />
                        )}
                        載入編輯
                      </button>

                      <button
                        type="button"
                        disabled={frames.length === 0 || Boolean(loadingSheetKey || pushingSheetKey)}
                        onClick={() => handlePushCurrentSheetToGame(action)}
                        className="py-1 px-1.5 text-[11px] font-medium rounded bg-emerald-600/20 hover:bg-emerald-600/35 disabled:opacity-45 border border-emerald-500/45 text-emerald-200 flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
                        title="用目前工坊編輯中的 Sprite Sheet 推送覆寫此遊戲檔案"
                      >
                        {isPushing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <UploadCloud className="w-3 h-3" />
                        )}
                        覆寫遊戲
                      </button>

                      <button
                        type="button"
                        disabled={frames.length === 0}
                        onClick={() => handleDownloadAsGameWebp(action)}
                        className="py-1 px-1.5 text-[11px] font-medium rounded bg-[#1A1E28] hover:bg-[#242A38] disabled:opacity-45 border border-[#2C3444] text-[#B8C2D4] hover:text-white flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
                        title={`下載目前工坊作品為 ${action.file.split('/').pop()}`}
                      >
                        <Download className="w-3 h-3" />
                        下載表
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

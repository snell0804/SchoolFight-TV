import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudUpload,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FilePlus2,
  FileText,
  Folder,
  Gamepad2,
  KeyRound,
  Loader2,
  RefreshCw,
  Rocket,
  Save,
  Scissors,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CloudFileTarget,
  DetectedSliceBox,
  ExportFormat,
  ParticleLayerConfig,
  SheetConfig,
  SliceSettings,
  SpriteFrame,
} from '../types/sprite';
import { buildExportJson, renderExportSheetCanvas } from '../utils/imageProcessing';
import {
  deployStudioToSchoolFightGame,
  githubDeleteFile,
  githubFetchRawBlob,
  githubFetchStatus,
  githubGetContents,
  githubPutFile,
  githubVerify,
  type GhDeployStudioResult,
} from '../utils/githubClient';

interface RepoItem {
  name: string;
  path: string;
  type: string;
  size: number;
  sha: string;
  htmlUrl: string;
  rawUrl: string;
  pagesUrl: string;
}

interface LoadedFile {
  name: string;
  path: string;
  size: number;
  sha: string;
  htmlUrl: string;
  rawUrl: string;
  pagesUrl: string;
  isImage: boolean;
  isText: boolean;
  textContent: string | null;
}

interface VerifyInfo {
  authenticated: boolean;
  login: string | null;
  canPush: boolean;
  isPrivate: boolean;
  htmlUrl: string;
}

interface CloudRepoViewProps {
  frames: SpriteFrame[];
  config: SheetConfig;
  particleConfig: ParticleLayerConfig;
  detectedSliceOverlay: { width: number; height: number; boxes: DetectedSliceBox[] } | null;
  fps: number;
  githubToken: string;
  onChangeGithubToken: (token: string) => void;
  onImportCloudImageToSheet: (
    dataUrl: string,
    filename: string,
    customSlice?: SliceSettings,
    switchToSheet?: boolean,
    cloudTarget?: CloudFileTarget
  ) => Promise<void>;
  onSwitchToSheet: () => void;
  onNotify: (msg: string) => void;
}

type QuickSlicePresetId = 'auto' | '5x2' | '5x4' | '4x2' | '4x3' | '4x4' | 'custom';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildQuickSliceSettings(
  preset: QuickSlicePresetId,
  customCols: number,
  customRows: number,
  targetFrameCount = 0
): SliceSettings {
  const base: SliceSettings = {
    mode: preset === 'auto' ? 'auto' : 'grid',
    cols: customCols,
    rows: customRows,
    margin: 0,
    spacing: 0,
    bgRemoval: 'auto',
    tolerance: 42,
    minBlobSize: 16,
    alignMode: 'foot-anchor',
    mergeRatio: 0.24,
    splitTouching: true,
    targetFrameCount: preset === 'auto' ? targetFrameCount : 0,
  };
  if (preset === '5x2') return { ...base, mode: 'grid', cols: 5, rows: 2 };
  if (preset === '5x4') return { ...base, mode: 'grid', cols: 5, rows: 4 };
  if (preset === '4x2') return { ...base, mode: 'grid', cols: 4, rows: 2 };
  if (preset === '4x3') return { ...base, mode: 'grid', cols: 4, rows: 3 };
  if (preset === '4x4') return { ...base, mode: 'grid', cols: 4, rows: 4 };
  return base;
}

export const CloudRepoView: React.FC<CloudRepoViewProps> = ({
  frames,
  config,
  particleConfig,
  detectedSliceOverlay,
  fps,
  githubToken,
  onChangeGithubToken,
  onImportCloudImageToSheet,
  onSwitchToSheet,
  onNotify,
}) => {
  const [owner, setOwner] = useState('snell0804');
  const [repo, setRepo] = useState('SchoolFight-TV');
  const [branch, setBranch] = useState('main');

  const [tokenInput, setTokenInput] = useState(githubToken);
  const [showToken, setShowToken] = useState(false);
  const [hasServerToken, setHasServerToken] = useState(false);
  const [verifyInfo, setVerifyInfo] = useState<VerifyInfo | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [showConnPanel, setShowConnPanel] = useState(true);

  const [currentDir, setCurrentDir] = useState('');
  const [items, setItems] = useState<RepoItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoadingDir, setIsLoadingDir] = useState(false);

  const [selectedFile, setSelectedFile] = useState<LoadedFile | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isImportingImage, setIsImportingImage] = useState(false);
  const [editorText, setEditorText] = useState('');
  const [commitMsg, setCommitMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Authenticated object URL for image preview & canvas import
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [quickSlicePreset, setQuickSlicePreset] = useState<QuickSlicePresetId>('auto');
  const [customCols, setCustomCols] = useState(5);
  const [customRows, setCustomRows] = useState(2);
  const [autoTargetCount, setAutoTargetCount] = useState<number>(0);

  // New File creation state
  const [showNewFileForm, setShowNewFileForm] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('{\n  \n}\n');

  // Publish Sprite Sheet & Game Integration state
  const [rightTab, setRightTab] = useState<'editor' | 'publish' | 'integrate'>('editor');
  const [publishFolder, setPublishFolder] = useState('assets');
  const [publishBaseName, setPublishBaseName] = useState(config.projectName || 'spritesheet');
  const [publishImageExt, setPublishImageExt] = useState<'png' | 'webp'>('webp');
  const [publishFormat, setPublishFormat] = useState<ExportFormat>('phaser3');
  const [publishCommitMsg, setPublishCommitMsg] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [lastPublished, setLastPublished] = useState<{
    imgRawUrl: string;
    imgPagesUrl: string;
    jsonRawUrl: string;
    jsonPagesUrl: string;
  } | null>(null);

  // SchoolFight-TV Game Integration state
  const [toolFilePath, setToolFilePath] = useState('spriteforge.html');
  const [injectIntoIndex, setInjectIntoIndex] = useState(true);
  const [isDeployingStudio, setIsDeployingStudio] = useState(false);
  const [lastDeployedStudio, setLastDeployedStudio] = useState<GhDeployStudioResult | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setPublishBaseName(config.projectName || 'spritesheet');
  }, [config.projectName]);

  const resolveToken = useCallback(
    (overrideToken?: string) => (overrideToken !== undefined ? overrideToken : githubToken).trim(),
    [githubToken]
  );

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const fetchDirectory = useCallback(
    async (dirPath: string, overrideToken?: string) => {
      setIsLoadingDir(true);
      setErrorMsg(null);
      try {
        const data = await githubGetContents({
          owner,
          repo,
          branch,
          path: dirPath,
          token: resolveToken(overrideToken),
        });
        if (data.kind === 'dir') {
          setCurrentDir(data.path || '');
          setItems(data.items || []);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '無法讀取雲端目錄');
      } finally {
        setIsLoadingDir(false);
      }
    },
    [owner, repo, branch, resolveToken]
  );

  const verifyConnection = useCallback(
    async (overrideToken?: string, collapseOnSuccess = false) => {
      setIsVerifying(true);
      setErrorMsg(null);
      try {
        const data = await githubVerify({
          owner,
          repo,
          branch,
          token: resolveToken(overrideToken),
        });
        setVerifyInfo(data);
        if (collapseOnSuccess && data.authenticated) {
          setShowConnPanel(false);
        }
        await fetchDirectory(currentDir, overrideToken);
      } catch (err) {
        setVerifyInfo(null);
        setErrorMsg(err instanceof Error ? err.message : '無法連線至 GitHub 儲存庫');
      } finally {
        setIsVerifying(false);
      }
    },
    [owner, repo, branch, currentDir, resolveToken, fetchDirectory]
  );

  // Initial status & directory load on mount
  useEffect(() => {
    let active = true;
    githubFetchStatus()
      .then((d) => {
        if (active && d?.hasServerToken) setHasServerToken(true);
      })
      .catch(() => {});

    verifyConnection();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Revoke object URL on unmount or change
  useEffect(() => {
    return () => {
      if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const handleConnectToken = async () => {
    const trimmed = tokenInput.trim();
    onChangeGithubToken(trimmed);
    await verifyConnection(trimmed, true);
    if (trimmed) {
      onNotify('已套用 GitHub API Key（僅暫存於目前記憶體）');
    }
  };

  const handleClearToken = async () => {
    setTokenInput('');
    onChangeGithubToken('');
    await verifyConnection('', false);
    onNotify('已清除本次連線之 GitHub API Key');
  };

  const loadIntoTimeline = useCallback(
    async (
      dataUrl: string,
      filename: string,
      preset: QuickSlicePresetId,
      cols: number,
      rows: number,
      switchToSheet: boolean,
      cloudTarget?: CloudFileTarget,
      targetFrameCount = 0
    ) => {
      setIsImportingImage(true);
      try {
        const settings = buildQuickSliceSettings(preset, cols, rows, targetFrameCount);
        await onImportCloudImageToSheet(dataUrl, filename, settings, switchToSheet, cloudTarget);
      } finally {
        setIsImportingImage(false);
      }
    },
    [onImportCloudImageToSheet]
  );

  const handleOpenItem = async (item: RepoItem, openDirectlyInSheet = false) => {
    if (item.type === 'dir') {
      setSelectedFile(null);
      setPublishFolder(item.path);
      await fetchDirectory(item.path);
      return;
    }

    setRightTab('editor');
    setIsLoadingFile(true);
    setErrorMsg(null);
    setConfirmDelete(false);
    setImagePreviewUrl(null);
    setImageDataUrl(null);

    try {
      const data = await githubGetContents({
        owner,
        repo,
        branch,
        path: item.path,
        token: resolveToken(),
      });

      if (data.kind === 'file' && data.file) {
        const f: LoadedFile = data.file;
        setSelectedFile(f);
        setEditorText(f.textContent ?? '');
        setCommitMsg(`Update ${f.path}`);

        if (f.isImage) {
          // Collapse connection bar so preview & controls have full room
          if (verifyInfo?.authenticated) setShowConnPanel(false);

          const blob = await githubFetchRawBlob({
            owner,
            repo,
            branch,
            path: item.path,
            token: resolveToken(),
          });
          const objUrl = URL.createObjectURL(blob);
          setImagePreviewUrl(objUrl);

          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error('圖片解碼失敗'));
            reader.readAsDataURL(blob);
          });
          setImageDataUrl(dataUrl);

          // Automatically slice & load into the bottom Timeline + Live Preview right away!
          await loadIntoTimeline(
            dataUrl,
            f.name,
            quickSlicePreset,
            customCols,
            customRows,
            openDirectlyInSheet,
            { owner, repo, branch, path: f.path, sha: f.sha },
            autoTargetCount
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '讀取檔案失敗');
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleChangeQuickSlice = async (
    nextPreset: QuickSlicePresetId,
    nextCols = customCols,
    nextRows = customRows,
    nextTargetCount = autoTargetCount
  ) => {
    setQuickSlicePreset(nextPreset);
    setCustomCols(nextCols);
    setCustomRows(nextRows);
    setAutoTargetCount(nextTargetCount);
    if (selectedFile?.isImage && imageDataUrl) {
      await loadIntoTimeline(
        imageDataUrl,
        selectedFile.name,
        nextPreset,
        nextCols,
        nextRows,
        false,
        { owner, repo, branch, path: selectedFile.path, sha: selectedFile.sha },
        nextTargetCount
      );
    }
  };

  const handleSaveTextFile = async () => {
    if (!selectedFile) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const data = await githubPutFile({
        owner,
        repo,
        branch,
        path: selectedFile.path,
        sha: selectedFile.sha,
        textContent: editorText,
        message: commitMsg.trim() || `Update ${selectedFile.path} via SpriteForge Studio`,
        token: resolveToken(),
      });

      setSelectedFile((prev) =>
        prev ? { ...prev, sha: data.sha || prev.sha, textContent: editorText } : null
      );
      onNotify(`已成功推送修改至 ${selectedFile.path}`);
      await fetchDirectory(currentDir);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '推送失敗');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateNewFile = async () => {
    const cleanName = newFileName.trim().replace(/^\/+/, '');
    if (!cleanName) {
      setErrorMsg('請輸入新檔案名稱（例如 data/character.json）');
      return;
    }
    const targetPath = currentDir ? `${currentDir}/${cleanName}` : cleanName;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      await githubPutFile({
        owner,
        repo,
        branch,
        path: targetPath,
        textContent: newFileContent,
        message: `Create ${targetPath} via SpriteForge Studio`,
        token: resolveToken(),
      });

      setShowNewFileForm(false);
      setNewFileName('');
      onNotify(`已在雲端建立 ${targetPath}`);
      await fetchDirectory(currentDir);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '建立檔案失敗');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSelectedFile = async () => {
    if (!selectedFile) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      await githubDeleteFile({
        owner,
        repo,
        branch,
        path: selectedFile.path,
        sha: selectedFile.sha,
        message: `Delete ${selectedFile.path} via SpriteForge Studio`,
        token: resolveToken(),
      });

      onNotify(`已刪除雲端檔案 ${selectedFile.path}`);
      setSelectedFile(null);
      setConfirmDelete(false);
      await fetchDirectory(currentDir);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '刪除失敗');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOverwriteCloudImage = async () => {
    if (!selectedFile || frames.length === 0) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
      const isWebp = selectedFile.path.toLowerCase().endsWith('.webp');
      const dataUrl = isWebp
        ? canvas.toDataURL('image/webp', 0.95)
        : canvas.toDataURL('image/png');

      const data = await githubPutFile({
        owner,
        repo,
        branch,
        path: selectedFile.path,
        sha: selectedFile.sha,
        contentBase64: dataUrl,
        message: `Update sprite sheet ${selectedFile.path} via SpriteForge Studio`,
        token: resolveToken(),
      });

      setSelectedFile((prev) => (prev ? { ...prev, sha: data.sha || prev.sha } : null));
      setImageDataUrl(dataUrl);
      setImagePreviewUrl(dataUrl);
      onNotify(`已將最新 Sprite Sheet 覆蓋寫入 ${selectedFile.path}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '覆蓋更新失敗');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublishSpriteSheetBundle = async () => {
    if (frames.length === 0) {
      setErrorMsg('目前工作區沒有影格可供發布。');
      return;
    }
    const cleanFolder = publishFolder.trim().replace(/^\/+|\/+$/g, '');
    const cleanBase = (publishBaseName.trim() || 'spritesheet')
      .replace(/\s+/g, '_')
      .replace(/\.(png|webp|json)$/i, '');
    const imgPath = cleanFolder
      ? `${cleanFolder}/${cleanBase}.${publishImageExt}`
      : `${cleanBase}.${publishImageExt}`;
    const jsonPath = cleanFolder ? `${cleanFolder}/${cleanBase}.json` : `${cleanBase}.json`;

    setIsPublishing(true);
    setErrorMsg(null);
    setLastPublished(null);

    try {
      const { canvas } = await renderExportSheetCanvas(frames, config, particleConfig);
      const imgDataUrl =
        publishImageExt === 'webp'
          ? canvas.toDataURL('image/webp', 0.95)
          : canvas.toDataURL('image/png');
      const jsonString = buildExportJson(
        frames,
        { ...config, projectName: cleanBase },
        publishFormat,
        fps
      );

      const baseMsg =
        publishCommitMsg.trim() || `Publish sprite sheet ${cleanBase} via SpriteForge Studio`;

      // 1. Upload Image
      const imgData = await githubPutFile({
        owner,
        repo,
        branch,
        path: imgPath,
        contentBase64: imgDataUrl,
        message: `${baseMsg} (${publishImageExt.toUpperCase()})`,
        token: resolveToken(),
      });

      // 2. Upload JSON
      const jsonData = await githubPutFile({
        owner,
        repo,
        branch,
        path: jsonPath,
        textContent: jsonString,
        message: `${baseMsg} (JSON)`,
        token: resolveToken(),
      });

      setLastPublished({
        imgRawUrl: imgData.rawUrl,
        imgPagesUrl: imgData.pagesUrl,
        jsonRawUrl: jsonData.rawUrl,
        jsonPagesUrl: jsonData.pagesUrl,
      });
      onNotify(`已成功發布 ${imgPath} 與 ${jsonPath} 至 GitHub`);
      await fetchDirectory(currentDir);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '發布失敗');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDeployStudioToGame = async () => {
    setIsDeployingStudio(true);
    setErrorMsg(null);
    setLastDeployedStudio(null);
    try {
      const cleanPath = toolFilePath.trim().replace(/^\/+|\/+$/g, '') || 'spriteforge.html';
      const result = await deployStudioToSchoolFightGame({
        owner,
        repo,
        branch,
        toolFilePath: cleanPath,
        injectIntoIndex,
        token: resolveToken(),
      });
      setLastDeployedStudio(result);
      onNotify(
        result.indexUpdated
          ? `已整合 ${result.toolPath} 並於遊戲工具列加入「✂️ 精靈表工坊」按鈕！`
          : `已成功上傳 ${result.toolPath} 至 ${owner}/${repo}！`
      );
      await fetchDirectory(currentDir);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '整合部署至遊戲失敗');
    } finally {
      setIsDeployingStudio(false);
    }
  };

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(editorText);
      setEditorText(JSON.stringify(parsed, null, 2));
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(`JSON 格式語法錯誤：${err instanceof Error ? err.message : ''}`);
    }
  };

  const breadcrumbs = currentDir ? currentDir.split('/').filter(Boolean) : [];
  const filteredItems = items.filter((item) =>
    item.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const safeOwner = encodeURIComponent(owner.trim() || 'snell0804');
  const safeRepo = encodeURIComponent(repo.trim() || 'SchoolFight-TV');
  const safeBranch = encodeURIComponent(branch.trim() || 'main');
  const restRootUrl = `https://api.github.com/repos/${safeOwner}/${safeRepo}/contents/`;
  const rawPrefixUrl = `https://raw.githubusercontent.com/${safeOwner}/${safeRepo}/${safeBranch}/`;
  const pagesPrefixUrl = `https://${safeOwner}.github.io/${safeRepo}/`;
  const webRepoUrl = `https://github.com/${safeOwner}/${safeRepo}`;

  const isDirty = selectedFile?.isText && editorText !== (selectedFile.textContent ?? '');
  const canWrite = Boolean(verifyInfo?.canPush || githubToken.trim() || hasServerToken);

  const activeGridOverlay =
    quickSlicePreset !== 'auto'
      ? buildQuickSliceSettings(quickSlicePreset, customCols, customRows)
      : null;

  return (
    <div className="h-full overflow-y-auto bg-[#0C0E12] p-4">
      <div className="max-w-6xl mx-auto space-y-3.5">
        {/* Top Connection & GitHub API Key Bar (Collapsible once connected) */}
        <div className="bg-[#14171D] border border-[#252A35] rounded-lg px-4 py-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <h2 className="text-sm font-semibold text-[#E8ECF2] whitespace-nowrap">
                雲端主資料庫
              </h2>
              <span className="font-mono-num text-xs text-[#94A0B4] truncate">
                {owner}/{repo} ({branch})
              </span>
              {verifyInfo ? (
                <span className="flex items-center gap-1 text-xs text-emerald-400 font-medium whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {verifyInfo.authenticated
                    ? `已驗證${verifyInfo.login ? ` @${verifyInfo.login}` : ''} · ${
                        verifyInfo.canPush ? '可讀寫' : '唯讀'
                      }`
                    : '公開唯讀'}
                </span>
              ) : (
                <span className="text-xs text-[#8D96A5]">未連線</span>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs shrink-0">
              <a
                href={webRepoUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-blue-400 hover:text-blue-300 transition-colors"
              >
                網頁檢視
                <ExternalLink className="w-3 h-3" />
              </a>
              <button
                type="button"
                onClick={() => setShowConnPanel((v) => !v)}
                className="flex items-center gap-1 px-2.5 py-1 text-xs text-[#C6CDD9] hover:text-white bg-[#1B202A] border border-[#2A3140] rounded transition-colors"
              >
                <KeyRound className="w-3 h-3 text-blue-400" />
                {showConnPanel ? '收合連線設定' : 'API Key / 連線設定'}
                {showConnPanel ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {showConnPanel && (
            <div className="space-y-3 pt-2 border-t border-[#222731]">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
                <label className="lg:col-span-2 space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">擁有者 (Owner)</span>
                  <input
                    type="text"
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="lg:col-span-3 space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">儲存庫 (Repository)</span>
                  <input
                    type="text"
                    value={repo}
                    onChange={(e) => setRepo(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="lg:col-span-1 space-y-1">
                  <span className="text-[11px] text-[#8D96A5]">分支</span>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                  />
                </label>

                <div className="lg:col-span-4 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8D96A5] flex items-center gap-1">
                      <KeyRound className="w-3 h-3 text-blue-400" />
                      GitHub API Key (Personal Access Token)
                    </span>
                    {hasServerToken && !tokenInput && (
                      <span className="text-emerald-400">已偵測伺服器金鑰</span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleConnectToken();
                      }}
                      placeholder="ghp_... 或 github_pat_...（修改寫入時必填）"
                      autoComplete="off"
                      className="w-full pl-2.5 pr-8 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white placeholder-[#5B6476] focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7D8798] hover:text-white"
                      title={showToken ? '隱藏金鑰' : '顯示金鑰'}
                    >
                      {showToken ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isVerifying}
                    onClick={handleConnectToken}
                    className="flex-1 py-1.5 px-3 text-xs font-medium bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white rounded-md transition-colors whitespace-nowrap flex items-center justify-center gap-1.5"
                  >
                    {isVerifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    驗證連線
                  </button>
                  {githubToken && (
                    <button
                      type="button"
                      onClick={handleClearToken}
                      className="py-1.5 px-2.5 text-xs text-[#94A0B4] hover:text-red-300 bg-[#1B202A] border border-[#2B3342] rounded-md transition-colors whitespace-nowrap"
                    >
                      清除
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-[#8D96A5]">
                <div className="flex items-center gap-1.5">
                  <span>REST API：</span>
                  <code className="font-mono-num text-[#B8C2D4]">{restRootUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText('rest', restRootUrl)}
                    className="text-[#7D8798] hover:text-white"
                  >
                    {copiedKey === 'rest' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <span>Raw：</span>
                  <code className="font-mono-num text-[#B8C2D4]">{rawPrefixUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText('raw', rawPrefixUrl)}
                    className="text-[#7D8798] hover:text-white"
                  >
                    {copiedKey === 'raw' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <span>Pages：</span>
                  <code className="font-mono-num text-[#B8C2D4]">{pagesPrefixUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText('pages', pagesPrefixUrl)}
                    className="text-[#7D8798] hover:text-white"
                  >
                    {copiedKey === 'pages' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-md bg-red-500/10 border border-red-500/35 text-xs text-red-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{errorMsg}</span>
          </div>
        )}

        {/* Main Split: File Explorer (Left) + File Editor / Publish Sheet (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Cloud File Explorer */}
          <div className="lg:col-span-5 bg-[#14171D] border border-[#252A35] rounded-lg flex flex-col overflow-hidden">
            <div className="p-3 border-b border-[#222731] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-xs overflow-x-auto min-w-0">
                  <button
                    type="button"
                    onClick={() => fetchDirectory('')}
                    className="text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap shrink-0"
                  >
                    {repo}
                  </button>
                  {breadcrumbs.map((crumb, idx) => {
                    const targetPath = breadcrumbs.slice(0, idx + 1).join('/');
                    return (
                      <React.Fragment key={targetPath}>
                        <ChevronRight className="w-3 h-3 text-[#667085] shrink-0" />
                        <button
                          type="button"
                          onClick={() => fetchDirectory(targetPath)}
                          className="text-[#C6CDD9] hover:text-white truncate max-w-[110px]"
                        >
                          {crumb}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowNewFileForm((v) => !v)}
                    className="p-1.5 text-[#94A0B4] hover:text-white bg-[#1B202A] border border-[#2A3140] rounded transition-colors"
                    title="在此目錄新增檔案"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => fetchDirectory(currentDir)}
                    className="p-1.5 text-[#94A0B4] hover:text-white bg-[#1B202A] border border-[#2A3140] rounded transition-colors"
                    title="重新整理目錄"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDir ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6F798C] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="篩選檔案（點選圖檔會自動切割並載入下方影格列）"
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#282F3D] rounded-md text-[#E8ECF2] placeholder-[#5F697B] focus:outline-none focus:border-blue-500"
                />
              </div>

              {showNewFileForm && (
                <div className="p-3 rounded-md bg-[#0F1115] border border-blue-500/35 space-y-2">
                  <div className="text-xs font-medium text-[#E8ECF2]">
                    新增雲端檔案（位於 /{currentDir || '根目錄'}）
                  </div>
                  <input
                    type="text"
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    placeholder="檔名，例如 characters.json"
                    className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#141820] border border-[#2C3444] rounded text-white focus:outline-none focus:border-blue-500"
                  />
                  <textarea
                    rows={3}
                    value={newFileContent}
                    onChange={(e) => setNewFileContent(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#141820] border border-[#2C3444] rounded text-[#D2D8E2] focus:outline-none focus:border-blue-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewFileForm(false)}
                      className="px-2.5 py-1 text-xs text-[#94A0B4] hover:text-white"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleCreateNewFile}
                      className="px-3 py-1 text-xs font-medium bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded"
                    >
                      建立並 Commit
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="max-h-[440px] overflow-y-auto divide-y divide-[#1D222C]">
              {currentDir && (
                <button
                  type="button"
                  onClick={() => {
                    const parent = breadcrumbs.slice(0, -1).join('/');
                    fetchDirectory(parent);
                  }}
                  className="w-full px-3.5 py-2 text-xs text-[#94A0B4] hover:bg-[#1A1F29] flex items-center gap-2.5 text-left transition-colors"
                >
                  <Folder className="w-4 h-4 text-[#6E7A90]" />
                  <span>..（返回上一層）</span>
                </button>
              )}

              {isLoadingDir ? (
                <div className="p-8 text-center text-xs text-[#8D96A5] flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                  正在讀取雲端目錄...
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#7D8798]">此目錄無符合的檔案</div>
              ) : (
                filteredItems.map((item) => {
                  const isActive = selectedFile?.path === item.path;
                  const ext = item.name.split('.').pop()?.toLowerCase() || '';
                  const isImg = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
                  const isJson = ext === 'json';

                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => handleOpenItem(item, false)}
                      onDoubleClick={() => isImg && handleOpenItem(item, true)}
                      className={`w-full px-3.5 py-2 text-xs flex items-center justify-between gap-2 text-left transition-colors ${
                        isActive
                          ? 'bg-blue-600/20 text-white'
                          : 'text-[#D2D8E2] hover:bg-[#1A1F29]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {item.type === 'dir' ? (
                          <Folder className="w-4 h-4 text-blue-400 shrink-0" />
                        ) : isImg ? (
                          <FileImage className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : isJson ? (
                          <FileCode2 className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 text-[#8D96A5] shrink-0" />
                        )}
                        <span className="truncate font-mono-num">{item.name}</span>
                      </div>
                      <span className="text-[11px] font-mono-num text-[#6F798C] shrink-0">
                        {item.type === 'dir' ? '目錄' : formatBytes(item.size)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Live File Editor & Sprite Sheet Cloud Publisher */}
          <div className="lg:col-span-7 bg-[#14171D] border border-[#252A35] rounded-lg flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#222731] flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 bg-[#0F1115] border border-[#252A35] rounded-md p-0.5">
                <button
                  type="button"
                  onClick={() => setRightTab('editor')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    rightTab === 'editor'
                      ? 'bg-[#252B37] text-white'
                      : 'text-[#8D96A5] hover:text-white'
                  }`}
                >
                  檢視與修改雲端檔案
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('publish')}
                  className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    rightTab === 'publish'
                      ? 'bg-[#252B37] text-white'
                      : 'text-[#8D96A5] hover:text-white'
                  }`}
                >
                  <CloudUpload className="w-3.5 h-3.5 text-blue-400" />
                  發布 Sprite Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('integrate')}
                  className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    rightTab === 'integrate'
                      ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-500/40'
                      : 'text-emerald-400/90 hover:text-emerald-300'
                  }`}
                >
                  <Gamepad2 className="w-3.5 h-3.5" />
                  整合進遊戲
                </button>
              </div>

              {selectedFile && rightTab === 'editor' && (
                <span className="font-mono-num text-[11px] text-[#8D96A5] truncate">
                  {selectedFile.path}
                </span>
              )}
            </div>

            {rightTab === 'editor' && (
              <div className="p-4 space-y-3.5">
                {isLoadingFile ? (
                  <div className="py-16 text-center text-xs text-[#8D96A5] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                    正在從 GitHub 讀取並切割檔案...
                  </div>
                ) : !selectedFile ? (
                  <div className="py-14 text-center space-y-2 max-w-sm mx-auto">
                    <p className="text-sm font-medium text-[#D2D8E2]">請從左側點選任一檔案</p>
                    <p className="text-xs text-[#7D8798] leading-relaxed">
                      點選 Sprite Sheet 圖檔將自動切割並載入下方影格序列與右側動畫預覽；點選 JSON／設定檔可直接線上編輯並寫回 GitHub。
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Image File View — Primary Edit Actions ALWAYS ABOVE the preview */}
                    {selectedFile.isImage && (
                      <div className="space-y-3">
                        {/* Prominent Top Action Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#222731]">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!imageDataUrl || isImportingImage}
                              onClick={onSwitchToSheet}
                              className="py-2 px-3.5 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              {isImportingImage ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              )}
                              進入 Sprite Sheet 畫布編輯
                            </button>

                            <button
                              type="button"
                              disabled={isSaving || frames.length === 0 || !canWrite}
                              onClick={handleOverwriteCloudImage}
                              className="py-2 px-3 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 border border-emerald-500/40 text-emerald-200 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              title="將目前編輯完成的 Sprite Sheet 直接覆蓋寫回此 GitHub 檔案"
                            >
                              {isSaving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              寫回覆蓋此雲端檔
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => copyText('file-raw', selectedFile.rawUrl)}
                              className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#1B202A] hover:bg-[#242B38] border border-[#2C3444] rounded text-[#C6CDD9]"
                            >
                              {copiedKey === 'file-raw' ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Raw
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText('file-pages', selectedFile.pagesUrl)}
                              className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#1B202A] hover:bg-[#242B38] border border-[#2C3444] rounded text-[#C6CDD9]"
                            >
                              {copiedKey === 'file-pages' ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Pages
                            </button>
                          </div>
                        </div>

                        {/* Quick Slice Mode Strip — Instant re-slice into bottom Timeline */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[#8D96A5] flex items-center gap-1 text-[11px]">
                              <Scissors className="w-3 h-3 text-blue-400" />
                              切割模式：
                            </span>
                            {(
                              [
                                { id: 'auto', label: '智慧切割＋置中' },
                                { id: '5x2', label: '5×2 (10幀)' },
                                { id: '5x4', label: '5×4 (20幀)' },
                                { id: '4x2', label: '4×2 (8幀)' },
                                { id: '4x3', label: '4×3 (12幀)' },
                                { id: '4x4', label: '4×4 (16幀)' },
                                { id: 'custom', label: '自訂' },
                              ] as { id: QuickSlicePresetId; label: string }[]
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleChangeQuickSlice(opt.id)}
                                className={`px-2 py-1 text-[11px] rounded border transition-colors whitespace-nowrap ${
                                  quickSlicePreset === opt.id
                                    ? 'bg-blue-600/20 border-blue-500 text-blue-200 font-medium'
                                    : 'bg-[#101319] border-[#262C38] text-[#94A0B4] hover:text-white'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {quickSlicePreset === 'auto' && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="text-[#8D96A5] whitespace-nowrap">指定整合幀數：</span>
                              {[
                                { label: '自動', val: 0 },
                                { label: '8', val: 8 },
                                { label: '10', val: 10 },
                                { label: '12', val: 12 },
                                { label: '16', val: 16 },
                                { label: '20', val: 20 },
                              ].map((opt) => (
                                <button
                                  key={opt.val}
                                  type="button"
                                  onClick={() =>
                                    handleChangeQuickSlice('auto', customCols, customRows, opt.val)
                                  }
                                  className={`px-1.5 py-0.5 text-[11px] font-mono-num rounded border transition-colors whitespace-nowrap ${
                                    autoTargetCount === opt.val
                                      ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200 font-medium'
                                      : 'bg-[#101319] border-[#262C38] text-[#94A0B4] hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                              <input
                                type="number"
                                min={0}
                                max={64}
                                placeholder="自訂"
                                value={autoTargetCount || ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  const val =
                                    raw === '' ? 0 : Math.max(0, Math.min(64, Number(raw) || 0));
                                  handleChangeQuickSlice('auto', customCols, customRows, val);
                                }}
                                className="w-12 px-1.5 py-0.5 bg-[#0F1115] border border-[#2C3444] rounded text-center font-mono-num text-white"
                              />
                              {detectedSliceOverlay && (
                                <span className="text-emerald-400 font-mono-num whitespace-nowrap">
                                  ({detectedSliceOverlay.boxes.length} 幀)
                                </span>
                              )}
                            </div>
                          )}

                          {quickSlicePreset === 'custom' && (
                            <div className="flex items-center gap-1.5 text-[11px] font-mono-num">
                              <input
                                type="number"
                                min={1}
                                max={24}
                                value={customCols}
                                onChange={(e) =>
                                  handleChangeQuickSlice(
                                    'custom',
                                    Math.max(1, Number(e.target.value) || 1),
                                    customRows
                                  )
                                }
                                className="w-12 px-1.5 py-0.5 bg-[#0F1115] border border-[#2C3444] rounded text-center text-white"
                              />
                              <span className="text-[#7D8798]">×</span>
                              <input
                                type="number"
                                min={1}
                                max={24}
                                value={customRows}
                                onChange={(e) =>
                                  handleChangeQuickSlice(
                                    'custom',
                                    customCols,
                                    Math.max(1, Number(e.target.value) || 1)
                                  )
                                }
                                className="w-12 px-1.5 py-0.5 bg-[#0F1115] border border-[#2C3444] rounded text-center text-white"
                              />
                            </div>
                          )}
                        </div>

                        {/* Image Preview with Smart Contour or Grid Overlay */}
                        <div className="relative h-60 rounded-lg border border-[#282F3D] bg-checkerboard flex items-center justify-center p-3 overflow-hidden">
                          {imagePreviewUrl ? (
                            <div className="relative inline-block max-w-full max-h-full">
                              <img
                                src={imagePreviewUrl}
                                alt={selectedFile.name}
                                className="max-w-full max-h-[216px] object-contain block"
                              />
                              {activeGridOverlay ? (
                                <div
                                  className="absolute inset-0 pointer-events-none grid"
                                  style={{
                                    gridTemplateColumns: `repeat(${activeGridOverlay.cols}, 1fr)`,
                                    gridTemplateRows: `repeat(${activeGridOverlay.rows}, 1fr)`,
                                  }}
                                >
                                  {Array.from({
                                    length: activeGridOverlay.cols * activeGridOverlay.rows,
                                  }).map((_, idx) => (
                                    <div
                                      key={idx}
                                      className="border border-blue-400/60 flex items-start justify-start p-0.5"
                                    >
                                      <span className="px-1 text-[9px] font-mono-num bg-black/70 text-white rounded-xs leading-tight">
                                        #{idx + 1}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                detectedSliceOverlay &&
                                detectedSliceOverlay.boxes.length > 0 && (
                                  <div className="absolute inset-0 pointer-events-none">
                                    {detectedSliceOverlay.boxes.map((box, idx) => (
                                      <div
                                        key={idx}
                                        className="absolute border border-emerald-400/90 bg-emerald-400/10"
                                        style={{
                                          left: `${(box.x / detectedSliceOverlay.width) * 100}%`,
                                          top: `${(box.y / detectedSliceOverlay.height) * 100}%`,
                                          width: `${(box.w / detectedSliceOverlay.width) * 100}%`,
                                          height: `${(box.h / detectedSliceOverlay.height) * 100}%`,
                                        }}
                                      >
                                        <span className="absolute top-0 left-0 px-1 text-[9px] font-mono-num bg-emerald-600 text-white leading-tight">
                                          #{idx + 1}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-[#7D8798]">正在載入圖片預覽...</span>
                          )}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#8D96A5] font-mono-num">
                          <span>
                            {formatBytes(selectedFile.size)} · SHA {selectedFile.sha.slice(0, 7)}
                          </span>
                          <span className="text-emerald-400">
                            已自動載入至下方影格序列（共 {frames.length} 幀）與右側即時動畫預覽
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Text / JSON / Code Editor View */}
                    {selectedFile.isText && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#222731] text-xs">
                          <div className="flex items-center gap-2 font-mono-num text-[#94A0B4]">
                            <span>{formatBytes(selectedFile.size)}</span>
                            <span>·</span>
                            <span>SHA {selectedFile.sha.slice(0, 7)}</span>
                            {isDirty && <span className="text-amber-300">· 已修改未推送</span>}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {selectedFile.name.toLowerCase().endsWith('.json') && (
                              <button
                                type="button"
                                onClick={handleFormatJson}
                                className="px-2 py-1 text-[11px] text-[#C6CDD9] hover:text-white bg-[#1B202A] border border-[#2C3444] rounded"
                              >
                                格式化 JSON
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => copyText('file-raw', selectedFile.rawUrl)}
                              className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#1B202A] hover:bg-[#242B38] border border-[#2C3444] rounded text-[#C6CDD9]"
                            >
                              {copiedKey === 'file-raw' ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Raw
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText('file-pages', selectedFile.pagesUrl)}
                              className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#1B202A] hover:bg-[#242B38] border border-[#2C3444] rounded text-[#C6CDD9]"
                            >
                              {copiedKey === 'file-pages' ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Pages
                            </button>
                          </div>
                        </div>

                        <textarea
                          rows={12}
                          value={editorText}
                          onChange={(e) => setEditorText(e.target.value)}
                          spellCheck={false}
                          className="w-full p-3 rounded-lg bg-[#0B0D11] border border-[#282F3D] font-mono-num text-xs text-[#D8E1F0] leading-relaxed focus:outline-none focus:border-blue-500"
                        />

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            value={commitMsg}
                            onChange={(e) => setCommitMsg(e.target.value)}
                            placeholder="Commit 訊息（例如：更新角色動畫 JSON）"
                            className="flex-1 px-3 py-2 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                          />
                          <button
                            type="button"
                            disabled={isSaving || !canWrite}
                            onClick={handleSaveTextFile}
                            className="px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:bg-[#222834] disabled:text-[#667085] text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            {isSaving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Save className="w-3.5 h-3.5" />
                            )}
                            儲存並推送至 GitHub
                          </button>
                        </div>
                        {!canWrite && (
                          <p className="text-[11px] text-amber-300/90">
                            目前為公開唯讀模式；請展開上方連線設定並輸入 GitHub API Key 以啟用修改與推送。
                          </p>
                        )}
                      </div>
                    )}

                    {/* Unsupported binary notice */}
                    {!selectedFile.isImage && !selectedFile.isText && (
                      <div className="py-10 text-center text-xs text-[#8D96A5]">
                        此檔案為二進位格式（{selectedFile.name}），可複製 Raw / Pages 連結直接使用。
                      </div>
                    )}

                    {/* Delete File Bar */}
                    <div className="pt-2.5 border-t border-[#222731] flex items-center justify-between">
                      {!confirmDelete ? (
                        <button
                          type="button"
                          disabled={!canWrite}
                          onClick={() => setConfirmDelete(true)}
                          className="text-xs text-[#8D96A5] hover:text-red-400 disabled:opacity-35 flex items-center gap-1 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          刪除此雲端檔案
                        </button>
                      ) : (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-red-300">確定要從 {branch} 分支刪除？</span>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={handleDeleteSelectedFile}
                            className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white rounded"
                          >
                            確認刪除
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="px-2 py-1 text-[#94A0B4] hover:text-white"
                          >
                            取消
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {rightTab === 'publish' && (
              /* Tab 2: One-Click Publish Current Sprite Sheet (PNG/WebP + JSON) directly to GitHub */
              <div className="p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#E8ECF2]">
                    一鍵推送目前 Sprite Sheet（圖檔 + JSON）至 {owner}/{repo}
                  </h3>
                  <p className="text-xs text-[#8D96A5] mt-1 leading-relaxed">
                    將編輯完成的 Sprite Sheet 與遊戲引擎 JSON 寫入雲端資料庫（{branch} 分支），並即時產生遊戲可用的 Raw 與 GitHub Pages 連結。
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <label className="sm:col-span-5 space-y-1">
                    <span className="text-[11px] text-[#8D96A5]">目標資料夾路徑</span>
                    <input
                      type="text"
                      value={publishFolder}
                      onChange={(e) => setPublishFolder(e.target.value)}
                      placeholder="例如 assets（留空放根目錄）"
                      className="w-full px-3 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                    />
                  </label>
                  <label className="sm:col-span-5 space-y-1">
                    <span className="text-[11px] text-[#8D96A5]">基礎檔名</span>
                    <input
                      type="text"
                      value={publishBaseName}
                      onChange={(e) => setPublishBaseName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                    />
                  </label>
                  <label className="sm:col-span-2 space-y-1">
                    <span className="text-[11px] text-[#8D96A5]">圖檔格式</span>
                    <select
                      value={publishImageExt}
                      onChange={(e) => setPublishImageExt(e.target.value as 'png' | 'webp')}
                      className="w-full px-2 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="webp">.webp</option>
                      <option value="png">.png</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8D96A5]">JSON 引擎格式</span>
                    <select
                      value={publishFormat}
                      onChange={(e) => setPublishFormat(e.target.value as ExportFormat)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="phaser3">Phaser 3 / TexturePacker Hash</option>
                      <option value="texturepacker-array">TexturePacker Array</option>
                      <option value="unity">Unity Sprite Editor JSON</option>
                      <option value="godot">Godot SpriteFrames JSON</option>
                      <option value="generic">通用 Web / CSS JSON</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#8D96A5]">Commit 訊息</span>
                    <input
                      type="text"
                      value={publishCommitMsg}
                      onChange={(e) => setPublishCommitMsg(e.target.value)}
                      placeholder={`Publish ${publishBaseName} sprite sheet`}
                      className="w-full px-3 py-1.5 text-xs bg-[#0F1115] border border-[#2C3444] rounded-md text-white focus:outline-none focus:border-blue-500"
                    />
                  </label>
                </div>

                <div className="p-3 rounded-md bg-[#0F1115] border border-[#232936] text-xs font-mono-num text-[#94A0B4] space-y-1">
                  <div>
                    圖檔目標：
                    <span className="text-[#E8ECF2]">
                      {publishFolder.trim()
                        ? `${publishFolder.trim().replace(/^\/+|\/+$/g, '')}/${publishBaseName || 'spritesheet'}.${publishImageExt}`
                        : `${publishBaseName || 'spritesheet'}.${publishImageExt}`}
                    </span>
                  </div>
                  <div>
                    JSON 目標：
                    <span className="text-[#E8ECF2]">
                      {publishFolder.trim()
                        ? `${publishFolder.trim().replace(/^\/+|\/+$/g, '')}/${publishBaseName || 'spritesheet'}.json`
                        : `${publishBaseName || 'spritesheet'}.json`}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isPublishing || frames.length === 0 || !canWrite}
                  onClick={handlePublishSpriteSheetBundle}
                  className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#222834] disabled:text-[#667085] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  {isPublishing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      正在推送 {publishImageExt.toUpperCase()} 與 JSON 至 GitHub...
                    </>
                  ) : (
                    <>
                      <CloudUpload className="w-4 h-4" />
                      立即發布 {publishImageExt.toUpperCase()} + JSON 至 {owner}/{repo}
                    </>
                  )}
                </button>

                {lastPublished && (
                  <div className="p-3.5 rounded-md bg-emerald-500/10 border border-emerald-500/35 space-y-2 text-xs">
                    <div className="font-medium text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      已成功發布至雲端主資料庫
                    </div>
                    <div className="space-y-1.5 font-mono-num text-[11px] text-[#C6CDD9]">
                      {[
                        { k: 'p-img-raw', label: '圖檔 Raw', url: lastPublished.imgRawUrl },
                        { k: 'p-json-raw', label: 'JSON Raw', url: lastPublished.jsonRawUrl },
                        { k: 'p-img-pages', label: '圖檔 Pages', url: lastPublished.imgPagesUrl },
                        { k: 'p-json-pages', label: 'JSON Pages', url: lastPublished.jsonPagesUrl },
                      ].map((row) => (
                        <div key={row.k} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            <span className="text-[#8D96A5]">{row.label}: </span>
                            {row.url}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(row.k, row.url)}
                            className="text-blue-400 hover:text-blue-300 shrink-0"
                          >
                            {copiedKey === row.k ? '已複製' : '複製'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {rightTab === 'integrate' && (
              <div className="p-4 space-y-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#E8ECF2] flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-emerald-400" />
                    一鍵整合進 SchoolFight-TV 遊戲（GitHub Pages）
                  </h3>
                  <p className="text-xs text-[#8D96A5] leading-relaxed">
                    自動將最新版 SpriteForge Studio 打包為獨立單檔工具網頁，部署至{' '}
                    <span className="font-mono-num text-[#D2D8E2]">
                      {owner}/{repo}
                    </span>{' '}
                    並於遊戲頂部工具列加入「✂️ 精靈表工坊」入口按鈕（與「🎨 素材編輯器」並列）。部署後在 GitHub Pages 上也能直接讀寫雲端素材、使用智慧切割與洋蔥皮，並可點擊「← 返回遊戲」隨時切回主遊戲。
                  </p>
                </div>

                {!canWrite && (
                  <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex items-center justify-between gap-3">
                    <span>請先在上方輸入具備寫入權限的 GitHub API Key (Token) 才能執行一鍵整合部署。</span>
                    <button
                      type="button"
                      onClick={() => setShowConnPanel(true)}
                      className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 whitespace-nowrap shrink-0"
                    >
                      展開輸入 Token
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#94A0B4]">工具網頁檔名（位於儲存庫根目錄）</span>
                    <input
                      type="text"
                      value={toolFilePath}
                      onChange={(e) => setToolFilePath(e.target.value)}
                      placeholder="spriteforge.html"
                      className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#2C3444] rounded text-white focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                  <div className="space-y-1">
                    <span className="text-[11px] text-[#94A0B4]">目標遊戲網址 (GitHub Pages)</span>
                    <div className="px-2.5 py-1.5 text-xs font-mono-num bg-[#0F1115] border border-[#232936] rounded text-[#B8C4D8] truncate">
                      {`https://${owner}.github.io/${repo}/`}
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-md bg-[#0F1115] border border-[#252A35] text-xs text-[#D2D8E2] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={injectIntoIndex}
                    onChange={(e) => setInjectIntoIndex(e.target.checked)}
                    className="mt-0.5 rounded border-[#343C4D] bg-[#14171D]"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-medium">
                      自動於遊戲 index.html 工具列加入「✂️ 精靈表工坊」入口按鈕
                    </span>
                    <span className="block text-[11px] text-[#8D96A5]">
                      會精準插入在現有「🎨 素材編輯器」按鈕右側，不影響任何現有遊戲邏輯或存檔（若已存在則僅更新連結）。
                    </span>
                  </span>
                </label>

                <div className="p-3 rounded-md bg-[#0F1115] border border-[#232936] text-[11px] font-mono-num text-[#94A0B4] space-y-1">
                  <div>
                    1. 上傳／更新工具頁：
                    <span className="text-[#E8ECF2]">
                      {owner}/{repo}/{toolFilePath.trim().replace(/^\/+|\/+$/g, '') || 'spriteforge.html'}
                    </span>
                  </div>
                  {injectIntoIndex && (
                    <div>
                      2. 更新遊戲首頁工具列：
                      <span className="text-[#E8ECF2]">
                        {owner}/{repo}/index.html (#btnSpriteForge → ./{toolFilePath.trim().replace(/^\/+|\/+$/g, '') || 'spriteforge.html'})
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isDeployingStudio || !canWrite}
                  onClick={handleDeployStudioToGame}
                  className="w-full py-2.5 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:bg-[#222834] disabled:text-[#667085] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  {isDeployingStudio ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      正在打包並整合部署至 {owner}/{repo}...
                    </>
                  ) : (
                    <>
                      <Rocket className="w-4 h-4" />
                      一鍵整合部署至 {repo} 遊戲
                    </>
                  )}
                </button>

                {lastDeployedStudio && (
                  <div className="p-3.5 rounded-md bg-emerald-500/10 border border-emerald-500/35 space-y-2.5 text-xs">
                    <div className="font-medium text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      已成功整合部署至 SchoolFight-TV！（GitHub Pages 約 30～60 秒生效）
                    </div>
                    <div className="text-[11px] text-[#C6CDD9]">
                      {lastDeployedStudio.indexUpdated
                        ? '已同步更新 index.html，遊戲頂部工具列已新增「✂️ 精靈表工坊」按鈕。'
                        : lastDeployedStudio.indexAlreadyHadButton
                          ? '遊戲 index.html 工具列已有「✂️ 精靈表工坊」按鈕，已更新最新工具檔。'
                          : '已上傳獨立工具網頁檔案。'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <a
                        href={lastDeployedStudio.gamePagesUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        開啟遊戲 ({repo})
                      </a>
                      <a
                        href={lastDeployedStudio.toolPagesUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1B202A] hover:bg-[#252C3B] border border-[#303849] text-[#E8ECF2] text-xs font-medium transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                        直接開啟精靈表工坊
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

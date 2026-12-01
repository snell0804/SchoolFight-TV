/**
 * Dual-Mode GitHub REST API Client for SpriteForge Studio.
 * - On AI Studio / local Express server: proxies requests via /api/github/*
 * - On GitHub Pages (e.g., https://snell0804.github.io/SchoolFight-TV/spriteforge.html)
 *   or standalone offline HTML: talks directly to https://api.github.com via CORS!
 */

export interface GhRepoRef {
  owner: string;
  repo: string;
  branch: string;
  token?: string;
}

export interface GhVerifyResult {
  authenticated: boolean;
  login: string | null;
  canPush: boolean;
  isPrivate: boolean;
  htmlUrl: string;
  directMode?: boolean;
}

export interface GhRepoItem {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
  sha: string;
  downloadUrl: string | null;
  htmlUrl: string;
  rawUrl: string;
  pagesUrl: string;
}

export interface GhLoadedFile {
  name: string;
  path: string;
  sha: string;
  size: number;
  isImage: boolean;
  isText: boolean;
  textContent: string | null;
  downloadUrl: string | null;
  htmlUrl: string;
  rawUrl: string;
  pagesUrl: string;
}

export interface GhDeployStudioResult {
  ok: boolean;
  toolPath: string;
  toolPagesUrl: string;
  gamePagesUrl: string;
  indexUpdated: boolean;
  indexAlreadyHadButton: boolean;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|ico)$/i;
const TEXT_EXT_RE =
  /\.(json|js|ts|tsx|jsx|css|html|htm|md|txt|xml|yml|yaml|csv|glsl|frag|vert|atlas|plist|webmanifest)$/i;

let backendCheckPromise: Promise<boolean> | null = null;

export function isEmbeddedInSchoolFightGame(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  const pathname = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  return (
    host.endsWith('.github.io') ||
    pathname.includes('editor') ||
    pathname.includes('spriteforge') ||
    params.get('from') === 'game' ||
    Boolean((window as unknown as { GameCatalog?: unknown }).GameCatalog)
  );
}

export function hasExpressBackend(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const pathname = window.location.pathname.toLowerCase();
  if (
    window.location.protocol === 'file:' ||
    window.location.hostname.endsWith('.github.io') ||
    pathname.endsWith('/editor.html') ||
    pathname === 'editor.html'
  ) {
    return Promise.resolve(false);
  }
  if (!backendCheckPromise) {
    backendCheckPromise = fetch('/api/health', { cache: 'no-store' })
      .then((r) => r.ok)
      .catch(() => false);
  }
  return backendCheckPromise;
}

function encodeRepoPath(repoPath: string): string {
  const cleaned = repoPath.trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';
  return cleaned
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function buildDirectHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  const clean = token?.trim();
  if (clean) {
    headers.Authorization = `Bearer ${clean}`;
  }
  return headers;
}

function buildProxyHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const clean = token?.trim();
  if (clean) {
    headers['X-GitHub-Token'] = clean;
  }
  return headers;
}

export async function githubFetchStatus(): Promise<{ hasServerToken: boolean; directMode: boolean }> {
  const useBackend = await hasExpressBackend();
  if (!useBackend) {
    return { hasServerToken: false, directMode: true };
  }
  try {
    const res = await fetch('/api/github/status');
    const data = await res.json();
    return { hasServerToken: Boolean(data?.hasServerToken), directMode: false };
  } catch {
    return { hasServerToken: false, directMode: true };
  }
}

export async function githubVerify(params: GhRepoRef): Promise<GhVerifyResult> {
  const { owner, repo, branch, token } = params;
  const useBackend = await hasExpressBackend();

  if (useBackend) {
    const res = await fetch('/api/github/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildProxyHeaders(token),
      },
      body: JSON.stringify({ owner, repo, branch }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '驗證失敗');
    return { ...data, directMode: false };
  }

  // Direct GitHub REST API mode (for GitHub Pages / standalone HTML)
  const headers = buildDirectHeaders(token);
  const repoRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers }
  );
  const repoJson = (await repoRes.json()) as Record<string, unknown>;
  if (!repoRes.ok) {
    throw new Error(String(repoJson.message || '無法連線至 GitHub 儲存庫'));
  }

  let login: string | null = null;
  if (token?.trim()) {
    const userRes = await fetch('https://api.github.com/user', { headers });
    if (userRes.ok) {
      const userJson = (await userRes.json()) as Record<string, unknown>;
      login = String(userJson.login || '') || null;
    }
  }

  const perms = (repoJson.permissions as Record<string, boolean> | undefined) ?? {};
  return {
    authenticated: Boolean(token?.trim() && (login || perms.push)),
    login,
    isPrivate: Boolean(repoJson.private),
    canPush: Boolean(perms.push || perms.admin),
    htmlUrl: String(repoJson.html_url || `https://github.com/${owner}/${repo}`),
    directMode: true,
  };
}

export async function githubGetContents(
  params: GhRepoRef & { path: string }
): Promise<
  | { kind: 'dir'; path: string; items: GhRepoItem[] }
  | { kind: 'file'; path: string; file: GhLoadedFile }
> {
  const { owner, repo, branch, path: repoPath, token } = params;
  const useBackend = await hasExpressBackend();

  if (useBackend) {
    const qs = new URLSearchParams({ owner, repo, branch, path: repoPath });
    const res = await fetch(`/api/github/contents?${qs.toString()}`, {
      headers: buildProxyHeaders(token),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '讀取儲存庫內容失敗');
    return data;
  }

  const cleanPath = repoPath.trim().replace(/^\/+|\/+$/g, '');
  const encodedPath = encodeRepoPath(cleanPath);
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: buildDirectHeaders(token) });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(String((data as Record<string, unknown>)?.message || '讀取儲存庫內容失敗'));
  }

  if (Array.isArray(data)) {
    const items: GhRepoItem[] = data
      .map((entry: Record<string, unknown>) => {
        const p = String(entry.path || '');
        const encoded = encodeRepoPath(p);
        return {
          name: String(entry.name || ''),
          path: p,
          type: (entry.type === 'dir' ? 'dir' : 'file') as 'file' | 'dir',
          size: Number(entry.size || 0),
          sha: String(entry.sha || ''),
          downloadUrl: entry.download_url ? String(entry.download_url) : null,
          htmlUrl: entry.html_url ? String(entry.html_url) : '',
          rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encoded}`,
          pagesUrl: `https://${owner}.github.io/${repo}/${encoded}`,
        };
      })
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    return { kind: 'dir', path: cleanPath, items };
  }

  const fileObj = data as Record<string, unknown>;
  const name = String(fileObj.name || '');
  const filePath = String(fileObj.path || cleanPath);
  const encoded = encodeRepoPath(filePath);
  const isImage = IMAGE_EXT_RE.test(name);
  const isText = !isImage && (TEXT_EXT_RE.test(name) || Number(fileObj.size || 0) < 250_000);
  let textContent: string | null = null;
  if (isText && typeof fileObj.content === 'string') {
    try {
      textContent = base64ToUtf8(fileObj.content);
    } catch {
      textContent = null;
    }
  } else if (isText && fileObj.download_url) {
    const rawRes = await fetch(String(fileObj.download_url));
    if (rawRes.ok) textContent = await rawRes.text();
  }

  return {
    kind: 'file',
    path: filePath,
    file: {
      name,
      path: filePath,
      sha: String(fileObj.sha || ''),
      size: Number(fileObj.size || 0),
      isImage,
      isText,
      textContent,
      downloadUrl: fileObj.download_url ? String(fileObj.download_url) : null,
      htmlUrl: fileObj.html_url ? String(fileObj.html_url) : '',
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encoded}`,
      pagesUrl: `https://${owner}.github.io/${repo}/${encoded}`,
    },
  };
}

export async function githubFetchRawBlob(
  params: GhRepoRef & { path: string }
): Promise<Blob> {
  const { owner, repo, branch, path: repoPath, token } = params;
  const useBackend = await hasExpressBackend();

  if (useBackend) {
    const qs = new URLSearchParams({ owner, repo, branch, path: repoPath });
    const res = await fetch(`/api/github/raw?${qs.toString()}`, {
      headers: buildProxyHeaders(token),
    });
    if (!res.ok) throw new Error('無法讀取雲端圖片檔案');
    return res.blob();
  }

  const encoded = encodeRepoPath(repoPath);
  // Raw GitHub URL supports CORS for public repos; cache-bust so latest overwrites show immediately
  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encoded}?t=${Date.now()}`;
  const res = await fetch(rawUrl);
  if (res.ok) return res.blob();

  // Fallback via GitHub API base64 content (works for private repos too when token is provided)
  const apiRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encoded}?ref=${encodeURIComponent(branch)}`,
    { headers: buildDirectHeaders(token) }
  );
  if (!apiRes.ok) throw new Error('無法讀取雲端圖片檔案');
  const json = (await apiRes.json()) as Record<string, unknown>;
  if (typeof json.content === 'string') {
    const bin = atob(json.content.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const mime = repoPath.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/png';
    return new Blob([bytes], { type: mime });
  }
  throw new Error('無法解析雲端圖片內容');
}

export async function githubPutFile(
  params: GhRepoRef & {
    path: string;
    sha?: string;
    textContent?: string;
    contentBase64?: string;
    message: string;
  }
): Promise<{ ok: boolean; path: string; sha: string; rawUrl: string; pagesUrl: string }> {
  const { owner, repo, branch, path: repoPath, sha, textContent, contentBase64, message, token } =
    params;
  const useBackend = await hasExpressBackend();

  if (useBackend) {
    const res = await fetch('/api/github/file', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...buildProxyHeaders(token),
      },
      body: JSON.stringify({
        owner,
        repo,
        branch,
        path: repoPath,
        sha,
        textContent,
        contentBase64,
        message,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '寫入雲端檔案失敗');
    return data;
  }

  if (!token?.trim()) {
    throw new Error('寫入或修改 GitHub 檔案需要提供具備寫入權限的 GitHub API Key (Token)。');
  }

  const encoded = encodeRepoPath(repoPath);
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encoded}`;
  const headers = buildDirectHeaders(token);

  let resolvedSha = sha?.trim() || undefined;
  if (!resolvedSha) {
    const checkRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
    if (checkRes.ok) {
      const existing = (await checkRes.json()) as Record<string, unknown>;
      if (existing && typeof existing.sha === 'string') {
        resolvedSha = existing.sha;
      }
    }
  }

  let base64Payload = '';
  if (typeof contentBase64 === 'string') {
    base64Payload = contentBase64.includes(',') ? contentBase64.split(',')[1] : contentBase64;
  } else if (typeof textContent === 'string') {
    base64Payload = utf8ToBase64(textContent);
  } else {
    throw new Error('缺少檔案寫入內容。');
  }

  const payload: Record<string, unknown> = {
    message: message.trim() || `Update ${repoPath} via SpriteForge Studio`,
    content: base64Payload,
    branch,
  };
  if (resolvedSha) payload.sha = resolvedSha;

  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const result = (await putRes.json()) as Record<string, unknown>;
  if (!putRes.ok) {
    throw new Error(String(result.message || '推送檔案至 GitHub 失敗'));
  }

  const contentObj = (result.content as Record<string, unknown> | undefined) ?? {};
  return {
    ok: true,
    path: String(contentObj.path || repoPath),
    sha: String(contentObj.sha || ''),
    rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encoded}`,
    pagesUrl: `https://${owner}.github.io/${repo}/${encoded}`,
  };
}

export async function githubDeleteFile(
  params: GhRepoRef & { path: string; sha: string; message: string }
): Promise<{ ok: boolean }> {
  const { owner, repo, branch, path: repoPath, sha, message, token } = params;
  const useBackend = await hasExpressBackend();

  if (useBackend) {
    const res = await fetch('/api/github/file', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...buildProxyHeaders(token),
      },
      body: JSON.stringify({ owner, repo, branch, path: repoPath, sha, message }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '刪除檔案失敗');
    return data;
  }

  if (!token?.trim()) {
    throw new Error('刪除 GitHub 檔案需要提供具備寫入權限的 GitHub API Key (Token)。');
  }

  const encoded = encodeRepoPath(repoPath);
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encoded}`;
  const res = await fetch(apiUrl, {
    method: 'DELETE',
    headers: {
      ...buildDirectHeaders(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message, sha, branch }),
  });
  const result = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(result.message || '刪除 GitHub 檔案失敗'));
  return { ok: true };
}

export async function deployStudioToSchoolFightGame(
  params: GhRepoRef & { toolFilePath: string; injectIntoIndex: boolean }
): Promise<GhDeployStudioResult> {
  const { owner, repo, branch, toolFilePath, injectIntoIndex, token } = params;
  const useBackend = await hasExpressBackend();

  if (useBackend) {
    const res = await fetch('/api/github/deploy-studio', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildProxyHeaders(token),
      },
      body: JSON.stringify({ owner, repo, branch, toolFilePath, injectIntoIndex }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '部署整合進遊戲失敗');
    return data;
  }

  // Fallback when triggered from an already-standalone HTML page
  const cleanToolPath = toolFilePath.trim().replace(/^\/+|\/+$/g, '') || 'spriteforge.html';
  const htmlSnapshot = `<!doctype html>\n${document.documentElement.outerHTML}`;
  await githubPutFile({
    owner,
    repo,
    branch,
    path: cleanToolPath,
    textContent: htmlSnapshot,
    message: `Deploy SpriteForge Studio (${cleanToolPath}) via SpriteForge Studio`,
    token,
  });

  let indexUpdated = false;
  let indexAlreadyHadButton = false;

  if (injectIntoIndex) {
    const indexRes = await githubGetContents({ owner, repo, branch, path: 'index.html', token });
    if (indexRes.kind === 'file' && indexRes.file.textContent) {
      const origHtml = indexRes.file.textContent;
      if (origHtml.includes('id="btnSpriteForge"')) {
        indexAlreadyHadButton = true;
      } else {
        const btnMarkup = `<a id="btnSpriteForge" href="./${cleanToolPath}" class="btn gear-btn" style="text-decoration:none;display:inline-flex;align-items:center;" title="開啟 SpriteForge Studio 精靈表工坊：智慧切割、置中校正、洋蔥皮、粒子特效與雲端同步覆寫">✂️ 精靈表工坊</a>`;
        let nextHtml = origHtml;
        if (/(<a\b[^>]*id=["']btnAssetEditor["'][^>]*>[\s\S]*?<\/a>)/i.test(origHtml)) {
          nextHtml = origHtml.replace(
            /(<a\b[^>]*id=["']btnAssetEditor["'][^>]*>[\s\S]*?<\/a>)/i,
            `$1\n        ${btnMarkup}`
          );
        } else if (/(<div\b[^>]*class=["'][^"']*toolbar[^"']*["'][^>]*>)/i.test(origHtml)) {
          nextHtml = origHtml.replace(
            /(<div\b[^>]*class=["'][^"']*toolbar[^"']*["'][^>]*>)/i,
            `$1\n        ${btnMarkup}`
          );
        }
        if (nextHtml !== origHtml) {
          await githubPutFile({
            owner,
            repo,
            branch,
            path: 'index.html',
            sha: indexRes.file.sha,
            textContent: nextHtml,
            message: `Add SpriteForge Studio button to SchoolFight-TV toolbar`,
            token,
          });
          indexUpdated = true;
        }
      }
    }
  }

  return {
    ok: true,
    toolPath: cleanToolPath,
    toolPagesUrl: `https://${owner}.github.io/${repo}/${encodeRepoPath(cleanToolPath)}`,
    gamePagesUrl: `https://${owner}.github.io/${repo}/`,
    indexUpdated,
    indexAlreadyHadButton,
  };
}

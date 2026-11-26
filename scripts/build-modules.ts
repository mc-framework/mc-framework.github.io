import { appendFile, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// GitHub 조직 아바타와 같은 로고입니다.
export const LOGO_SOURCE = fileURLToPath(new URL('../assets/logo.png', import.meta.url));

export interface ModuleEntry {
  packageName: string;
  module: string;
  repository: string;
  description: string;
  coreRange: string | null;
}

export interface ModulesFile {
  version: 1;
  generatedAt: string;
  modules: ModuleEntry[];
}

export interface BuildOptions {
  fetch: typeof fetch;
  token: string;
  org?: string;
  topic?: string;
  perPage?: number;
  now?: () => Date;
}

interface RepoItem {
  name: string;
  topics?: string[];
  archived?: boolean;
}

interface ListOptions {
  fetch: typeof fetch;
  token: string;
  org: string;
  perPage: number;
}

const API = 'https://api.github.com';
const NAME_PREFIX = '@mc-framework/module-';

async function getJson(f: typeof fetch, token: string, url: string): Promise<unknown> {
  const res = await f(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'mc-framework-pages',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}: ${url}`);
  }
  return res.json();
}

async function listRepos(o: ListOptions): Promise<RepoItem[]> {
  const all: RepoItem[] = [];
  for (let page = 1; ; page++) {
    const url = `${API}/orgs/${o.org}/repos?type=all&per_page=${o.perPage}&page=${page}`;
    const items = await getJson(o.fetch, o.token, url);
    if (!Array.isArray(items)) {
      throw new Error(`레포 목록 응답이 배열이 아닙니다: ${url}`);
    }
    all.push(...(items as RepoItem[]));
    if (items.length < o.perPage) return all;
  }
}

export async function buildModules(opts: BuildOptions): Promise<ModulesFile> {
  const org = opts.org ?? 'mc-framework';
  const topic = opts.topic ?? 'mc-module';
  const perPage = opts.perPage ?? 100;
  const repos = (await listRepos({ fetch: opts.fetch, token: opts.token, org, perPage })).filter(
    (r) => !r.archived && (r.topics ?? []).includes(topic),
  );

  const modules: ModuleEntry[] = [];
  for (const repo of repos) {
    const url = `${API}/repos/${org}/${repo.name}/contents/package.json`;
    const body = (await getJson(opts.fetch, opts.token, url)) as { content?: string };
    if (typeof body.content !== 'string') {
      throw new Error(`${repo.name}: package.json 내용을 읽지 못했습니다`);
    }
    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
    } catch {
      throw new Error(`${repo.name}: package.json이 올바른 JSON이 아닙니다`);
    }
    const packageName = pkg.name;
    if (typeof packageName !== 'string' || !packageName.startsWith(NAME_PREFIX)) {
      throw new Error(
        `${repo.name}: name이 ${NAME_PREFIX}로 시작해야 합니다 (현재: ${String(packageName)})`,
      );
    }
    const mc = pkg.mc as { module?: unknown } | undefined;
    if (typeof mc?.module !== 'string' || mc.module === '') {
      throw new Error(`${repo.name}: package.json에 mc.module이 없습니다`);
    }
    const peers = pkg.peerDependencies as Record<string, unknown> | undefined;
    const range = peers?.['@mc-framework/core'];
    if (range !== undefined && typeof range !== 'string') {
      throw new Error(`${repo.name}: peerDependencies의 @mc-framework/core가 문자열이 아닙니다`);
    }
    modules.push({
      packageName,
      module: mc.module,
      repository: `https://github.com/${org}/${repo.name}`,
      description: typeof pkg.description === 'string' ? pkg.description : '',
      coreRange: range ?? null,
    });
  }

  if (modules.length === 0) {
    throw new Error(`토픽 ${topic} 레포를 찾지 못했습니다. App 설치 범위와 토픽을 확인하세요`);
  }

  const seenNames = new Set<string>();
  const seenModules = new Set<string>();
  for (const m of modules) {
    if (seenNames.has(m.packageName)) {
      throw new Error(`packageName이 중복되었습니다: ${m.packageName}`);
    }
    if (seenModules.has(m.module)) {
      throw new Error(`mc.module이 중복되었습니다: ${m.module}`);
    }
    seenNames.add(m.packageName);
    seenModules.add(m.module);
  }
  modules.sort((a, b) => (a.packageName < b.packageName ? -1 : a.packageName > b.packageName ? 1 : 0));

  return {
    version: 1,
    generatedAt: (opts.now?.() ?? new Date()).toISOString(),
    modules,
  };
}

export function renderIndex(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MC Framework</title>
<meta name="description" content="MC Framework is a modular web framework for Minecraft community servers, built on NestJS and Prisma.">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="logo.png" type="image/png">
<link rel="apple-touch-icon" href="logo.png">
<style>
:root{--paper:#f3f5f4;--ink:#18211d;--muted:#4f5c56;--line:#d5ddd9;--link:#0e6b58}
@media (prefers-color-scheme:dark){:root{--paper:#101614;--ink:#e4eae7;--muted:#a3b0aa;--line:#2a3430;--link:#6fd4b9}}
*{box-sizing:border-box}
html{background:var(--paper);color:var(--ink)}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;font:400 1.0625rem/1.55 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;background:var(--paper)}
main{flex:1;display:flex;flex-direction:column;justify-content:center;width:100%;max-width:40rem;margin:0 auto;padding:4rem 1.5rem 3rem}
.brand{display:flex;align-items:center;gap:1.25rem;margin:0 0 2rem}
.logo{display:block;width:6rem;height:6rem;flex:none}
h1{margin:0;font-size:clamp(2.25rem,7vw,3.5rem);line-height:1;font-weight:800;letter-spacing:-.035em}
h1 span{display:block;font-weight:400;letter-spacing:-.02em}
.tagline{margin:0 0 1rem;font-size:clamp(1.25rem,3.2vw,1.5rem);line-height:1.35;max-width:28ch;letter-spacing:-.01em}
.stack{margin:0 0 2.25rem;color:var(--muted)}
.links{display:flex;flex-wrap:wrap;gap:.75rem 1.75rem;margin:0;padding:0;list-style:none}
a{color:var(--link);text-decoration-thickness:1px;text-underline-offset:.2em}
a:hover{text-decoration-thickness:2px}
a:focus-visible{outline:2px solid var(--link);outline-offset:3px;border-radius:2px}
.links a{font-weight:600}
footer{width:100%;max-width:40rem;margin:0 auto;padding:1.25rem 1.5rem 2rem;border-top:1px solid var(--line);font-size:.9375rem;color:var(--muted)}
@media (max-width:30rem){main{padding-top:3rem}.brand{gap:1rem}.logo{width:4.75rem;height:4.75rem}}
</style>
</head>
<body>
<main>
<div class="brand">
<img class="logo" src="logo.png" alt="MC Framework logo" width="96" height="96">
<h1>MC <span>Framework</span></h1>
</div>
<p class="tagline">A modular web framework for Minecraft community servers.</p>
<p class="stack">Built on NestJS and Prisma.</p>
<ul class="links">
<li><a href="https://github.com/mc-framework">GitHub organization</a></li>
<li><a href="modules.json">modules.json</a></li>
</ul>
</main>
<footer>Built with support from <a href="https://playfarm.kr">PLAYFARM.KR</a></footer>
</body>
</html>
`;
}

export async function writeOutput(file: ModulesFile, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'modules.json'), JSON.stringify(file, null, 2) + '\n');
  await writeFile(join(dir, 'index.html'), renderIndex());
  await copyFile(LOGO_SOURCE, join(dir, 'logo.png'));
  await writeFile(join(dir, '.nojekyll'), '');
}

export async function compareWithDeployed(
  f: typeof fetch,
  url: string,
  file: ModulesFile,
): Promise<string | null> {
  try {
    const res = await f(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const prev = (await res.json()) as { modules?: unknown };
    if (Array.isArray(prev.modules) && file.modules.length < prev.modules.length) {
      return `모듈 수가 줄었습니다: ${prev.modules.length} -> ${file.modules.length}`;
    }
  } catch {
    return null;
  }
  return null;
}

async function main(): Promise<void> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error('GITHUB_TOKEN 환경 변수가 필요합니다');
    process.exit(1);
  }
  try {
    const file = await buildModules({ fetch, token });
    const warning = await compareWithDeployed(
      fetch,
      'https://mc-framework.github.io/modules.json',
      file,
    );
    if (warning) {
      console.warn(warning);
      if (process.env.GITHUB_STEP_SUMMARY) {
        await appendFile(process.env.GITHUB_STEP_SUMMARY, `## 경고\n\n${warning}\n`);
      }
    }
    await writeOutput(file, 'public');
    console.log(`public/modules.json: 모듈 ${file.modules.length}개`);
  } catch (e) {
    console.error(`모듈 목록 생성 실패: ${(e as Error).message}`);
    process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}

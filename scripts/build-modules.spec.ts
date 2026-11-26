import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModules, compareWithDeployed, renderIndex } from './build-modules.ts';

interface FakeRepo {
  name: string;
  topics?: string[];
  archived?: boolean;
  newlines?: boolean;
  pkg?: Record<string, unknown>;
}

function pkgOf(
  name: string,
  mod: string | null,
  peers: Record<string, unknown> | null = { '@mc-framework/core': '^1.0.0' },
) {
  return {
    name,
    description: `${name} 설명`,
    ...(mod ? { mc: { module: mod } } : {}),
    ...(peers ? { peerDependencies: peers } : {}),
  };
}

function fakeFetch(repos: FakeRepo[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url.pathname === '/orgs/mc-framework/repos') {
      const per = Number(url.searchParams.get('per_page'));
      const page = Number(url.searchParams.get('page'));
      return json(
        repos.slice((page - 1) * per, page * per).map(({ name, topics, archived }) => ({ name, topics, archived })),
      );
    }
    const m = url.pathname.match(/^\/repos\/mc-framework\/([^/]+)\/contents\/package\.json$/);
    const repo = m && repos.find((r) => r.name === m[1]);
    if (repo?.pkg) {
      const b64 = Buffer.from(JSON.stringify(repo.pkg)).toString('base64');
      return json({ content: repo.newlines ? (b64.match(/.{1,20}/g) ?? []).join('\n') : b64 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

const run = (repos: FakeRepo[], perPage = 100) =>
  buildModules({
    fetch: fakeFetch(repos),
    token: 't',
    perPage,
    now: () => new Date('2026-01-01T00:00:00Z'),
  });

const T = ['mc-module'];

test('정상 레포 두 개는 packageName 순으로 정렬된다', async () => {
  const out = await run([
    { name: 'module-b', topics: T, pkg: pkgOf('@mc-framework/module-b', 'b') },
    { name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', 'a') },
  ]);
  assert.equal(out.version, 1);
  assert.equal(out.generatedAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(
    out.modules.map((m) => m.packageName),
    ['@mc-framework/module-a', '@mc-framework/module-b'],
  );
  assert.equal(out.modules[0].repository, 'https://github.com/mc-framework/module-a');
  assert.equal(out.modules[0].coreRange, '^1.0.0');
});

test('토픽이 없는 레포는 제외된다', async () => {
  const out = await run([
    { name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', 'a') },
    { name: 'other', topics: [], pkg: pkgOf('@mc-framework/module-x', 'x') },
  ]);
  assert.equal(out.modules.length, 1);
});

test('mc.module이 없으면 실패한다', async () => {
  await assert.rejects(
    run([{ name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', null) }]),
    /mc\.module/,
  );
});

test('중복 module이면 실패한다', async () => {
  await assert.rejects(
    run([
      { name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', 'same') },
      { name: 'module-b', topics: T, pkg: pkgOf('@mc-framework/module-b', 'same') },
    ]),
    /중복/,
  );
});

test('packageName 접두사가 틀리면 실패한다', async () => {
  await assert.rejects(
    run([{ name: 'module-a', topics: T, pkg: pkgOf('@other/module-a', 'a') }]),
    /@mc-framework\/module-/,
  );
});

test('여러 페이지를 모두 읽는다', async () => {
  const repos = ['a', 'b', 'c', 'd', 'e'].map((n) => ({
    name: `module-${n}`,
    topics: T,
    pkg: pkgOf(`@mc-framework/module-${n}`, n),
  }));
  const out = await run(repos, 2);
  assert.equal(out.modules.length, 5);
});

test('중복 packageName이면 실패한다', async () => {
  await assert.rejects(
    run([
      { name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', 'a') },
      { name: 'module-b', topics: T, pkg: pkgOf('@mc-framework/module-a', 'b') },
    ]),
    /packageName이 중복/,
  );
});

test('아카이브된 레포는 제외된다', async () => {
  const out = await run([
    { name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', 'a') },
    { name: 'module-old', topics: T, archived: true, pkg: pkgOf('@mc-framework/module-old', 'old') },
  ]);
  assert.deepEqual(
    out.modules.map((m) => m.module),
    ['a'],
  );
});

test('API가 2xx가 아니면 토큰 없이 명확한 오류를 낸다', async () => {
  const f = (async () => new Response('secret-body', { status: 403 })) as typeof fetch;
  await assert.rejects(
    buildModules({ fetch: f, token: 'SECRET-TOKEN' }),
    (e: Error) =>
      /GitHub API 403/.test(e.message) &&
      !e.message.includes('SECRET-TOKEN') &&
      !e.message.includes('secret-body'),
  );
});

test('개행이 있는 base64도 읽는다', async () => {
  const out = await run([
    { name: 'module-a', topics: T, newlines: true, pkg: pkgOf('@mc-framework/module-a', 'a') },
  ]);
  assert.equal(out.modules[0].module, 'a');
});

test('core 피어가 없으면 coreRange는 null이다', async () => {
  const out = await run([
    { name: 'module-a', topics: T, pkg: pkgOf('@mc-framework/module-a', 'a', null) },
  ]);
  assert.equal(out.modules[0].coreRange, null);
});

test('coreRange가 문자열이 아니면 실패한다', async () => {
  await assert.rejects(
    run([
      {
        name: 'module-a',
        topics: T,
        pkg: pkgOf('@mc-framework/module-a', 'a', { '@mc-framework/core': 1 }),
      },
    ]),
    /문자열/,
  );
});

test('모듈이 0개이면 실패한다', async () => {
  await assert.rejects(run([{ name: 'x', topics: [] }]), /찾지 못했습니다/);
});

test('레포 목록이 배열이 아니면 실패한다', async () => {
  const f = (async () => new Response('{}', { status: 200 })) as typeof fetch;
  await assert.rejects(buildModules({ fetch: f, token: 't' }), /배열이 아닙니다/);
});

test('배포된 목록보다 줄면 경고하고, 404는 무시한다', async () => {
  const file = { version: 1 as const, generatedAt: '', modules: [] };
  const prev = (async () => new Response(JSON.stringify({ modules: [{}, {}] }))) as typeof fetch;
  assert.match((await compareWithDeployed(prev, 'u', file)) ?? '', /2 -> 0/);
  const nf = (async () => new Response('', { status: 404 })) as typeof fetch;
  assert.equal(await compareWithDeployed(nf, 'u', file), null);
});

test('index.html은 값을 이스케이프하고 모듈을 나열한다', () => {
  const html = renderIndex({
    version: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    modules: [
      {
        packageName: '@mc-framework/module-a',
        module: 'a',
        repository: 'https://github.com/mc-framework/module-a',
        description: '<b>"x" & y</b>',
        coreRange: null,
      },
    ],
  });
  assert.match(html, /@mc-framework\/module-a/);
  assert.match(html, /&lt;b&gt;&quot;x&quot; &amp; y&lt;\/b&gt;/);
  assert.ok(!html.includes('<b>'));
});

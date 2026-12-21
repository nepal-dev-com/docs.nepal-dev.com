import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  absoluteLinks,
  appJwt,
  compareUrl,
  contentOwner,
  diagramOwner,
  initProject,
  kitSkills,
  listFiles,
  mirrorFolder,
  mirrorProject,
  ownership,
  parseArguments,
  parseConfig,
  pullProject,
  slugProblem,
  starterContent,
  syncTitle,
} from './project-docs.mjs';

const site = join(import.meta.dir, '..');
const sha = 'a'.repeat(40);

let root: string;
let project: string;
let checkout: string;

const put = (base: string, files: Record<string, string>) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, file)), { recursive: true });
    writeFileSync(join(base, file), text);
  }
};
const text = (file: string) => readFileSync(file, 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'project-docs-test-'));
  project = join(root, 'project');
  checkout = join(root, 'site');
  mkdirSync(project);
  mkdirSync(checkout);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('the config (ADR-0050 decision 1)', () => {
  test('a slug and an optional repository id are read', () => {
    expect(parseConfig('{"slug":"lodestar"}')).toEqual({ slug: 'lodestar' });
    expect(parseConfig('{"slug":"acme","repository":"backend"}')).toEqual({ slug: 'acme', repository: 'backend' });
  });

  test('a bad, reserved or missing slug is refused, and so is this site', () => {
    expect(slugProblem('lodestar')).toBeNull();
    for (const slug of ['Lodestar', '../etc', 'a/b', '', '-x', undefined, 7]) {
      expect(slugProblem(slug)).toContain('lowercase');
    }
    for (const slug of ['diagrams', 'api', '_next', 'docs']) {
      expect(slugProblem(slug) ?? '').toMatch(/reserved|lowercase/);
    }
    expect(() => parseConfig('{"slug":"docs"}')).toThrow('reserved');
    expect(() => parseConfig('{}')).toThrow('lowercase');
    expect(() => parseConfig('not json')).toThrow('not valid JSON');
  });

  test('a bad or reserved repository id is refused', () => {
    for (const repository of ['dev', 'latest', 'adr', 'Back End', '../x']) {
      expect(() => parseConfig(JSON.stringify({ slug: 'acme', repository }))).toThrow('repository id');
    }
  });
});

describe('who mirrors what (ADR-0024 decision 4)', () => {
  const ids = ['frontend', 'backend', 'api'];

  test('a content path belongs to the repository whose folder it is in', () => {
    expect(contentOwner('user-guide/frontend/install.mdx', ids)).toBe('frontend');
    expect(contentOwner('user-guide/dev/backend/install.mdx', ids)).toBe('backend');
    expect(contentOwner('maintainer-guide/api/index.mdx', ids)).toBe('api');
    expect(contentOwner('user-guide/frontend/api/index.mdx', ids)).toBe('frontend');
    expect(contentOwner('maintainer-guide/architecture.mdx', ids)).toBeNull();
    expect(contentOwner('maintainer-guide/adr/api/x.mdx', ids)).toBeNull();
    expect(contentOwner('meta.json', ids)).toBeNull();
    expect(contentOwner('frontend/x.mdx', ids)).toBeNull();
  });

  test('a diagram belongs to the longest id that prefixes it', () => {
    expect(diagramOwner('api-flow.html', ['api', 'api-v2'])).toBe('api');
    expect(diagramOwner('api-v2-flow.html', ['api', 'api-v2'])).toBe('api-v2');
    expect(diagramOwner('system.html', ids)).toBeNull();
  });

  test('one repository owns everything, the primary all but the others, another only its own', () => {
    const all = ownership({});
    expect(all.content('meta.json') && all.diagrams('x.html')).toBe(true);

    const primary = ownership({ repository: 'frontend', primary: true, repositoryIds: ids });
    expect(primary.content('meta.json')).toBe(true);
    expect(primary.content('user-guide/frontend/a.mdx')).toBe(true);
    expect(primary.content('user-guide/backend/a.mdx')).toBe(false);
    expect(primary.diagrams('system.html')).toBe(true);
    expect(primary.diagrams('api-flow.html')).toBe(false);

    const other = ownership({ repository: 'backend' });
    expect(other.content('user-guide/backend/a.mdx')).toBe(true);
    expect(other.content('meta.json')).toBe(false);
    expect(other.content('user-guide/frontend/a.mdx')).toBe(false);
    expect(other.diagrams('backend-flow.json')).toBe(true);
    expect(other.diagrams('system.json')).toBe(false);
  });
});

describe('the mirror (ADR-0050 decisions 2 and 3)', () => {
  test('it copies what differs, removes what is gone and leaves no empty folder', () => {
    put(join(root, 'from'), { 'a.mdx': 'one', 'guide/b.mdx': 'two' });
    put(join(root, 'to'), { 'a.mdx': 'old', 'gone/c.mdx': 'three', 'guide/b.mdx': 'two' });
    const result = mirrorFolder(join(root, 'from'), join(root, 'to'));
    expect(result).toEqual({ written: ['a.mdx'], removed: ['gone/c.mdx'] });
    expect(listFiles(join(root, 'to'))).toEqual(['a.mdx', 'guide/b.mdx']);
    expect(existsSync(join(root, 'to', 'gone'))).toBe(false);
  });

  test('a file nobody owns is neither copied nor removed', () => {
    put(join(root, 'from'), { 'mine.mdx': 'new', 'theirs.mdx': 'ignored' });
    put(join(root, 'to'), { 'kept.mdx': 'theirs' });
    mirrorFolder(join(root, 'from'), join(root, 'to'), (file: string) => file.startsWith('mine'));
    expect(listFiles(join(root, 'to'))).toEqual(['kept.mdx', 'mine.mdx']);
  });

  test('a symbolic link is refused', () => {
    put(join(root, 'from'), { 'a.mdx': 'one' });
    symlinkSync('/etc/hosts', join(root, 'from', 'hosts.mdx'));
    expect(() => mirrorFolder(join(root, 'from'), join(root, 'to'))).toThrow('symbolic link');
  });

  test('a project lands in its slug folders and nowhere else', () => {
    put(project, {
      'docs/nepal-dev.json': '{"slug":"lodestar"}',
      'docs/AGENTS.md': 'the guide',
      'docs/.agent-skills/x/SKILL.md': 'a skill',
      'docs/content/meta.json': '{}',
      'docs/content/index.mdx': 'overview',
      'docs/diagrams/flow.json': '{}',
      'docs/diagrams/flow.html': '<html>',
    });
    put(checkout, { 'content/other/index.mdx': 'theirs', 'content/lodestar/stale.mdx': 'old', 'src/app.ts': 'code' });
    mirrorProject(project, checkout);
    expect(listFiles(checkout)).toEqual(['content/lodestar/index.mdx', 'content/lodestar/meta.json', 'content/other/index.mdx', 'diagrams/lodestar/flow.html', 'diagrams/lodestar/flow.json', 'src/app.ts']);
  });

  test('a project without a config, without pages or with a bad slug is refused', () => {
    expect(() => mirrorProject(project, checkout)).toThrow('project:init');
    put(project, { 'docs/nepal-dev.json': '{"slug":"lodestar"}' });
    expect(() => mirrorProject(project, checkout)).toThrow('nothing to publish');
    put(project, { 'docs/nepal-dev.json': '{"slug":"../../src"}', 'docs/content/index.mdx': 'x' });
    expect(() => mirrorProject(project, checkout)).toThrow('lowercase');
    expect(existsSync(join(checkout, 'src'))).toBe(false);
  });

  test('a repository that is not the primary mirrors only its own folders', () => {
    put(project, {
      'docs/nepal-dev.json': '{"slug":"acme","repository":"backend"}',
      'docs/content/index.mdx': 'not mine to write',
      'docs/content/maintainer-guide/backend/index.mdx': 'mine',
      'docs/diagrams/backend-flow.json': '{}',
      'docs/diagrams/system.json': '{}',
    });
    put(checkout, { 'content/acme/index.mdx': 'the primary wrote this', 'content/acme/maintainer-guide/backend/old.mdx': 'old', 'content/acme/maintainer-guide/frontend/index.mdx': 'theirs' });
    mirrorProject(project, checkout);
    expect(text(join(checkout, 'content/acme/index.mdx'))).toBe('the primary wrote this');
    expect(listFiles(join(checkout, 'content/acme/maintainer-guide'))).toEqual(['backend/index.mdx', 'frontend/index.mdx']);
    expect(listFiles(join(checkout, 'diagrams/acme'))).toEqual(['backend-flow.json']);
  });

  test('the primary mirrors everything but the other repositories\' folders', () => {
    const catalog = { catalog: { repositories: [{ id: 'frontend', primary: true }, { id: 'backend' }] } };
    put(project, {
      'docs/nepal-dev.json': '{"slug":"acme","repository":"frontend"}',
      'docs/content/meta.json': JSON.stringify(catalog),
      'docs/content/user-guide/frontend/index.mdx': 'mine',
    });
    put(checkout, { 'content/acme/user-guide/backend/index.mdx': 'theirs', 'content/acme/stale.mdx': 'old' });
    mirrorProject(project, checkout);
    expect(listFiles(join(checkout, 'content/acme'))).toEqual(['meta.json', 'user-guide/backend/index.mdx', 'user-guide/frontend/index.mdx']);
  });
});

describe('pull (ADR-0050 decision 7)', () => {
  beforeEach(() => {
    put(checkout, { 'content/lodestar/meta.json': '{}', 'content/lodestar/index.mdx': 'published', 'diagrams/lodestar/flow.html': '<html>' });
  });

  test('it brings the published pages home and writes the config', () => {
    pullProject(project, checkout, { slug: 'lodestar' });
    expect(listFiles(join(project, 'docs'))).toEqual(['content/index.mdx', 'content/meta.json', 'diagrams/flow.html', 'nepal-dev.json']);
    expect(parseConfig(text(join(project, 'docs/nepal-dev.json')))).toEqual({ slug: 'lodestar' });
  });

  test('it refuses to replace pages that differ, unless forced', () => {
    put(project, { 'docs/content/index.mdx': 'my unpublished edit' });
    expect(() => pullProject(project, checkout, { slug: 'lodestar' })).toThrow('--force');
    expect(text(join(project, 'docs/content/index.mdx'))).toBe('my unpublished edit');
    pullProject(project, checkout, { slug: 'lodestar', force: true });
    expect(text(join(project, 'docs/content/index.mdx'))).toBe('published');
  });

  test('a slug with nothing published, or no slug, is refused', () => {
    expect(() => pullProject(project, checkout, { slug: 'unknown' })).toThrow('nothing to bring home');
    expect(() => pullProject(project, checkout, {})).toThrow('lowercase');
  });
});

describe('init (ADR-0050 decisions 7 and 8)', () => {
  test('it writes the guide, the skills, the config, the workflow and first pages', () => {
    const result = initProject(project, site, { slug: 'lodestar', kind: 'package', ecosystem: 'npm', ref: sha });
    expect(result.written).toContain('docs/AGENTS.md');
    for (const skill of kitSkills) {
      expect(result.written).toContain(`docs/.agent-skills/${skill}/SKILL.md`);
    }
    expect(JSON.parse(text(join(project, 'docs/content/meta.json'))).catalog).toEqual({ kind: 'package', ecosystem: 'npm', visibility: 'public', featured: false });
    expect(existsSync(join(project, 'docs/content/user-guide/dev/meta.json'))).toBe(true);
    const workflow = text(join(project, '.github/workflows/nepal-dev-docs.yml'));
    expect(workflow).toContain(`project-docs-check@${sha}`);
    expect(workflow).toContain('NEPAL_DEV_DOCS_APP_KEY');
    expect(workflow).not.toContain('__');
    expect(result.block).toContain('docs/AGENTS.md');
  });

  test('the copied guide has no relative link left', () => {
    initProject(project, site, { slug: 'lodestar', kind: 'project', ref: sha });
    for (const file of ['docs/AGENTS.md', ...kitSkills.map((skill) => `docs/.agent-skills/${skill}/SKILL.md`)]) {
      expect(text(join(project, file)).match(/\]\((?!https?:|#)[^)]*\)/g) ?? []).toEqual([]);
    }
  });

  test('run again, it refreshes the kit and leaves the pages and the config alone', () => {
    initProject(project, site, { slug: 'lodestar', kind: 'project', ref: sha });
    put(project, { 'docs/content/index.mdx': 'my page', 'docs/AGENTS.md': 'stale' });
    const result = initProject(project, site, { ref: sha, fork: 'someone/docs.nepal-dev.com', branch: 'trunk' });
    expect(result.slug).toBe('lodestar');
    expect(text(join(project, 'docs/content/index.mdx'))).toBe('my page');
    expect(text(join(project, 'docs/AGENTS.md'))).not.toBe('stale');
    const workflow = text(join(project, '.github/workflows/nepal-dev-docs.yml'));
    expect(workflow).toContain('fork: someone/docs.nepal-dev.com');
    expect(workflow).toContain('branches: [trunk]');
    expect(workflow).toContain('NEPAL_DEV_DOCS_DEPLOY_KEY');
  });

  test('a missing slug, kind, ecosystem or commit, and a bad fork, are refused', () => {
    expect(() => initProject(project, site, { ref: sha })).toThrow('lowercase');
    expect(() => initProject(project, site, { slug: 'lodestar', ref: 'main' })).toThrow('full commit SHA');
    expect(() => initProject(project, site, { slug: 'lodestar', ref: sha, fork: 'not a fork' })).toThrow('--fork');
    expect(() => initProject(project, site, { slug: 'lodestar', ref: sha })).toThrow('--kind');
    expect(() => initProject(project, site, { slug: 'lodestar', kind: 'package', ref: sha })).toThrow('--ecosystem');
  });

  test('a project starts unversioned and a package with a dev line', () => {
    expect(Object.keys(starterContent({ slug: 'acme', kind: 'project' }))).toContain('user-guide/getting-started.mdx');
    expect(Object.keys(starterContent({ slug: 'lodestar', kind: 'package', ecosystem: 'npm' }))).toContain('user-guide/dev/getting-started.mdx');
  });
});

describe('the sync\'s words and its token (ADR-0050 decision 5)', () => {
  test('links in a copied file point at this repository', () => {
    expect(absoluteLinks('[a](content/docs/x.mdx) [b](../../LICENSE) [c](https://x.dev) [d](#top) [e](./adr/)', '.agent-skills/s/SKILL.md')).toBe(
      '[a](https://github.com/nepal-dev-com/docs.nepal-dev.com/blob/main/.agent-skills/s/content/docs/x.mdx) [b](https://github.com/nepal-dev-com/docs.nepal-dev.com/blob/main/LICENSE) [c](https://x.dev) [d](#top) [e](https://github.com/nepal-dev-com/docs.nepal-dev.com/tree/main/.agent-skills/s/adr)',
    );
    expect(absoluteLinks('[a](AGENTS.md#3-rules)', 'PROJECT_AGENTS.md')).toBe('[a](https://github.com/nepal-dev-com/docs.nepal-dev.com/blob/main/AGENTS.md#3-rules)');
    expect(absoluteLinks('[out](../../../elsewhere.md)', 'PROJECT_AGENTS.md')).toBe('[out](../../../elsewhere.md)');
  });

  test('the pull request link and title name the fork, the slug and the commit', () => {
    expect(compareUrl('someone/verse-docs', 'lodestar')).toBe('https://github.com/nepal-dev-com/docs.nepal-dev.com/compare/main...someone:verse-docs:sync/lodestar?expand=1');
    expect(syncTitle('lodestar', 'example/lodestar', 'abcdef0123456789')).toBe('docs(lodestar): sync from example/lodestar@abcdef0');
  });

  test('the App token request is signed with the key and lives ten minutes at most', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = appJwt(4242, privateKey.export({ type: 'pkcs8', format: 'pem' }), 1_000_000);
    const [header, payload, signature] = jwt.split('.');
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toEqual({ iat: 999_940, exp: 1_000_540, iss: '4242' });
    expect(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, signature, 'base64url')).toBe(true);
  });

  test('arguments are read as positionals, values and flags', () => {
    expect(parseArguments(['pull', '../lodestar', '--slug', 'lodestar', '--force'])).toEqual({ positional: ['pull', '../lodestar'], options: { slug: 'lodestar', force: true } });
  });
});

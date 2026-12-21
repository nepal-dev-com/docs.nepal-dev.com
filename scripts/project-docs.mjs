#!/usr/bin/env node
// Plain JavaScript with no dependency: a project's CI runs this on whatever Node its runner has (ADR-0050 decision 3).
import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const docsRepository = 'nepal-dev-com/docs.nepal-dev.com';
export const configFile = 'docs/nepal-dev.json';
export const kitSkills = ['nepal-dev-project-layout', 'nepal-dev-project-pages', 'nepal-dev-project-versions', 'nepal-dev-diagrams'];

// The catalogue's own rule and list (src/lib/catalog-plugin.ts); `docs` is this site (ADR-0050 decision 2).
const slugPattern = /^[a-z0-9][a-z0-9-]*$/;
const reservedSlugs = new Set(['api', 'auth', 'callback', 'sign-in', 'sign-out', 'og', 'apple-icon', 'search', 'static', 'assets', 'public', 'diagrams', '_next', 'docs']);
const reservedRepositoryIds = new Set(['dev', 'latest', 'adr']);
const tracks = ['user-guide', 'maintainer-guide'];

/** A message for the person at the terminal, printed without a stack. */
export class ProjectDocsError extends Error {}

const fail = (message) => {
  throw new ProjectDocsError(message);
};

/** Why a slug cannot be mirrored, or `null`. */
export function slugProblem(slug) {
  if (typeof slug !== 'string' || !slugPattern.test(slug)) {
    return `the slug "${slug}" must be lowercase letters, digits and hyphens`;
  }
  if (reservedSlugs.has(slug)) {
    return `the slug "${slug}" is reserved for the site`;
  }
  return null;
}

/** `docs/nepal-dev.json`, checked: `{ slug, repository? }`. */
export function parseConfig(text) {
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    fail(`${configFile} is not valid JSON`);
  }
  const problem = slugProblem(config?.slug);
  if (problem) {
    fail(`${configFile}: ${problem}`);
  }
  const { slug, repository } = config;
  if (repository !== undefined && (typeof repository !== 'string' || !slugPattern.test(repository) || reservedRepositoryIds.has(repository))) {
    fail(`${configFile}: the repository id "${repository}" must be lowercase letters, digits and hyphens, and not dev, latest or adr`);
  }
  return repository === undefined ? { slug } : { slug, repository };
}

/** The repository whose folder a content path sits in, among `ids`, or `null` (ADR-0024 decision 2). */
export function contentOwner(relative, ids) {
  const [track, first, second] = relative.split('/');
  if (!tracks.includes(track)) {
    return null;
  }
  if (ids.includes(first)) {
    return first;
  }
  return track === 'user-guide' && ids.includes(second) ? second : null;
}

/** The repository a diagram file belongs to by its `<id>-` prefix, or `null`; the longest id wins. */
export function diagramOwner(relative, ids) {
  const matches = ids.filter((id) => relative.startsWith(`${id}-`));
  return matches.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * Which files of the two folders one repository mirrors (ADR-0024 decision 4).
 * No `repository`: everything. The primary: everything outside the other repositories' folders.
 * Any other: its own folders and its `<id>-*` diagrams.
 * @param {{ repository?: string, primary?: boolean, repositoryIds?: string[] }} role
 */
export function ownership({ repository, primary = false, repositoryIds = [] }) {
  if (!repository) {
    return { content: () => true, diagrams: () => true };
  }
  if (primary) {
    const others = repositoryIds.filter((id) => id !== repository);
    return {
      content: (relative) => contentOwner(relative, others) === null,
      diagrams: (relative) => diagramOwner(relative, others) === null,
    };
  }
  return {
    content: (relative) => contentOwner(relative, [repository]) === repository,
    diagrams: (relative) => diagramOwner(relative, [repository]) === repository,
  };
}

/** Every file under `dir`, as sorted `/`-separated relative paths. A symbolic link is refused: it could point outside the folder. */
export function listFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const files = [];
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        fail(`${path.join(dir, relative)} is a symbolic link; a mirrored folder holds files only`);
      }
      if (entry.isDirectory()) {
        walk(path.join(current, entry.name), relative);
      } else if (entry.name !== '.DS_Store') {
        files.push(relative);
      }
    }
  };
  walk(dir, '');
  return files.sort();
}

function removeEmptyFolders(dir) {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      removeEmptyFolders(path.join(dir, entry.name));
    }
  }
  if (fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
  }
}

/**
 * Makes the owned files of `to` equal those of `from`: copies what differs, removes what `from` no longer has.
 * @param {string} from
 * @param {string} to
 * @param {(file: string) => boolean} [owns]
 */
export function mirrorFolder(from, to, owns = () => true) {
  const source = listFiles(from).filter(owns);
  const wanted = new Set(source);
  const written = [];
  const removed = [];
  for (const relative of source) {
    const target = path.join(to, relative);
    const bytes = fs.readFileSync(path.join(from, relative));
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
      written.push(relative);
    }
  }
  for (const relative of listFiles(to).filter(owns)) {
    if (!wanted.has(relative)) {
      fs.rmSync(path.join(to, relative));
      removed.push(relative);
    }
  }
  removeEmptyFolders(to);
  return { written, removed };
}

export function readConfig(project) {
  const file = path.join(project, configFile);
  if (!fs.existsSync(file)) {
    fail(`${file} does not exist; run "bun run project:init" for this project first`);
  }
  return parseConfig(fs.readFileSync(file, 'utf8'));
}

/** Who a repository is in its project, read from the catalogue in `content`'s root `meta.json`. */
export function repositoryRole(config, content) {
  if (!config.repository) {
    return {};
  }
  const file = path.join(content, 'meta.json');
  let repositories = [];
  if (fs.existsSync(file)) {
    try {
      repositories = JSON.parse(fs.readFileSync(file, 'utf8'))?.catalog?.repositories ?? [];
    } catch {
      fail(`${file} is not valid JSON`);
    }
  }
  const own = repositories.find((entry) => entry?.id === config.repository);
  return { repository: config.repository, primary: own?.primary === true, repositoryIds: repositories.map((entry) => entry?.id).filter(Boolean) };
}

const projectFolders = (project) => ({ content: path.join(project, 'docs', 'content'), diagrams: path.join(project, 'docs', 'diagrams') });
const siteFolders = (site, slug) => ({ content: path.join(site, 'content', slug), diagrams: path.join(site, 'diagrams', slug) });

/** A project's `docs/content` and `docs/diagrams` into a checkout of this site, inside the slug's two folders only. */
export function mirrorProject(project, site) {
  const config = readConfig(project);
  const from = projectFolders(project);
  if (!fs.existsSync(from.content)) {
    fail(`${from.content} does not exist; there is nothing to publish`);
  }
  const to = siteFolders(site, config.slug);
  const owns = ownership(repositoryRole(config, from.content));
  return {
    slug: config.slug,
    content: mirrorFolder(from.content, to.content, owns.content),
    diagrams: mirrorFolder(from.diagrams, to.diagrams, owns.diagrams),
  };
}

/**
 * The published pages of a slug, from a checkout of this site into a project's `docs/` (ADR-0050 decision 7).
 * @param {string} project
 * @param {string} site
 * @param {{ slug?: string, repository?: string, force?: boolean }} [options]
 */
export function pullProject(project, site, { slug, repository, force = false } = {}) {
  const file = path.join(project, configFile);
  const config = fs.existsSync(file) ? readConfig(project) : parseConfig(JSON.stringify({ slug, repository }));
  const from = siteFolders(site, config.slug);
  if (!fs.existsSync(from.content)) {
    fail(`content/${config.slug}/ does not exist in ${site}; there is nothing to bring home`);
  }
  const to = projectFolders(project);
  const owns = ownership(repositoryRole(config, from.content));
  if (!force) {
    const published = new Set(listFiles(from.content).filter(owns.content));
    const differs = listFiles(to.content)
      .filter(owns.content)
      .filter((relative) => !published.has(relative) || !fs.readFileSync(path.join(to.content, relative)).equals(fs.readFileSync(path.join(from.content, relative))));
    if (differs.length > 0) {
      fail(`docs/content/ already holds pages that differ from the published ones (${differs.slice(0, 3).join(', ')}${differs.length > 3 ? ', …' : ''}); pass --force to replace them`);
    }
  }
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  }
  return {
    slug: config.slug,
    content: mirrorFolder(from.content, to.content, owns.content),
    diagrams: mirrorFolder(from.diagrams, to.diagrams, owns.diagrams),
  };
}

/** A copied guide's relative links, pointed at this repository on GitHub: they would be broken in a project. */
export function absoluteLinks(text, file, ref = 'main') {
  return text.replace(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g, (whole, target) => {
    const [link, hash = ''] = target.split('#');
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), link));
    if (resolved.startsWith('..')) {
      return whole;
    }
    const kind = link.endsWith('/') ? 'tree' : 'blob';
    return `](https://github.com/${docsRepository}/${kind}/${ref}/${resolved.replace(/\/$/, '')}${hash ? `#${hash}` : ''})`;
  });
}

const starterMeta = ({ slug, kind, ecosystem, repository }) => ({
  title: slug,
  description: 'Replace this with one or two plain sentences saying what it is.',
  catalog: { kind, ...(ecosystem ? { ecosystem } : {}), visibility: 'public', ...(repository ? { repository } : {}), featured: false },
});

const starterPage = (title, body) => `---\ntitle: ${title}\ndescription: Replace this with one or two plain sentences, about 160 characters at most, saying what the page is for.\n---\n\n${body}\n`;

/**
 * The first pages of a project that has none: the smallest folder the site's build accepts.
 * @param {{ slug: string, kind: string, ecosystem?: string, repository?: string }} entry
 */
export function starterContent({ slug, kind, ecosystem, repository }) {
  const files = {
    'meta.json': `${JSON.stringify(starterMeta({ slug, kind, ecosystem, repository }), null, 2)}\n`,
    'index.mdx': starterPage(slug, 'What it is, who it is for and where to go next.'),
    'maintainer-guide/meta.json': `${JSON.stringify({ title: 'Maintainer guide' }, null, 2)}\n`,
    'maintainer-guide/index.mdx': starterPage('Maintainer guide', 'How this is built, tested and released.'),
    'user-guide/meta.json': `${JSON.stringify({ title: 'User guide' }, null, 2)}\n`,
  };
  if (kind === 'package') {
    files['user-guide/dev/meta.json'] = `${JSON.stringify({ title: 'dev', version: '0.0.0-dev', channel: 'dev' }, null, 2)}\n`;
    files['user-guide/dev/getting-started.mdx'] = starterPage('Getting started', 'The install command and the smallest working example, read from the code.');
  } else {
    files['user-guide/getting-started.mdx'] = starterPage('Getting started', 'How to start using it.');
  }
  return files;
}

/** Writes or refreshes the kit in a project: the guide, the skills, the config and the workflow; pages only when there are none. */
export function initProject(project, site, options = {}) {
  const { ref, fork, branch = 'main', kind, ecosystem, repositoryUrl } = options;
  const file = path.join(project, configFile);
  const config = fs.existsSync(file) ? readConfig(project) : parseConfig(JSON.stringify({ slug: options.slug, repository: options.repository }));
  if (!ref || !/^[0-9a-f]{40}$/.test(ref)) {
    fail('the actions are pinned to a full commit SHA of this repository; pass --ref <sha>');
  }
  if (fork !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(fork)) {
    fail(`--fork takes owner/repository, not "${fork}"`);
  }
  const written = [];
  const write = (relative, text) => {
    const target = path.join(project, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    written.push(relative);
  };
  const read = (relative) => fs.readFileSync(path.join(site, relative), 'utf8');

  if (!fs.existsSync(file)) {
    write(configFile, `${JSON.stringify(config, null, 2)}\n`);
  }
  write('docs/AGENTS.md', absoluteLinks(read('PROJECT_AGENTS.md'), 'PROJECT_AGENTS.md'));
  for (const skill of kitSkills) {
    const source = `.agent-skills/${skill}/SKILL.md`;
    write(`docs/.agent-skills/${skill}/SKILL.md`, absoluteLinks(read(source), source));
  }
  const template = read(`project-kit/${fork ? 'workflow-fork.yml' : 'workflow-app.yml'}`);
  write(
    '.github/workflows/nepal-dev-docs.yml',
    template
      .replaceAll('__REF__', ref)
      .replaceAll('__BRANCH__', branch)
      .replaceAll('__FORK__', fork ?? ''),
  );

  const content = projectFolders(project).content;
  if (listFiles(content).length === 0 && !config.repository) {
    if (kind !== 'package' && kind !== 'project') {
      fail('docs/content/ is empty; pass --kind package or --kind project to start it');
    }
    if (kind === 'package' && !['npm', 'composer', 'pypi', 'go', 'cargo', 'other'].includes(ecosystem)) {
      fail('a package needs --ecosystem npm, composer, pypi, go, cargo or other');
    }
    for (const [relative, text] of Object.entries(starterContent({ slug: config.slug, kind, ecosystem, repository: repositoryUrl }))) {
      write(`docs/content/${relative}`, text);
    }
  }
  return { slug: config.slug, written, block: read('project-kit/agents-block.md') };
}

/** Where a person opens the pull request for a branch pushed to a fork. */
export function compareUrl(fork, slug) {
  const [owner, repository] = fork.split('/');
  return `https://github.com/${docsRepository}/compare/main...${owner}:${repository}:sync/${slug}?expand=1`;
}

export const syncTitle = (slug, source, sha) => `docs(${slug}): sync from ${source}@${sha.slice(0, 7)}`;

export const syncBody = (slug, source, sha) =>
  [
    `Mirrors \`docs/content/\` and \`docs/diagrams/\` of [${source}](https://github.com/${source}) at ${sha} into \`content/${slug}/\` and \`diagrams/${slug}/\` (ADR-0050).`,
    '',
    'Opened by the project docs sync. Merging publishes these pages.',
  ].join('\n');

const base64url = (value) => Buffer.from(value).toString('base64url');

/** A GitHub App's short-lived JWT, signed with its private key. */
export function appJwt(appId, privateKey, now = Math.floor(Date.now() / 1000)) {
  const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) }))}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url')}`;
}

async function github(method, url, token, body) {
  const response = await fetch(`https://api.github.com${url}`, {
    method,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'nepal-dev-verse-project-docs' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    // The status only: a response body can echo what was sent.
    fail(`GitHub answered ${response.status} to ${method} ${url}`);
  }
  return response.json();
}

async function installationToken(appId, privateKey) {
  const jwt = appJwt(appId, privateKey);
  const installation = await github('GET', `/repos/${docsRepository}/installation`, jwt);
  const [, repository] = docsRepository.split('/');
  const { token } = await github('POST', `/app/installations/${installation.id}/access_tokens`, jwt, {
    repositories: [repository],
    permissions: { contents: 'write', pull_requests: 'write' },
  });
  console.log(`::add-mask::${token}`);
  return token;
}

const git = (cwd, args, env = {}) => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] }).toString();

/** In a project's CI: mirrors `docs/` onto this site's `main`, pushes `sync/<slug>` and opens the pull request, or links to it. */
async function syncProject(project, env) {
  const event = env.GITHUB_EVENT_PATH && fs.existsSync(env.GITHUB_EVENT_PATH) ? JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
  if (event.repository?.private === true) {
    fail('this repository is private; a private project publishes nothing here (ADR-0010 decision 4)');
  }
  const { NEPAL_DEV_DOCS_APP_ID: appId, NEPAL_DEV_DOCS_APP_KEY: appKey, NEPAL_DEV_DOCS_FORK: fork, NEPAL_DEV_DOCS_DEPLOY_KEY: deployKey } = env;
  const viaApp = Boolean(appId && appKey);
  if (!viaApp && !(fork && deployKey)) {
    fail('the sync needs either app-id and app-key, or fork and deploy-key');
  }
  const config = readConfig(project);
  const source = env.GITHUB_REPOSITORY ?? 'a project';
  const sha = env.GITHUB_SHA ?? '0000000';
  const branch = `sync/${config.slug}`;
  const work = fs.mkdtempSync(path.join(env.RUNNER_TEMP ?? os.tmpdir(), 'nepal-dev-docs-'));

  // A fork may not hold main's latest commit yet, and a shallow clone cannot send the history it lacks.
  git(work, ['clone', ...(viaApp ? ['--depth', '1'] : []), '--branch', 'main', `https://github.com/${docsRepository}.git`, '.']);
  git(work, ['checkout', '-B', branch]);
  const result = mirrorProject(project, work);
  git(work, ['add', '--all', '--', 'content', 'diagrams']);
  const staged = git(work, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
  if (staged.length === 0) {
    console.log(`content/${config.slug}/ already matches; nothing to sync.`);
    return;
  }
  const outside = staged.filter((file) => !file.startsWith(`content/${config.slug}/`) && !file.startsWith(`diagrams/${config.slug}/`));
  if (outside.length > 0) {
    fail(`a sync changes its own two folders only, not ${outside[0]}`);
  }
  git(work, ['-c', 'user.name=nepal-dev-verse-sync', '-c', 'user.email=nepal-dev-verse-sync@users.noreply.github.com', 'commit', '--quiet', '-m', syncTitle(config.slug, source, sha)]);
  console.log(`${result.content.written.length + result.diagrams.written.length} written, ${result.content.removed.length + result.diagrams.removed.length} removed.`);

  const summary = (text) => (env.GITHUB_STEP_SUMMARY ? fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`) : console.log(text));

  if (viaApp) {
    const token = await installationToken(appId, appKey);
    // The token goes in a header, never in the remote's address, so git cannot print it.
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    console.log(`::add-mask::${basic}`);
    const header = `AUTHORIZATION: basic ${basic}`;
    git(work, ['-c', `http.https://github.com/.extraheader=${header}`, 'push', '--force', `https://github.com/${docsRepository}.git`, `HEAD:refs/heads/${branch}`]);
    const [owner] = docsRepository.split('/');
    const open = await github('GET', `/repos/${docsRepository}/pulls?state=open&base=main&head=${owner}:${encodeURIComponent(branch)}`, token);
    const pull = open[0] ?? (await github('POST', `/repos/${docsRepository}/pulls`, token, { title: syncTitle(config.slug, source, sha), head: branch, base: 'main', body: syncBody(config.slug, source, sha) }));
    summary(`Docs sync: [pull request #${pull.number}](${pull.html_url}) ${open[0] ? 'updated' : 'opened'}.`);
    return;
  }

  const keyFile = path.join(work, '..', `${path.basename(work)}.key`);
  fs.writeFileSync(keyFile, deployKey.endsWith('\n') ? deployKey : `${deployKey}\n`, { mode: 0o600 });
  try {
    git(work, ['push', '--force', `git@github.com:${fork}.git`, `HEAD:refs/heads/${branch}`], {
      GIT_SSH_COMMAND: `ssh -i "${keyFile}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`,
    });
  } finally {
    fs.rmSync(keyFile, { force: true });
  }
  summary(`Docs sync: branch \`${branch}\` pushed to ${fork}. [Open or view the pull request](${compareUrl(fork, config.slug)}).`);
}

function previewProject(project, site, once) {
  const run = () => {
    try {
      const result = mirrorProject(project, site);
      const changed = result.content.written.length + result.content.removed.length + result.diagrams.written.length + result.diagrams.removed.length;
      console.log(`${new Date().toLocaleTimeString()}  ${result.slug}: ${changed} file${changed === 1 ? '' : 's'} changed`);
    } catch (error) {
      console.error(error instanceof ProjectDocsError ? error.message : error);
    }
  };
  run();
  if (once) {
    return;
  }
  let timer;
  fs.watch(path.join(project, 'docs'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(run, 150);
  });
  console.log(`Watching ${path.join(project, 'docs')}. Run "bun run dev" in another terminal, then open http://localhost:3000/${readConfig(project).slug}`);
}

/** `--name value` and `--flag` pairs after the positional arguments. */
export function parseArguments(argv) {
  const positional = [];
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value.startsWith('--')) {
      const next = argv[index + 1];
      options[value.slice(2)] = next === undefined || next.startsWith('--') ? true : argv[++index];
    } else {
      positional.push(value);
    }
  }
  return { positional, options };
}

const usage = `Usage, from a clone of ${docsRepository}:
  bun run project:init <project> [--slug <slug>] [--kind package|project] [--ecosystem <name>]
                                 [--repository-url <https url>] [--repository <id>] [--fork <owner/repo>]
                                 [--branch <default branch>] [--ref <commit sha>]
  bun run project:pull <project> [--slug <slug>] [--repository <id>] [--force]
  bun run project:preview <project> [--once]`;

async function main(argv) {
  const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { positional, options } = parseArguments(argv);
  const [command, target] = positional;
  if (!command || !target) {
    fail(usage);
  }
  const project = path.resolve(target);
  if (!fs.existsSync(project)) {
    fail(`${project} does not exist`);
  }
  if (command === 'mirror') {
    const into = typeof options.into === 'string' ? path.resolve(options.into) : site;
    const result = mirrorProject(project, into);
    console.log(`${result.slug}: mirrored into ${into}`);
  } else if (command === 'sync') {
    await syncProject(project, process.env);
  } else if (command === 'init') {
    const ref = typeof options.ref === 'string' ? options.ref : git(site, ['rev-parse', 'HEAD']).trim();
    const result = initProject(project, site, {
      slug: options.slug,
      repository: options.repository,
      kind: options.kind,
      ecosystem: options.ecosystem,
      repositoryUrl: options['repository-url'],
      fork: options.fork,
      branch: typeof options.branch === 'string' ? options.branch : undefined,
      ref,
    });
    console.log(`${result.slug}: wrote\n${result.written.map((file) => `  ${file}`).join('\n')}`);
    console.log(`\nThe workflow names this repository's actions at ${ref}. That commit must be on ${docsRepository}'s main.`);
    console.log(`\nAdd this to the project's AGENTS.md or CLAUDE.md:\n\n${result.block}`);
  } else if (command === 'pull') {
    const result = pullProject(project, site, { slug: options.slug, repository: options.repository, force: options.force === true });
    console.log(`${result.slug}: ${result.content.written.length + result.diagrams.written.length} files brought into ${path.join(project, 'docs')}`);
  } else if (command === 'preview') {
    previewProject(project, site, options.once === true);
  } else {
    fail(usage);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof ProjectDocsError ? error.message : error);
    process.exit(1);
  });
}

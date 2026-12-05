import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkedRepository, ciProblems, dependabotProblems, workflowProblems } from './github-automation';

const root = join(import.meta.dir, '..', '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

const sha = 'a'.repeat(40);
const workflow = `name: CI

on:
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  verify:
    runs-on: ubuntu-24.04
    if: github.repository == 'nepal-dev-com/docs.nepal-dev.com'
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@${sha} # v1.0.0
        with:
          persist-credentials: false
      # Never \`bun run build\`.
      - run: bunx next build
`;

const guard = "    if: github.repository == 'nepal-dev-com/docs.nepal-dev.com'\n";
const setup = `    runs-on: ubuntu-24.04
${guard}    timeout-minutes: 10
    steps:
      - uses: actions/checkout@${sha} # v1.0.0
        with:
          persist-credentials: false
      - run: bun install --frozen-lockfile
`;
const ci = `name: CI

# Not on a push.
on:
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  test:
${setup}      - run: bun run test

  quality:
${setup}      - run: bun run types:check
      - run: bunx next build

  dependency-review:
    runs-on: ubuntu-24.04
${guard}    timeout-minutes: 10
    steps:
      - uses: actions/dependency-review-action@${sha} # v1.0.0
`;

const dependabot = `version: 2

updates:
  - package-ecosystem: bun
    directory: /
    schedule:
      interval: weekly
    cooldown:
      default-days: 7
    groups:
      all:
        patterns: ['*']

  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    cooldown:
      default-days: 7
    groups:
      all:
        patterns: ['*']
`;

describe('the workflows (ADR-0047 decisions 1 to 5, ADR-0049)', () => {
  test('the repository has ci.yml and codeql.yml, and neither has a problem', () => {
    const files = readdirSync(join(root, '.github/workflows')).sort();
    expect(files).toEqual(['ci.yml', 'codeql.yml']);
    for (const file of files) {
      expect(workflowProblems(file, read(`.github/workflows/${file}`))).toEqual([]);
    }
  });

  test('CI runs on pull requests to main alone, as test, quality and dependency-review', () => {
    const file = read('.github/workflows/ci.yml');
    expect(ciProblems(file)).toEqual([]);
    expect(file).toContain('fail-on-severity: moderate');
    expect(file).toContain('  cancel-in-progress: true\n');
  });

  test('CodeQL keeps its runs on main and its weekly run', () => {
    const file = read('.github/workflows/codeql.yml');
    expect(file).toContain('on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\n  schedule:\n');
  });

  test('every job of CI uses the Bun the tests are typed for, and the Node the site asks for', () => {
    const file = read('.github/workflows/ci.yml');
    const manifest = JSON.parse(read('package.json'));
    expect(file.split(`bun-version: ${manifest.devDependencies['@types/bun']}\n`)).toHaveLength(3);
    expect(file.split(`node-version: ${manifest.engines.node.replace('.x', '')}\n`)).toHaveLength(3);
    expect(file.match(/bun-version: /g)).toHaveLength(2);
    expect(file.match(/node-version: /g)).toHaveLength(2);
  });

  test('the repository the jobs run in is the one the site links to', () => {
    expect(checkedRepository).toBe('nepal-dev-com/docs.nepal-dev.com');
  });

  test('a job with no condition, another repository or another condition is reported', () => {
    const only = expect.stringContaining('runs in nepal-dev-com/docs.nepal-dev.com only');
    expect(workflowProblems('ci.yml', workflow.replace(guard, ''))).toContainEqual(only);
    expect(workflowProblems('ci.yml', workflow.replace('nepal-dev-com/', 'puncoz/'))).toContainEqual(only);
    expect(workflowProblems('ci.yml', workflow.replace(guard, "    if: github.event_name == 'pull_request'\n"))).toContainEqual(only);
    expect(workflowProblems('ci.yml', workflow.replace(guard, `${guard.trimEnd()} || true\n`))).toContainEqual(only);
    expect(workflowProblems('ci.yml', ci.replace(guard, ''))).toContainEqual(only);
  });

  test('a sound CI sample has no problem', () => {
    expect(workflowProblems('ci.yml', ci)).toEqual([]);
    expect(ciProblems(ci)).toEqual([]);
  });

  test('a push, a schedule or another branch in CI is reported', () => {
    const alone = expect.stringContaining('not on pull requests to main alone');
    expect(ciProblems(ci.replace('  pull_request:\n    branches: [main]\n', '  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\n'))).toContainEqual(alone);
    expect(ciProblems(ci.replace('    branches: [main]\n', "    branches: [main]\n  schedule:\n    - cron: '0 0 * * 1'\n"))).toContainEqual(alone);
    expect(ciProblems(ci.replace('branches: [main]', 'branches: [main, next]'))).toContainEqual(alone);
    expect(ciProblems(ci.replace('    branches: [main]\n', ''))).toContainEqual(alone);
    expect(ciProblems(ci.replace('  pull_request:\n    branches: [main]\n', '  push:\n    branches: [main]\n'))).toContainEqual(alone);
  });

  test('a missing, renamed or extra job in CI is reported', () => {
    const jobs = expect.stringContaining('not test, quality and dependency-review');
    expect(ciProblems(ci.replace('  test:\n', '  verify:\n'))).toContainEqual(jobs);
    expect(ciProblems(ci.split('  dependency-review:')[0])).toContainEqual(jobs);
    expect(ciProblems(`${ci}\n  deploy:\n${setup}`)).toContainEqual(jobs);
    expect(ciProblems(workflow)).toContainEqual(jobs);
  });

  test('a job of CI that runs the wrong steps is reported', () => {
    expect(ciProblems(ci.replace('      - run: bun run test\n', ''))).toContainEqual(expect.stringContaining('test installs'));
    expect(ciProblems(ci.replace('- run: bun run test\n', '- run: bun run test\n      - run: bunx next build\n'))).toContainEqual(expect.stringContaining('test installs'));
    expect(ciProblems(ci.replace('      - run: bun run types:check\n', ''))).toContainEqual(expect.stringContaining('quality installs'));
    expect(ciProblems(ci.replace('bun install --frozen-lockfile', 'bun install'))).toContainEqual(expect.stringContaining('test installs'));
    expect(ciProblems(ci.replace('actions/dependency-review-action', 'actions/checkout'))).toContainEqual(expect.stringContaining('dependency review action'));
  });

  test('a sound sample has no problem', () => {
    expect(workflowProblems('ci.yml', workflow)).toEqual([]);
  });

  test('an action pinned by tag or branch is reported', () => {
    for (const ref of ['v7', 'main', 'a1b2c3d']) {
      expect(workflowProblems('ci.yml', workflow.replace(`@${sha}`, `@${ref}`))).toContainEqual(expect.stringContaining('not pinned'));
    }
  });

  test('missing or wider permissions are reported', () => {
    expect(workflowProblems('ci.yml', workflow.replace('permissions:\n  contents: read\n', ''))).toContainEqual(expect.stringContaining('top-level permissions'));
    expect(workflowProblems('ci.yml', workflow.replace('contents: read', 'contents: write'))).toContainEqual(expect.stringContaining('top-level permissions'));
    expect(workflowProblems('ci.yml', workflow.replace('contents: read\n', 'contents: read\n  pull-requests: write\n'))).toContainEqual(
      expect.stringContaining('top-level permissions'),
    );
    const job = workflow.replace('    timeout-minutes: 15\n', '    timeout-minutes: 15\n    permissions:\n      contents: write\n');
    expect(workflowProblems('ci.yml', job)).toContainEqual(expect.stringContaining('"contents: write"'));
  });

  test('a job may upload code scanning results, and nothing else', () => {
    const job = workflow.replace('    timeout-minutes: 15\n', '    timeout-minutes: 15\n    permissions:\n      security-events: write\n');
    expect(workflowProblems('codeql.yml', job)).toEqual([]);
  });

  test('pull_request_target and a secret are reported', () => {
    expect(workflowProblems('ci.yml', workflow.replace('pull_request:', 'pull_request_target:'))).toContainEqual(expect.stringContaining('pull_request_target'));
    expect(workflowProblems('ci.yml', `${workflow}        env:\n          KEY: \${{ secrets.ALGOLIA_WRITE_KEY }}\n`)).toContainEqual(expect.stringContaining('reads a secret'));
  });

  test('a step that publishes is reported, and a comment about it is not', () => {
    for (const step of ['bun run build', 'node scripts/sync-content.ts', 'bunx vercel --prod']) {
      expect(workflowProblems('ci.yml', workflow.replace('bunx next build', step))).toContainEqual(expect.stringContaining('never publishes'));
    }
  });

  test('a checkout that keeps its credentials and a job without a timeout are reported', () => {
    expect(workflowProblems('ci.yml', workflow.replace('persist-credentials: false', 'fetch-depth: 0'))).toContainEqual(expect.stringContaining('persist-credentials'));
    expect(workflowProblems('ci.yml', workflow.replace('    timeout-minutes: 15\n', ''))).toContainEqual(expect.stringContaining('timeout'));
  });
});

describe('Dependabot (ADR-0047 decision 6)', () => {
  test('the repository file has no problem, and leaves Bun and Node majors to the owner', () => {
    const file = read('.github/dependabot.yml');
    expect(dependabotProblems(file)).toEqual([]);
    expect(file).toContain("- dependency-name: '@types/bun'\n");
    expect(file).toContain("- dependency-name: '@types/node'\n        update-types: ['version-update:semver-major']");
    expect(file).toContain('update-types: [minor, patch]');
  });

  test('a sound sample has no problem', () => {
    expect(dependabotProblems(dependabot)).toEqual([]);
  });

  test('a missing or extra ecosystem is reported', () => {
    expect(dependabotProblems(dependabot.replace('package-ecosystem: bun', 'package-ecosystem: npm'))).toContainEqual(expect.stringContaining('not bun and github-actions'));
    expect(dependabotProblems(dependabot.split('\n\n').slice(0, 2).join('\n\n'))).toContainEqual(expect.stringContaining('not bun and github-actions'));
  });

  test('a folder other than the root is reported', () => {
    expect(dependabotProblems(dependabot.replace('directory: /', 'directory: /.agent-skills/archify'))).toContainEqual(expect.stringContaining('bun must update the root only'));
    expect(dependabotProblems(dependabot.replace('directory: /', "directories: ['**/*']"))).toContainEqual(expect.stringContaining('root only'));
  });

  test('another cadence, a short or missing cooldown, and no grouping are reported', () => {
    expect(dependabotProblems(dependabot.replace('interval: weekly', 'interval: daily'))).toContainEqual('dependabot.yml: bun is not weekly');
    expect(dependabotProblems(dependabot.replace('default-days: 7', 'default-days: 3'))).toContainEqual(expect.stringContaining('bun has no cooldown'));
    expect(dependabotProblems(dependabot.replace('    cooldown:\n      default-days: 7\n', ''))).toContainEqual(expect.stringContaining('bun has no cooldown'));
    expect(dependabotProblems(dependabot.replace("    groups:\n      all:\n        patterns: ['*']\n", ''))).toContainEqual('dependabot.yml: bun is not grouped');
  });
});

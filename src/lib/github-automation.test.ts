import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { actionProblems, checkedRepository, ciProblems, dependabotProblems, projectWorkflowProblems, workflowProblems } from './github-automation';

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

describe('the project docs actions and workflow templates (ADR-0050 decisions 3 to 5)', () => {
  const actions = ['project-docs-check', 'project-docs-sync'].map((name) => `.github/actions/${name}/action.yml`);
  const templates = ['project-kit/workflow-app.yml', 'project-kit/workflow-fork.yml'];
  const pins = (text: string) => [...text.matchAll(/uses: ((?:actions|oven-sh)\/[\w-]+@[0-9a-f]{40})/g)].map((match) => match[1]);

  test('the repository files have no problem', () => {
    for (const file of actions) {
      expect(actionProblems(file, read(file))).toEqual([]);
    }
    for (const file of templates) {
      expect(projectWorkflowProblems(file, read(file))).toEqual([]);
    }
  });

  test('they pin the same actions, Node and Bun as CI, which Dependabot moves', () => {
    const ciFile = read('.github/workflows/ci.yml');
    for (const file of [...actions, ...templates]) {
      for (const pin of pins(read(file))) {
        expect(ciFile).toContain(pin);
      }
    }
    const check = read(actions[0]);
    expect(check).toContain(`bun-version: ${/bun-version: (\S+)/.exec(ciFile)?.[1]}\n`);
    expect(check).toContain(`node-version: ${/node-version: (\S+)/.exec(ciFile)?.[1]}\n`);
  });

  test('the check takes no input and the sync passes its keys through the environment', () => {
    expect(read(actions[0])).not.toContain('inputs');
    const sync = read(actions[1]);
    expect(sync).toContain('NEPAL_DEV_DOCS_APP_KEY: ${{ inputs.app-key }}');
    expect(sync).toContain('NEPAL_DEV_DOCS_DEPLOY_KEY: ${{ inputs.deploy-key }}');
  });

  test('an action that names a secret, publishes, floats or expands an input in a command is reported', () => {
    const action = read(actions[1]);
    expect(actionProblems('a.yml', action.replace('${{ inputs.app-key }}', '${{ secrets.KEY }}'))).toContainEqual(expect.stringContaining('reads no secret'));
    expect(actionProblems('a.yml', action.replace('sync "$GITHUB_WORKSPACE"', 'sync "${{ inputs.fork }}"'))).toContainEqual(expect.stringContaining('through "env"'));
    const check = read(actions[0]);
    expect(actionProblems('a.yml', check.replace('bunx next build', 'bun run build'))).toContainEqual(expect.stringContaining('never publishes'));
    expect(actionProblems('a.yml', check.replace(/checkout@[0-9a-f]{40}/, 'checkout@v7'))).toContainEqual(expect.stringContaining('not pinned'));
    expect(actionProblems('a.yml', check.replace('        persist-credentials: false\n', ''))).toContainEqual(expect.stringContaining('persist-credentials'));
    expect(actionProblems('a.yml', check.replace('using: composite', 'using: node24'))).toContainEqual(expect.stringContaining('composite'));
  });

  test('a template that widens permissions, gives check a secret or drops the environment is reported', () => {
    const template = read(templates[0]);
    const problems = (text: string) => projectWorkflowProblems('w.yml', text);
    expect(problems(template.replace('contents: read', 'contents: write'))).toContainEqual(expect.stringContaining('permissions'));
    expect(problems(template.replace('    timeout-minutes: 15\n', '    timeout-minutes: 15\n    env:\n      KEY: ${{ secrets.KEY }}\n'))).toContainEqual(expect.stringContaining('reads no secret'));
    expect(problems(template.replace('    environment: nepal-dev-docs\n', ''))).toContainEqual(expect.stringContaining('environment'));
    expect(problems(template.replace('pull_request:', 'pull_request_target:'))).toContainEqual(expect.stringContaining('pull_request_target'));
    expect(problems(template.replace('project-docs-sync@__REF__', 'project-docs-sync@main'))).toContainEqual(expect.stringContaining('neither pinned'));
    expect(problems(template.replace('    timeout-minutes: 10\n', ''))).toContainEqual(expect.stringContaining('timeout'));
  });
});

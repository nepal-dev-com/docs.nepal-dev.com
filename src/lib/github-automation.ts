import { gitConfig } from './shared';

const pinned = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;

/** The one repository whose workflows run (ADR-0049 decision 5). */
export const checkedRepository = `${gitConfig.user}/${gitConfig.repo}`;

function withoutComments(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/(^|\s)#.*$/, ''))
    .join('\n');
}

function jobNames(code: string): string[] {
  return (code.split(/^jobs:\n/m)[1]?.match(/^ {2}[\w-]+:\s*$/gm) ?? []).map((line) => line.trim().slice(0, -1));
}

/** What breaks ADR-0047 decisions 1 and 5, or ADR-0049 decision 5, in one workflow file. */
export function workflowProblems(file: string, text: string): string[] {
  const problems: string[] = [];
  const code = withoutComments(text);

  for (const match of code.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)) {
    if (!pinned.test(match[1])) {
      problems.push(`${file}: ${match[1]} is not pinned to a full commit SHA`);
    }
  }
  if (!/^permissions:\n {2}contents: read\n(?! )/m.test(code)) {
    problems.push(`${file}: top-level permissions must be exactly "contents: read"`);
  }
  for (const match of code.matchAll(/^\s+([a-z-]+): write\b/gm)) {
    if (match[1] !== 'security-events') {
      problems.push(`${file}: no job may have "${match[1]}: write"`);
    }
  }
  if (code.includes('pull_request_target')) {
    problems.push(`${file}: pull_request_target runs a fork's change with the repository's token`);
  }
  if (/\bsecrets\./.test(code)) {
    problems.push(`${file}: no workflow reads a secret`);
  }
  if (publishes(code)) {
    problems.push(`${file}: a workflow never publishes; the check is "bunx next build"`);
  }
  const count = (pattern: RegExp) => (code.match(pattern) ?? []).length;
  if (count(/persist-credentials: false/g) !== count(/uses:\s*actions\/checkout@/g)) {
    problems.push(`${file}: every checkout sets "persist-credentials: false"`);
  }
  const jobs = jobNames(code).length;
  if (jobs === 0 || count(/^ {4}timeout-minutes: \d+/gm) !== jobs) {
    problems.push(`${file}: every job has a timeout`);
  }
  const conditions = code.match(/^ {4}if: .*$/gm) ?? [];
  const here = `    if: github.repository == '${checkedRepository}'`;
  if (conditions.length !== jobs || conditions.some((line) => line.trimEnd() !== here)) {
    problems.push(`${file}: every job runs in ${checkedRepository} only, and on no other condition`);
  }
  return problems;
}

const publishes = (code: string) => /\b(?:bun|npm|pnpm|yarn)\s+run\s+build\b/.test(code) || /sync-content|\bvercel\b/.test(code);

/** What breaks ADR-0050 decision 3 in a composite action of this repository: it is given its credential, and never publishes. */
export function actionProblems(file: string, text: string): string[] {
  const problems: string[] = [];
  const code = withoutComments(text);
  if (!/^runs:\n {2}using: composite$/m.test(code)) {
    problems.push(`${file}: an action here is a composite action`);
  }
  for (const match of code.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)) {
    if (!pinned.test(match[1])) {
      problems.push(`${file}: ${match[1]} is not pinned to a full commit SHA`);
    }
  }
  if (/\bsecrets\./.test(code)) {
    problems.push(`${file}: an action reads no secret by name; its caller passes the credential as an input`);
  }
  if (/\$\{\{\s*inputs\.[\w-]+\s*\}\}/.test(code.replace(/^ {8}[A-Z_]+: \$\{\{ inputs\.[\w-]+ \}\}$/gm, ''))) {
    problems.push(`${file}: an input reaches a step through "env", never inside a command`);
  }
  if (publishes(code)) {
    problems.push(`${file}: an action never publishes; the check is "bunx next build"`);
  }
  const count = (pattern: RegExp) => (code.match(pattern) ?? []).length;
  if (count(/persist-credentials: false/g) !== count(/uses:\s*actions\/checkout@/g)) {
    problems.push(`${file}: every checkout sets "persist-credentials: false"`);
  }
  return problems;
}

/** What breaks ADR-0050 decisions 4 and 5 in a workflow template that `project:init` writes into a project. */
export function projectWorkflowProblems(file: string, text: string): string[] {
  const problems: string[] = [];
  const code = withoutComments(text);
  const own = new RegExp(`^${checkedRepository.replace(/\./g, '\\.')}/\\.github/actions/project-docs-(?:check|sync)@__REF__$`);
  for (const match of code.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)) {
    if (!pinned.test(match[1]) && !own.test(match[1])) {
      problems.push(`${file}: ${match[1]} is neither pinned to a full commit SHA nor one of this repository's actions at __REF__`);
    }
  }
  if (!/^permissions:\n {2}contents: read\n(?! )/m.test(code) || /^\s+[a-z-]+: write\b/m.test(code)) {
    problems.push(`${file}: permissions must be exactly "contents: read", for every job`);
  }
  if (code.includes('pull_request_target')) {
    problems.push(`${file}: pull_request_target runs a fork's change with the repository's token`);
  }
  const job = (name: string) => code.split(new RegExp(`^ {2}${name}:\\s*$`, 'm'))[1]?.split(/^ {2}\S/m)[0] ?? '';
  if (jobNames(code).join(',') !== 'check,sync') {
    problems.push(`${file}: the jobs are check and sync`);
  }
  if (/\bsecrets\./.test(job('check')) || !job('check').includes("    if: github.event_name == 'pull_request'\n")) {
    problems.push(`${file}: check runs on pull requests and reads no secret`);
  }
  if (!job('sync').includes("    if: github.event_name == 'push'\n") || !/^ {4}environment: nepal-dev-docs$/m.test(job('sync'))) {
    problems.push(`${file}: sync runs on a push, in the environment that guards its key`);
  }
  const count = (pattern: RegExp) => (code.match(pattern) ?? []).length;
  if (count(/persist-credentials: false/g) !== count(/uses:\s*actions\/checkout@/g)) {
    problems.push(`${file}: every checkout sets "persist-credentials: false"`);
  }
  if (count(/^ {4}timeout-minutes: \d+/gm) !== 2) {
    problems.push(`${file}: every job has a timeout`);
  }
  return problems;
}

/** What breaks ADR-0049 decisions 1 and 2 in `.github/workflows/ci.yml`. */
export function ciProblems(text: string): string[] {
  const problems: string[] = [];
  const code = withoutComments(text);
  const on = code.split(/^on:\n/m)[1]?.split(/^\S/m)[0] ?? '';
  const triggers = (on.match(/^ {2}[\w-]+:/gm) ?? []).map((line) => line.trim().slice(0, -1));
  if (triggers.join(',') !== 'pull_request' || !/^ {4}branches: \[main\]\s*$/m.test(on)) {
    problems.push(`ci.yml runs on "${triggers.join(', ')}", not on pull requests to main alone`);
  }
  const jobs = jobNames(code);
  if (jobs.join(',') !== 'test,quality,dependency-review') {
    problems.push(`ci.yml has the jobs "${jobs.join(', ')}", not test, quality and dependency-review`);
  }
  const job = (name: string) => code.split(new RegExp(`^ {2}${name}:\\s*$`, 'm'))[1]?.split(/^ {2}\S/m)[0] ?? '';
  const steps = (name: string) => (job(name).match(/^ {6}- run: .*$/gm) ?? []).map((line) => line.trim().slice(7));
  if (steps('test').join(',') !== 'bun install --frozen-lockfile,bun run test') {
    problems.push('ci.yml: test installs from the frozen lockfile and runs the tests, nothing else');
  }
  if (steps('quality').join(',') !== 'bun install --frozen-lockfile,bun run types:check,bunx next build') {
    problems.push('ci.yml: quality installs from the frozen lockfile, then checks the types and builds');
  }
  if (!/^ {6}- uses: actions\/dependency-review-action@/m.test(job('dependency-review'))) {
    problems.push('ci.yml: dependency-review runs the dependency review action');
  }
  return problems;
}

/** What breaks ADR-0047 decision 6 in `.github/dependabot.yml`. */
export function dependabotProblems(text: string): string[] {
  const problems: string[] = [];
  const blocks = text.split(/^ {2}- package-ecosystem: /m).slice(1);
  const ecosystems = blocks.map((block) => block.split('\n')[0].trim());
  if (ecosystems.join(',') !== 'bun,github-actions') {
    problems.push(`dependabot.yml updates "${ecosystems.join(', ')}", not bun and github-actions`);
  }
  for (const block of blocks) {
    const name = block.split('\n')[0].trim();
    if (!/^ {4}directory: \/$/m.test(block) || /^ {4}directories:/m.test(block)) {
      problems.push(`dependabot.yml: ${name} must update the root only, so no vendored skill's manifest is touched`);
    }
    if (!/^ {6}interval: weekly$/m.test(block)) {
      problems.push(`dependabot.yml: ${name} is not weekly`);
    }
    if (!/^ {4}cooldown:\n {6}default-days: ([7-9]|\d{2,})$/m.test(block)) {
      problems.push(`dependabot.yml: ${name} has no cooldown of seven days or more`);
    }
    if (!/^ {4}groups:$/m.test(block)) {
      problems.push(`dependabot.yml: ${name} is not grouped`);
    }
  }
  return problems;
}

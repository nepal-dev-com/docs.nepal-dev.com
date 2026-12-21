import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentSetupMarkdownUrl, publishGuideUrl, publishPrompt } from './publish-prompt';

const content = join(import.meta.dir, '..', '..', 'content');

test('the prompt names the full address, or the path when the site has none (ADR-0050 decisions 9 and 10)', () => {
  expect(publishPrompt(new URL('https://docs.example.com'))).toBe(
    'Set up Nepal Dev Verse docs in this repository. Read https://docs.example.com/docs/user-guide/set-up-with-an-agent.md and follow it.',
  );
  expect(publishPrompt(undefined)).toContain(`Read ${agentSetupMarkdownUrl} and follow it.`);
});

test('both addresses are pages of this site', () => {
  expect(existsSync(join(content, `${publishGuideUrl}.mdx`))).toBe(true);
  expect(existsSync(join(content, agentSetupMarkdownUrl.replace(/\.md$/, '.mdx')))).toBe(true);
});

test('the guide shows the same short prompt as the home page', () => {
  const page = readFileSync(join(content, 'docs/user-guide/set-up-with-an-agent.mdx'), 'utf8');
  expect(page).toContain(publishPrompt(new URL('https://docs.nepal-dev.com')));
});

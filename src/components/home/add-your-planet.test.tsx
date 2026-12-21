import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AddYourPlanet } from './add-your-planet';

test('the section shows the prompt in full, a copy button and the link to the guide (ADR-0050 decision 10)', () => {
  const html = renderToStaticMarkup(<AddYourPlanet siteUrl={new URL('https://docs.example.com')} />);
  expect(html).toContain('Add your planet');
  expect(html).toContain('Read https://docs.example.com/docs/user-guide/set-up-with-an-agent.md and follow it.');
  expect(html).toContain('Copy prompt');
  expect(html).toContain('href="/docs/user-guide/publish-your-docs"');
  expect(html.match(/<li>/g)).toHaveLength(3);
});

test('without a public address the prompt names the path', () => {
  const html = renderToStaticMarkup(<AddYourPlanet siteUrl={undefined} />);
  expect(html).toContain('Read /docs/user-guide/set-up-with-an-agent.md and follow it.');
});

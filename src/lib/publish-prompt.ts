/** Where the home page's *Add your planet* section sends a reader (ADR-0050 decision 10). */
export const publishGuideUrl = '/docs/user-guide/publish-your-docs';

/** The page an agent reads, as Markdown (ADR-0050 decision 9). */
export const agentSetupMarkdownUrl = '/docs/user-guide/set-up-with-an-agent.md';

/** The short prompt. Without a public address it names the path alone. */
export function publishPrompt(siteUrl: URL | undefined): string {
  const address = siteUrl ? new URL(agentSetupMarkdownUrl, siteUrl).href : agentSetupMarkdownUrl;
  return `Set up Nepal Dev Verse docs in this repository. Read ${address} and follow it.`;
}

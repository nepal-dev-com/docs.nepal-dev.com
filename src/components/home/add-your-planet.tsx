import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { publishGuideUrl, publishPrompt } from '@/lib/publish-prompt';
import { CopyPrompt } from './copy-prompt';
import { Reveal } from './reveal';

const steps = ['Your agent sets up docs/ in your repository.', 'Your CI checks every change.', 'A reviewed pull request publishes it.'];

/** The last section of the home page: how a maintainer puts their own docs here (ADR-0050 decision 10). */
export function AddYourPlanet({ siteUrl }: { siteUrl: URL | undefined }) {
  const prompt = publishPrompt(siteUrl);

  return (
    <>
      <div className="section-head">
        <h2 id="publish-heading">Add your planet</h2>
        <p>Publish your package&apos;s or project&apos;s docs here. They stay in your repository.</p>
      </div>
      <div className="publish">
        <div className="publish-prompt">
          <Reveal className="window">
            <div className="chrome">
              <i />
              <i />
              <i />
              <span>A prompt for your coding agent</span>
            </div>
            <pre className="terminal publish-text">{prompt}</pre>
          </Reveal>
          <div className="publish-actions">
            <CopyPrompt text={prompt} />
            <Link className="assist-link" href={publishGuideUrl}>
              Read the guide
              <ArrowRight aria-hidden />
            </Link>
          </div>
        </div>
        <ol className="publish-steps">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    </>
  );
}

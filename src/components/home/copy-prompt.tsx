'use client';
import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyPrompt({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // A refused clipboard leaves the button as it was; the prompt beside it can be selected by hand.
    }
  }

  return (
    <button type="button" className="publish-copy" onClick={copy}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy prompt'}</span>
    </button>
  );
}

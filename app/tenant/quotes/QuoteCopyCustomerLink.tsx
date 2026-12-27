'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';

export function QuoteCopyCustomerLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      type="button"
      variant="secondary"
      aria-label={copied ? 'Customer link copied' : 'Copy customer link'}
      onClick={() => {
        void navigator.clipboard.writeText(url).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          },
          () => {
            setCopied(false);
          },
        );
      }}
    >
      {copied ? 'Copied' : 'Copy customer link'}
    </Button>
  );
}

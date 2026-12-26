'use client';

import { useEffect } from 'react';

export function YearFileHashScroll() {
  useEffect(() => {
    if (window.location.hash !== '#year-file') return;
    document.getElementById('year-file')?.scrollIntoView({ block: 'start' });
  }, []);
  return null;
}

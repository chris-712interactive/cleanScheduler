export function quoteBoardDragAnnouncement(input: {
  quoteTitle: string;
  stageName: string;
  phase: 'start' | 'over' | 'end' | 'cancel';
}): string {
  const title = input.quoteTitle.trim() || 'Quote';
  const stage = input.stageName.trim() || 'this stage';
  switch (input.phase) {
    case 'start':
      return `Picked up ${title}.`;
    case 'over':
      return `${title} is over ${stage}.`;
    case 'end':
      return `Moved ${title} to ${stage}.`;
    case 'cancel':
      return `Cancelled moving ${title}.`;
  }
}

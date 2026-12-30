import React, { useEffect, useRef, useState } from 'react';
import { Check, Download } from 'lucide-react';
import { createCopyFeedback, downloadTextFile, type CopyState } from '../brief';
import type { ScoutingPack } from '../lib/scoutingPack';

/** How long "Saved <file>" stays up. */
const STATUS_MS = 5000;

/** Builds the pack on demand, saves it and reports the outcome for an inline status line. */
export function usePackExport(build: () => ScoutingPack | Promise<ScoutingPack>) {
  const [state, setState] = useState<CopyState>('idle');
  const [saved, setSaved] = useState('');
  const feedback = useRef<ReturnType<typeof createCopyFeedback> | null>(null);
  if (!feedback.current) feedback.current = createCopyFeedback(setState, STATUS_MS);
  useEffect(() => () => feedback.current?.dispose(), []);

  const run = () =>
    void feedback.current?.copy('', async () => {
      const pack = await build();
      downloadTextFile(pack.filename, pack.markdown);
      setSaved(pack.filename);
    });
  const status = state === 'copied' ? `Saved ${saved}` : state === 'failed' ? 'Export failed' : '';
  return { run, state, status };
}

export const ExportPackButton: React.FC<{
  pack: ReturnType<typeof usePackExport>;
  disabled?: boolean;
  title?: string;
  includesPinnedExecute?: boolean;
}> = ({
  pack,
  disabled = false,
  title = 'Download the scouting pack for this map as Markdown',
  includesPinnedExecute = false,
}) => (
  <button type="button" className="btn" onClick={pack.run} disabled={disabled}
    title={includesPinnedExecute ? `${title} · includes pinned Anti-Op execute` : title}>
    {pack.state === 'copied' ? <Check size={14} /> : <Download size={14} />} Export Pack (.md)
  </button>
);

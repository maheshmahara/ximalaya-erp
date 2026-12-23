'use client';

/**
 * Farmer intake without leaving the Workspace: the field intake runs in a side panel.
 * At a collection point it goes on the delivery schedule; at the store desk it becomes a delivery
 * that is already here, and the Workspace opens "weigh in and put in a box" for it straight after.
 */
import { useEffect, useState } from 'react';

export interface IntakeSaved {
  lot: string;
  consignment: string | null;
  mode: string | null;
}

export function IntakePanel({ onClose, onSaved }: { onClose: () => void; onSaved: (s: IntakeSaved) => void }) {
  const [mode, setMode] = useState<null | 'point' | 'store'>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'xi:intake-saved') return;
      setCount((n) => n + 1);
      onSaved({ lot: e.data.lot, consignment: e.data.consignment ?? null, mode: e.data.mode ?? null });
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [onSaved]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Farmer intake">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[#1e1d21]/35 backdrop-blur-[2px]" />
      <section className="relative flex h-full w-full max-w-2xl flex-col bg-[#faf6ef] shadow-2xl">
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          <div className="flex-1">
            <h2 className="font-display text-2xl text-ink">Farmer intake</h2>
            <p className="text-sm text-muted">
              {mode === 'store' ? 'At the store desk · next: weigh in and put in a box' : mode === 'point' ? 'At a collection point · goes on the delivery schedule' : 'Where is the farmer handing over the coffee?'}
              {count ? ` · ${count} saved` : ''}
            </p>
          </div>
          {mode && (
            <button type="button" onClick={() => setMode(null)} className="min-h-10 rounded-xl border border-line bg-white px-3 text-sm text-ink">
              Change place
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full border border-line bg-white text-ink">
            ×
          </button>
        </header>
        {mode ? (
          <iframe key={mode} title="Field intake" src={`/intake/embed?mode=${mode}`} className="min-h-0 w-full flex-1 border-0" allow="serial; geolocation; camera" />
        ) : (
          <div className="grid gap-3 p-5 sm:grid-cols-2">
            {(
              [
                ['store', 'At the store desk', 'The farmer brings the sacks here. Weigh, check, agree the rate, pay, then put it straight in a box.'],
                ['point', 'At a collection point', 'The field intake as on the tablet: plot, signature, then it waits for the truck on the delivery schedule.'],
              ] as const
            ).map(([k, t, d]) => (
              <button key={k} type="button" onClick={() => setMode(k)} className="rounded-2xl border border-line bg-white p-5 text-left transition hover:border-gold hover:shadow">
                <span className="block font-display text-xl text-ink">{t}</span>
                <span className="mt-1 block text-sm text-muted">{d}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

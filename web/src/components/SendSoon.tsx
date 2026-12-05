import { useState } from 'react';
import { inMinutes } from '../lib/dates';

/** Shortcut beside a time field: schedule for 10, 15 or 20 minutes from now. */
export function SendSoon({ onPick }: { onPick: (at: string) => void }) {
  const [minutes, setMinutes] = useState(10);
  return (
    <div className="row" style={{ gap: 6 }}>
      <button type="button" className="btn sm" onClick={() => onPick(inMinutes(minutes))}>
        Send in
      </button>
      <select
        className="select"
        style={{ width: 'auto', height: 32 }}
        aria-label="Minutes from now"
        value={minutes}
        onChange={(e) => setMinutes(Number(e.target.value))}
      >
        {[10, 15, 20].map((n) => (
          <option key={n} value={n}>
            {n} min
          </option>
        ))}
      </select>
    </div>
  );
}

import { addDays, fmtDay, nextSendDayAfter, todayStr } from '../lib/dates';
import { useData } from '../store';

/** Plan a company for a day: Tomorrow, Next send day, a picked date, or Clear. */
export function SendOn({ value, onSave }: { value: string; onSave: (date: string) => void }) {
  const d = useData();
  const today = todayStr();
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <span className="label" style={{ margin: 0 }}>
        Send on
      </span>
      {value && <span className="pill selected">{fmtDay(value)}</span>}
      <button type="button" className="btn sm" onClick={() => onSave(addDays(today, 1))}>
        Tomorrow
      </button>
      <button type="button" className="btn sm" onClick={() => onSave(nextSendDayAfter(today, d.settings.send_days))}>
        Next send day
      </button>
      <input
        type="date"
        className="input"
        style={{ width: 'auto', height: 32 }}
        aria-label="Pick a date"
        min={today}
        value={value}
        onChange={(e) => e.target.value && onSave(e.target.value)}
      />
      {value && (
        <button type="button" className="btn sm ghost" onClick={() => onSave('')}>
          Clear
        </button>
      )}
    </div>
  );
}

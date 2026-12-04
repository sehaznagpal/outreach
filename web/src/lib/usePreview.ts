import { useEffect, useRef, useState } from 'react';
import { call } from '../api';
import type { Rendered } from '../types';

/** A preview rendered by the server (the same renderer as a real send), refreshed shortly after edits. */
export function usePreview(payload: Record<string, unknown> | null): { preview: Rendered | null; error: string } {
  const [preview, setPreview] = useState<Rendered | null>(null);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const key = payload ? JSON.stringify(payload) : '';
  useEffect(() => {
    const n = ++seq.current;
    if (!key) {
      setPreview(null);
      setError('');
      return;
    }
    const t = setTimeout(() => {
      call<Rendered>('renderPreview', JSON.parse(key))
        .then((r) => {
          if (n === seq.current) {
            setPreview(r);
            setError('');
          }
        })
        .catch((e) => {
          if (n === seq.current) setError(e.message);
        });
    }, 600);
    return () => clearTimeout(t);
  }, [key]);
  return { preview, error };
}

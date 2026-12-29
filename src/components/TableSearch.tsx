'use client';
// A search box that filters the rows of the tables near it as you type (name, Staff ID, unit, anything in the row).
// scope="section" (default): the tables inside the same card/section. scope="page": every table on the page.
import { useEffect, useRef, useState } from 'react';

export default function TableSearch({ placeholder = 'Search…', scope = 'section' }: { placeholder?: string; scope?: 'section' | 'page' }) {
  const ref = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<[number, number] | null>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    const root = scope === 'page' ? document.querySelector('main') : ref.current?.closest('section, .card, form');
    if (!root) return;
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    let all = 0, hit = 0;
    root.querySelectorAll<HTMLTableRowElement>('table.t tbody tr').forEach((tr) => {
      all++;
      const ok = words.every((w) => (tr.textContent || '').toLowerCase().includes(w));
      tr.style.display = ok ? '' : 'none';
      if (ok) hit++;
    });
    if (scope === 'page') root.querySelectorAll<HTMLElement>('[data-search-group]').forEach((g) => {
      const rows = [...g.querySelectorAll<HTMLTableRowElement>('table.t tbody tr')];
      g.style.display = !words.length || rows.some((r) => r.style.display !== 'none') ? '' : 'none';
    });
    setShown(words.length ? [hit, all] : null);
  }, [text, scope]);
  return (
    <div className="tsearch">
      <input ref={ref} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {shown && <span className="small muted">{shown[0]} of {shown[1]}</span>}
    </div>
  );
}

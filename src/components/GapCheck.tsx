'use client';
// Manager form: highlights each behaviour where the manager's rating is 2+ steps from the employee's and no comment
// is written yet, and counts them next to the submit button. Runs as the manager types, and again after a page reload.
import { useEffect, useRef, useState } from 'react';

export default function GapCheck() {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const check = () => {
      let count = 0;
      form.querySelectorAll<HTMLElement>('.beh[data-self]').forEach((row) => {
        const self = Number(row.dataset.self);
        const sel = row.querySelector<HTMLSelectElement>('select');
        const note = row.querySelector<HTMLInputElement>('input[name^="c_"]');
        const need = !!sel && sel.value !== '' && Math.abs(Number(sel.value) - self) >= 2 && !note?.value.trim();
        row.classList.toggle('need', need);
        if (note) note.placeholder = need ? 'Comment needed: your rating is 2+ steps from the employee’s' : 'Comment';
        if (need) count++;
      });
      setN(count);
    };
    check();
    form.addEventListener('input', check);
    form.addEventListener('change', check);
    return () => { form.removeEventListener('input', check); form.removeEventListener('change', check); };
  }, []);
  const first = () => ref.current?.closest('form')?.querySelector<HTMLElement>('.beh.need input[name^="c_"]')?.focus();
  return <span ref={ref} className="small" role="status">{n > 0 && <>⚠ <b>{n}</b> behaviour{n > 1 ? 's need' : ' needs'} a comment. <button type="button" className="linkish" onClick={first}>Show me</button></>}</span>;
}

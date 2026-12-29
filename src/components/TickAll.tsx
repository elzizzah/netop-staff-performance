'use client';
// Lets the "tick all" box in a table header tick every visible row (rows hidden by the search stay unticked).
import { useEffect } from 'react';

export default function TickAll() {
  useEffect(() => {
    const boxes = document.querySelectorAll<HTMLInputElement>('input[data-tickall]');
    const on = (e: Event) => {
      const head = e.target as HTMLInputElement;
      head.closest('table')?.querySelectorAll<HTMLInputElement>('tbody tr').forEach((tr) => {
        const cb = tr.querySelector<HTMLInputElement>('input[type=checkbox][name=pick]');
        if (cb) cb.checked = tr.style.display !== 'none' && head.checked;
      });
    };
    boxes.forEach((b) => b.addEventListener('change', on));
    return () => boxes.forEach((b) => b.removeEventListener('change', on));
  }, []);
  return null;
}

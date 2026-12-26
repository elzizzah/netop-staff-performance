'use client';
// Counts how many rating dropdowns in the same form have an answer, and updates as the person fills them in.
import { useEffect, useRef, useState } from 'react';

export default function LiveCount({ initial, total }: { initial: number; total: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(initial);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const count = () => setN([...form.querySelectorAll<HTMLSelectElement>('select[name^="r_"]')].filter((s) => s.value !== '').length);
    form.addEventListener('change', count);
    return () => form.removeEventListener('change', count);
  }, []);
  return <span ref={ref}><b>{n}/{total}</b> rated</span>;
}

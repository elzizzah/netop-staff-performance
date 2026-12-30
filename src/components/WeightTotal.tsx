'use client';
// Live total of the KPI weights while HR edits a form. Ignores rows ticked for removal.
import { useEffect, useRef, useState } from 'react';

export default function WeightTotal({ initial }: { initial: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const sum = () => {
      let t = 0;
      form.querySelectorAll<HTMLInputElement>('input[name^="w_"], input[name^="new_w_"]').forEach((i) => {
        const id = i.name.replace(/^(new_)?w_/, '');
        const del = form.querySelector<HTMLInputElement>(`input[name="del_${id}"]`);
        const isNew = i.name.startsWith('new_');
        const text = isNew ? form.querySelector<HTMLTextAreaElement>(`[name="new_text_${id}"]`)?.value.trim() : 'x';
        if (!del?.checked && text) t += Number(i.value) || 0;
      });
      setW(Math.round(t * 100) / 100);
    };
    form.addEventListener('input', sum);
    form.addEventListener('change', sum);
    return () => { form.removeEventListener('input', sum); form.removeEventListener('change', sum); };
  }, []);
  const ok = Math.abs(w - 100) < 0.01;
  return (
    <div ref={ref} className={`msg ${ok ? 'ok' : 'bad'}`} role="status">
      Weights total <b>{w}%</b>{ok ? ' — correct.' : ` — the portal scales it to 100% when scoring. To make it exactly 100%, ${w > 100 ? `remove ${Math.round((w - 100) * 100) / 100}` : `add ${Math.round((100 - w) * 100) / 100}`}.`}
    </div>
  );
}

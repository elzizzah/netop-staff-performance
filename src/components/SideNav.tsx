'use client';
// Side menu. On computers it is always open on the left.
// On phones it hides behind a ☰ button and slides in from the left.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { logout } from '@/app/actions/auth';

type NavItem = [href: string, label: string];

export default function SideNav({ nav, active, sub }: { nav: NavItem[]; active: string; sub: string }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]); // close after moving to another page
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden'; // page behind the menu does not scroll
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);
  const current = nav.find(([h]) => h === active)?.[1];

  return (
    <>
      <header className="mtop">
        <button type="button" className="burger" aria-label="Open menu" aria-expanded={open} aria-controls="side-menu" onClick={() => setOpen(true)}>
          <span /><span /><span />
        </button>
        <div className="mtop-title"><b>{current || 'Staff Performance Portal'}</b><small>NETOP Staff Performance Portal</small></div>
        <div className="logo"><img src="/logo.png" alt="NETOP" /></div>
      </header>
      <div className={`scrim ${open ? 'show' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />
      <nav id="side-menu" className={`side ${open ? 'open' : ''}`} aria-label="Main">
        <div className="brand">
          <div className="logo"><img src="/logo.png" alt="NETOP logo" /></div>
          <div><b>Staff Performance Portal</b><small>{sub}</small></div>
          <button type="button" className="close" aria-label="Close menu" onClick={() => setOpen(false)}>×</button>
        </div>
        <div className="navs">
          {nav.map(([href, label]) => (
            <Link key={href} href={href} className={`nav ${active === href ? 'on' : ''}`} aria-current={active === href ? 'page' : undefined} onClick={() => setOpen(false)}>{label}</Link>
          ))}
        </div>
        <div className="grow" />
        <form action={logout} className="signout"><button type="submit">Sign out</button></form>
      </nav>
    </>
  );
}

import Link from 'next/link';
export default function NotFound() {
  return <div className="login"><div className="card" style={{ maxWidth: 460, textAlign: 'center' }}><h2>Page not found</h2><p className="muted">This page doesn’t exist, or you don’t have access to it.</p><Link className="btn" href="/">Go to the portal</Link></div></div>;
}

import { Link, useLocation } from 'react-router-dom';

const linkClass = (active: boolean) =>
  `rounded-md px-3 py-2 text-sm font-medium transition ${
    active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
  }`;

export default function Navbar() {
  const { pathname } = useLocation();

  return (
    <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 md:px-6">
        <Link to="/dashboard" className="text-lg font-semibold text-white">
          Incident Flow
        </Link>
        <nav className="flex items-center gap-2">
          <Link to="/dashboard" className={linkClass(pathname.startsWith('/dashboard'))}>
            Dashboard
          </Link>
          <Link to="/incidents" className={linkClass(pathname.startsWith('/incidents'))}>
            Incidents
          </Link>
          <Link to="/login" className={linkClass(pathname.startsWith('/login'))}>
            Login
          </Link>
        </nav>
      </div>
    </header>
  );
}
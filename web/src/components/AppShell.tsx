import { Link, type LinkProps } from '@tanstack/react-router';
import {
  Activity,
  ArrowLeftRight,
  BellRing,
  CalendarDays,
  ClipboardList,
  FileCode2,
  FlaskConical,
  House,
  LogOut,
  MessagesSquare,
  Pill,
  Radio,
  ServerCog,
  ShieldCheck,
  Siren,
  UserRound,
  UsersRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { useAuth } from '@/auth/AuthContext';
import type { Space } from '@/auth/roles';
import { t, type MessageKey } from '@/i18n';

interface NavItem {
  to: NonNullable<LinkProps['to']>;
  label: MessageKey;
  icon: LucideIcon;
  /** Kept out of the phone's bottom bar (five thumb-sized tabs at most); reached from the top bar instead. */
  desktopOnly?: boolean;
}

const NAV: Record<Space, readonly NavItem[]> = {
  patient: [
    { to: '/patient/accueil', label: 'nav.patient.home', icon: House },
    { to: '/patient/dossier', label: 'nav.patient.profile', icon: UserRound, desktopOnly: true },
    { to: '/patient/rendez-vous', label: 'nav.patient.appointments', icon: CalendarDays },
    { to: '/patient/ordonnances', label: 'nav.patient.prescriptions', icon: Pill },
    { to: '/patient/couverture', label: 'nav.patient.coverage', icon: ShieldCheck },
    { to: '/patient/assistant', label: 'nav.patient.assistant', icon: MessagesSquare },
  ],
  soignant: [
    { to: '/soignant/patients', label: 'nav.soignant.patients', icon: UsersRound },
    { to: '/soignant/alertes', label: 'nav.soignant.alerts', icon: BellRing },
    { to: '/soignant/interventions', label: 'nav.soignant.interventions', icon: Siren },
  ],
  admin: [
    { to: '/admin/etat', label: 'nav.admin.status', icon: ServerCog },
    { to: '/admin/simulateur', label: 'nav.admin.simulator', icon: Radio },
    { to: '/admin/laboratoire', label: 'nav.admin.lab', icon: FlaskConical },
    { to: '/admin/soap', label: 'nav.admin.soap', icon: FileCode2 },
    { to: '/admin/bordure', label: 'nav.admin.edge', icon: ArrowLeftRight },
    { to: '/admin/outils', label: 'nav.admin.tools', icon: Wrench },
  ],
};

const SPACE_ICON: Record<Space, LucideIcon> = { patient: UserRound, soignant: Activity, admin: ClipboardList };

/**
 * Application frame: an ink-coloured rail (space, navigation, signed-in person) and the content area.
 * On small screens the rail becomes a top bar plus a bottom navigation bar reachable with the thumb.
 */
export function AppShell({ space, children }: { space: Space; children: ReactNode }) {
  const auth = useAuth();
  const items = NAV[space];
  const SpaceIcon = SPACE_ICON[space];
  const role = auth.claims.roles[0];

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <a href="#contenu" className="skip-link">
        {t('app.skipToContent')}
      </a>

      <aside className="bg-ink text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="flex items-center justify-between gap-4 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-4 lg:block lg:py-6">
          <div>
            <p className="font-display text-lg font-semibold tracking-tight">{t('app.name')}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-white/65">
              <SpaceIcon className="size-3.5" aria-hidden />
              {t(`spaces.${space}`)}
            </p>
          </div>
          <div className="flex items-center gap-1 lg:hidden">
            {space === 'patient' ? (
              <Link
                to="/patient/dossier"
                aria-label={t('nav.patient.profile')}
                className="rounded-(--radius-control) p-2 text-white/80 hover:bg-white/10 hover:text-white"
                activeProps={{ className: 'bg-white/12 text-white', 'aria-current': 'page' }}
              >
                <UserRound className="size-5" aria-hidden />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={auth.signOut}
              className="rounded-(--radius-control) p-2 text-white/80 hover:bg-white/10 hover:text-white"
              aria-label={t('auth.signOut')}
            >
              <LogOut className="size-5" aria-hidden />
            </button>
          </div>
        </div>

        <nav
          aria-label={t('nav.main')}
          className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-ink pb-[env(safe-area-inset-bottom)] lg:static lg:flex-1 lg:border-0 lg:px-3 lg:pb-0"
        >
          <ul className="flex justify-around lg:block lg:space-y-1">
            {items.map((item) => (
              <li key={item.to} className={item.desktopOnly ? 'hidden lg:block' : 'min-w-0 flex-1 lg:flex-none'}>
                <Link
                  to={item.to}
                  className="group flex flex-col items-center gap-1 px-1 py-2 text-[0.6875rem] text-white/70 outline-offset-[-2px] hover:text-white lg:flex-row lg:gap-3 lg:rounded-(--radius-control) lg:px-3 lg:py-2.5 lg:text-sm lg:hover:bg-white/8"
                  activeProps={{ className: 'text-white lg:bg-white/12 font-medium', 'aria-current': 'page' }}
                >
                  {/* On the phone the active tab carries a pill behind its icon, the platform's own convention. */}
                  <span className="rounded-full px-4 py-1 group-aria-[current=page]:bg-white/15 lg:p-0 lg:group-aria-[current=page]:bg-transparent">
                    <item.icon className="size-5 shrink-0 lg:size-4" aria-hidden />
                  </span>
                  <span className="max-w-full truncate">{t(item.label)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="hidden border-t border-white/10 px-5 py-4 lg:block">
          <p className="truncate text-sm font-medium">{auth.claims.displayName ?? auth.claims.username}</p>
          {role ? <p className="text-xs text-white/60">{t(`auth.roles.${role}`)}</p> : null}
          <button
            type="button"
            onClick={auth.signOut}
            className="mt-3 flex items-center gap-2 rounded-(--radius-control) text-xs text-white/75 underline-offset-4 hover:text-white hover:underline"
          >
            <LogOut className="size-3.5" aria-hidden />
            {t('auth.signOut')}
          </button>
        </div>
      </aside>

      <main id="contenu" tabIndex={-1} className="px-5 pt-8 pb-28 outline-none sm:px-8 lg:px-12 lg:pt-12 lg:pb-16">
        <div className="mx-auto max-w-[76rem]">{children}</div>
      </main>
    </div>
  );
}

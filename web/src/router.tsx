import { Navigate, Outlet, createRootRoute, createRoute, createRouter, lazyRouteComponent } from '@tanstack/react-router';
import { Suspense, lazy } from 'react';

import { useAuth } from '@/auth/AuthContext';
import { homeSpace, spacePath, type Space } from '@/auth/roles';
import { SignInScreen } from '@/auth/SignInScreen';
import { SpaceGuard } from '@/auth/SpaceGuard';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/layout';
import { t } from '@/i18n';

/**
 * Route tree (code-based, fully typed). Three guarded spaces, one per audience:
 *   /patient/*  → realm role `patient`
 *   /soignant/* → `medecin`, `infirmier`
 *   /admin/*    → `admin`
 * Pages are loaded lazily so each space only downloads its own code.
 */
const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: NotFound,
});

function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-xl content-center gap-4 px-6">
      <h1 className="text-xl">{t('auth.notFoundTitle')}</h1>
      <p className="text-base text-ink-soft">{t('auth.notFoundDetail')}</p>
      <div>
        <Button asChild>
          <a href="/">{t('auth.goHome')}</a>
        </Button>
      </div>
    </main>
  );
}

/** `/` sends each signed-in person to the home of their space; visitors see the sign-in screen. */
function Home() {
  const auth = useAuth();
  if (auth.status === 'loading') {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner label={t('auth.signingIn')} />
      </div>
    );
  }
  if (auth.status !== 'authenticated') return <SignInScreen />;
  const home = homeSpace(auth.claims.roles);
  // Without any known role, the guard of an arbitrary space renders the explicit "no role" screen.
  if (!home) return <SpaceGuard space="patient">{null}</SpaceGuard>;
  return <Navigate to={spacePath(home)} replace />;
}

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Home });

const spaceLayout = (space: Space) =>
  function SpaceLayout() {
    return (
      <SpaceGuard space={space}>
        <AppShell space={space}>
          <Outlet />
        </AppShell>
      </SpaceGuard>
    );
  };

// --- Patient ---------------------------------------------------------------------------------------------------------
const patientRoute = createRoute({ getParentRoute: () => rootRoute, path: 'patient', component: spaceLayout('patient') });
const patientIndex = createRoute({
  getParentRoute: () => patientRoute,
  path: '/',
  component: () => <Navigate to="/patient/accueil" replace />,
});
const patientHome = createRoute({
  getParentRoute: () => patientRoute,
  path: 'accueil',
  component: lazyRouteComponent(() => import('@/routes/patient/HomePage'), 'HomePage'),
});
const patientProfile = createRoute({
  getParentRoute: () => patientRoute,
  path: 'dossier',
  component: lazyRouteComponent(() => import('@/routes/patient/ProfilePage'), 'ProfilePage'),
});
const patientAppointments = createRoute({
  getParentRoute: () => patientRoute,
  path: 'rendez-vous',
  component: lazyRouteComponent(() => import('@/routes/patient/AppointmentsPage'), 'AppointmentsPage'),
});
const patientPrescriptions = createRoute({
  getParentRoute: () => patientRoute,
  path: 'ordonnances',
  component: lazyRouteComponent(() => import('@/routes/patient/PrescriptionsPage'), 'PrescriptionsPage'),
});
const patientCoverage = createRoute({
  getParentRoute: () => patientRoute,
  path: 'couverture',
  component: lazyRouteComponent(() => import('@/routes/patient/CoveragePage'), 'CoveragePage'),
});
const patientAssistant = createRoute({
  getParentRoute: () => patientRoute,
  path: 'assistant',
  component: lazyRouteComponent(() => import('@/routes/patient/AssistantPage'), 'AssistantPage'),
});

// --- Soignant --------------------------------------------------------------------------------------------------------
const SERVICES = ['CARDIOLOGY', 'PNEUMOLOGY', 'ENDOCRINOLOGY', 'GERIATRICS', 'EMERGENCY'] as const;
const RISKS = ['LOW', 'LOW_MEDIUM', 'MEDIUM', 'HIGH'] as const;

export interface PatientListSearch {
  service?: (typeof SERVICES)[number];
  risque?: (typeof RISKS)[number];
  pathologie?: string;
  recherche?: string;
}

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T) : undefined;
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

const AlertFeedProvider = lazy(() =>
  import('@/routes/clinician/AlertFeedProvider').then((module) => ({ default: module.AlertFeedProvider })),
);

/** The clinician space keeps one live alert feed (gRPC history + SSE) open across all its screens. */
function ClinicianLayout() {
  return (
    <SpaceGuard space="soignant">
      <AppShell space="soignant">
        <Suspense fallback={<Spinner className="py-10" />}>
          <AlertFeedProvider>
            <Outlet />
          </AlertFeedProvider>
        </Suspense>
      </AppShell>
    </SpaceGuard>
  );
}

const clinicianRoute = createRoute({ getParentRoute: () => rootRoute, path: 'soignant', component: ClinicianLayout });
const clinicianIndex = createRoute({
  getParentRoute: () => clinicianRoute,
  path: '/',
  component: () => <Navigate to="/soignant/patients" replace />,
});
const clinicianPatients = createRoute({
  getParentRoute: () => clinicianRoute,
  path: 'patients',
  // Filters live in the URL: a filtered list can be bookmarked and survives a reload.
  validateSearch: (search: Record<string, unknown>): PatientListSearch => ({
    service: oneOf(SERVICES, search.service),
    risque: oneOf(RISKS, search.risque),
    pathologie: text(search.pathologie),
    recherche: text(search.recherche),
  }),
  component: lazyRouteComponent(() => import('@/routes/clinician/PatientsPage'), 'PatientsPage'),
});
const clinicianPatient = createRoute({
  getParentRoute: () => clinicianRoute,
  path: 'patients/$patientId',
  component: lazyRouteComponent(() => import('@/routes/clinician/PatientDetailPage'), 'PatientDetailPage'),
});
const clinicianAlerts = createRoute({
  getParentRoute: () => clinicianRoute,
  path: 'alertes',
  component: lazyRouteComponent(() => import('@/routes/clinician/AlertsPage'), 'AlertsPage'),
});
const clinicianInterventions = createRoute({
  getParentRoute: () => clinicianRoute,
  path: 'interventions',
  component: lazyRouteComponent(() => import('@/routes/clinician/InterventionsPage'), 'InterventionsPage'),
});
const clinicianIntervention = createRoute({
  getParentRoute: () => clinicianRoute,
  path: 'interventions/$interventionId',
  component: lazyRouteComponent(() => import('@/routes/clinician/InterventionDetailPage'), 'InterventionDetailPage'),
});

// --- Administration --------------------------------------------------------------------------------------------------
const adminRoute = createRoute({ getParentRoute: () => rootRoute, path: 'admin', component: spaceLayout('admin') });
const adminIndex = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  component: () => <Navigate to="/admin/etat" replace />,
});
const adminStatus = createRoute({
  getParentRoute: () => adminRoute,
  path: 'etat',
  component: lazyRouteComponent(() => import('@/routes/admin/StatusPage'), 'StatusPage'),
});
const adminSimulator = createRoute({
  getParentRoute: () => adminRoute,
  path: 'simulateur',
  component: lazyRouteComponent(() => import('@/routes/admin/SimulatorPage'), 'SimulatorPage'),
});
const adminLab = createRoute({
  getParentRoute: () => adminRoute,
  path: 'laboratoire',
  component: lazyRouteComponent(() => import('@/routes/admin/ProtocolLabPage'), 'ProtocolLabPage'),
});
const adminSoap = createRoute({
  getParentRoute: () => adminRoute,
  path: 'soap',
  component: lazyRouteComponent(() => import('@/routes/admin/SoapExplorerPage'), 'SoapExplorerPage'),
});
const adminEdge = createRoute({
  getParentRoute: () => adminRoute,
  path: 'bordure',
  component: lazyRouteComponent(() => import('@/routes/admin/EdgeTranslationPage'), 'EdgeTranslationPage'),
});
const adminTools = createRoute({
  getParentRoute: () => adminRoute,
  path: 'outils',
  component: lazyRouteComponent(() => import('@/routes/admin/ToolsPage'), 'ToolsPage'),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  patientRoute.addChildren([patientIndex, patientHome, patientProfile, patientAppointments, patientPrescriptions, patientCoverage, patientAssistant]),
  clinicianRoute.addChildren([
    clinicianIndex,
    clinicianPatients,
    clinicianPatient,
    clinicianAlerts,
    clinicianInterventions,
    clinicianIntervention,
  ]),
  adminRoute.addChildren([adminIndex, adminStatus, adminSimulator, adminLab, adminSoap, adminEdge, adminTools]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  defaultPendingComponent: () => <Spinner className="py-10" />,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

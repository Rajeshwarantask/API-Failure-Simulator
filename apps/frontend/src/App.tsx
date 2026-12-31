import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "@/components/error-boundary";
import { AuthGate } from "@/components/auth-gate";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";

import { Shell } from "@/components/workspace-shell";

import {
  Route,
  Switch,
  useLocation,
  useParams,
  Router as WouterRouter,
} from "wouter";

const SettingsPage = lazy(() => import("@/pages/settings"));
const Dashboard = lazy(() =>
  import("@/pages/overview").then((m) => ({ default: m.Dashboard })),
);
const RetryLab = lazy(() =>
  import("@/pages/retry-lab").then((m) => ({ default: m.RetryLab })),
);
const Simulations = lazy(() =>
  import("@/pages/simulations").then((m) => ({ default: m.Simulations })),
);
const SimulationEditor = lazy(() =>
  import("@/pages/simulation-editor").then((m) => ({
    default: m.SimulationEditor,
  })),
);
const SimulationDetail = lazy(() =>
  import("@/pages/simulation-detail").then((m) => ({
    default: m.SimulationDetail,
  })),
);
const ExecutionInspector = lazy(() =>
  import("@/pages/executions").then((m) => ({ default: m.ExecutionInspector })),
);
const Replay = lazy(() =>
  import("@/pages/executions").then((m) => ({ default: m.Replay })),
);
const Compare = lazy(() =>
  import("@/pages/executions").then((m) => ({ default: m.Compare })),
);
const Recovery = lazy(() =>
  import("@/pages/recovery").then((m) => ({ default: m.Recovery })),
);

function Router() {
  return (
    <RoutedErrorBoundary>
      <Shell>
        <Suspense
          fallback={
            <div
              className="loading-line"
              role="status"
              aria-label="Loading page"
            />
          }
        >
          <Switch>
            <Route path="/" component={Dashboard} />
            <Route
              path="/simulations/new"
              component={() => <SimulationEditor />}
            />
            <Route
              path="/simulations/:id/edit"
              component={() => <SimulationEditor edit />}
            />
            <Route path="/simulations/:id" component={SimulationDetail} />
            <Route path="/simulations" component={Simulations} />
            <Route path="/trials" component={RetryLab} />
            <Route path="/recovery" component={Recovery} />
            <Route path="/settings" component={SettingsPage} />
            <Route
              path="/executions/:id/compare"
              component={() => {
                const params = useParams<{ id: string }>();
                return <Compare id={Number(params.id)} />;
              }}
            />
            <Route path="/executions/:id/replay" component={Replay} />
            <Route path="/executions/:id" component={ExecutionInspector} />
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </Shell>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <AuthGate>
      <AuthenticatedWorkspace />
    </AuthGate>
  );
}

function AuthenticatedWorkspace() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 0 } },
      }),
  );
  useEffect(() => () => queryClient.clear(), [queryClient]);
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

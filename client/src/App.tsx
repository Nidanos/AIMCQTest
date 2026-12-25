import { Component, useEffect, type ReactNode } from "react";
import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/useAuth";
import Dashboard from "@/pages/Dashboard";
import GenerateTest from "@/pages/GenerateTest";
import TakeTest from "@/pages/TakeTest";
import Results from "@/pages/Results";
import AiKeyPage from "@/pages/AiKeyPage";
import { NeedsAiKey } from "@/components/AiKey";
import Exam from "@/pages/Exam";
import InterviewSetup from "@/pages/InterviewSetup";
import Interview from "@/pages/Interview";
import NotFound from "@/pages/not-found";
import SSOCallback from "@/pages/SSOCallback";

// One notice covers both apps, so its text lives in a single place
const PRIVACY_URL = "https://gradplacifyr.nidanos.com/privacy";

/** Hard-redirects the browser to GradPlacifyr's login page. */
function GradPlacifyrRedirect() {
  useEffect(() => {
    window.location.href = import.meta.env.VITE_GRADPLACIFYR_LOGIN_URL;
  }, []);

  return (
    <div className="flex h-screen items-center justify-center">
      <div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
}

/** Without this, an error while drawing a page leaves the student with a blank screen. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="flex h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-bold">Something went wrong on this page</h1>
        <p className="text-muted-foreground">Your answers are kept on this device. Reload to continue.</p>
        <button className="underline" onClick={() => window.location.reload()}>Reload</button>
      </main>
    );
  }
}

function Router() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  // /sso must ALWAYS be handled by SSOCallback so a fresh ticket is
  // exchanged with the server, even when an existing session cookie
  // (e.g. for a previous user on the same browser) is already present.
  // Previously, an authenticated user hitting /sso was bounced to "/"
  // without ever sending the new ticket, which dropped Student B into
  // Student A's dashboard (Bug 2).
  if (isAuthenticated) {
    return (
      <Switch>
        <Route path="/sso" component={SSOCallback} />
        <Route path="/" component={Dashboard} />
        <Route path="/generate"><NeedsAiKey><GenerateTest /></NeedsAiKey></Route>
        <Route path="/ai-key" component={AiKeyPage} />
        <Route path="/exam/:testId" component={Exam} />
        <Route path="/test/:attemptId" component={TakeTest} />
        <Route path="/results/:attemptId" component={Results} />
        <Route path="/interview"><NeedsAiKey><InterviewSetup /></NeedsAiKey></Route>
        <Route path="/interview/:id" component={Interview} />

        {/* Authenticated 404 */}
        <Route component={NotFound} />
      </Switch>
    );
  } else {
    // --- UNAUTHENTICATED ROUTES ---
    // Only /sso is accessible; everything else sends the browser to GradPlacifyr.
    return (
      <Switch>
        <Route path="/sso" component={SSOCallback} />
        <Route component={GradPlacifyrRedirect} />
      </Switch>
    );
  }
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <ErrorBoundary><Router /></ErrorBoundary>
        <footer className="border-t py-4 text-center text-sm text-muted-foreground">
          AIMCQTest by Nidanos ·{" "}
          <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="underline">
            Privacy notice
          </a>
        </footer>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
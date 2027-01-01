import { ArrowLeft, Brain } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";

export function PageHeader() {
  return (
    <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur">
      <div className="container mx-auto flex h-16 items-center gap-4 px-6">
        <Link href="/">
          <Button variant="ghost" size="icon" aria-label="Back to dashboard" data-testid="button-back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
          <Brain className="h-5 w-5 text-primary-foreground" />
        </div>
        <span className="text-xl font-bold">AIMCQTest</span>
      </div>
    </header>
  );
}

/** For a page that couldn't load, instead of a spinner that never ends. */
export function PageError({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-background">
      <PageHeader />
      <main role="alert" className="container mx-auto max-w-3xl space-y-4 px-6 py-12">
        <h1 className="text-2xl font-bold">This page couldn't be opened</h1>
        <p className="text-muted-foreground">{message}</p>
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </main>
    </div>
  );
}

export function PageSpinner({ label }: { label: string }) {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="space-y-4 text-center">
        <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        <p className="text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

import { Loader2 } from "lucide-react";
import { AiKeyForm, needsKey } from "@/components/AiKey";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { PaperBuild } from "@/hooks/usePaper";

/** How far the AI has got with the questions a student is waiting for, and what to do if it stopped. */
export function PaperProgress({ ready, needed, build }: { ready: number; needed: number; build: PaperBuild }) {
  const note = build.isError
    ? build.error.message
    : build.failureCount > 0
      ? "Your Groq key needs a short rest. Waiting to continue."
      : "This can take a few minutes. If you leave this page, it continues from here when you come back.";
  return (
    <div className="space-y-4">
      <Progress value={(ready / needed) * 100} className="h-2" />
      <p className="text-sm text-muted-foreground" role="status">{ready} of {needed} questions ready. {note}</p>
      {needsKey(build.error) ? (
        <AiKeyForm onSaved={() => build.mutate()} />
      ) : build.isError ? (
        <Button onClick={() => build.mutate()} data-testid="button-retry-build">Continue</Button>
      ) : (
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      )}
    </div>
  );
}

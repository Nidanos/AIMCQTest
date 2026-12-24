import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { AiKeyView } from "@shared/schema";
import { PageHeader, PageSpinner } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";

const queryKey = ["/api/me/ai-key"];

/** The server asks for a key with 428, for example when Groq has refused the saved one. */
export const needsKey = (error: Error | null) => error instanceof ApiError && error.status === 428;

/** Explains how to get a free Groq key and saves it. */
export function AiKeyForm({ onSaved }: { onSaved?: () => void }) {
  const [apiKey, setApiKey] = useState("");
  const save = useMutation({
    mutationFn: async (): Promise<AiKeyView> => (await apiRequest("PUT", "/api/me/ai-key", { apiKey: apiKey.trim() })).json(),
    onSuccess: (key) => {
      setApiKey("");
      queryClient.setQueryData(queryKey, key);
      onSaved?.();
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add your free Groq key</CardTitle>
        <CardDescription>
          Your papers, marking and interviews are written by AI on your own free Groq account, so nobody else can use up your
          share. A free account is enough for a few papers and interviews a day.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>
              Open{" "}
              <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer" className="underline">console.groq.com/keys</a>{" "}
              and sign up. It is free.
            </li>
            <li>Press "Create API Key", give it any name, and copy the key. Groq shows it only once.</li>
            <li>Paste it here.</li>
          </ol>
          <div className="space-y-2">
            <Label htmlFor="ai-key">Groq key</Label>
            <Input id="ai-key" type="password" autoComplete="off" required maxLength={200} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="gsk_..." className="font-mono" data-testid="input-ai-key" />
          </div>
          {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
          <Button type="submit" disabled={!apiKey.trim() || save.isPending} data-testid="button-save-key">
            {save.isPending ? "Checking with Groq..." : "Save key"}
          </Button>
          <p className="text-sm text-muted-foreground">
            Treat it like a password and don't share it. We store it encrypted and show only its last 4 characters. You can remove
            it here, or delete it on Groq, at any time.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

/** Shows the page only to a student with a working key, and asks for one otherwise. */
export function NeedsAiKey({ children }: { children: ReactNode }) {
  const { data: key, isLoading, error } = useQuery<AiKeyView | null>({ queryKey });
  if (isLoading) return <PageSpinner label="Loading..." />;
  if (key && !key.refused) return <>{children}</>;
  return (
    <div className="min-h-screen bg-background">
      <PageHeader />
      <main className="container mx-auto max-w-3xl space-y-4 px-6 py-12">
        {error && <p role="alert" className="text-destructive">{error.message}</p>}
        {key?.refused && <p role="alert">Groq no longer accepts your key ending in {key.last4}. Please add a new one.</p>}
        <AiKeyForm />
      </main>
    </div>
  );
}

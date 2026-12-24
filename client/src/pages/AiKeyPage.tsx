import { useMutation, useQuery } from "@tanstack/react-query";
import type { AiKeyView } from "@shared/schema";
import { AiKeyForm } from "@/components/AiKey";
import { PageHeader, PageSpinner } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest, queryClient } from "@/lib/queryClient";

export default function AiKeyPage() {
  const queryKey = ["/api/me/ai-key"];
  const { data: key, isLoading } = useQuery<AiKeyView | null>({ queryKey });
  const remove = useMutation({
    mutationFn: async () => { await apiRequest("DELETE", "/api/me/ai-key"); },
    onSuccess: () => queryClient.setQueryData(queryKey, null),
  });

  if (isLoading) return <PageSpinner label="Loading..." />;
  return (
    <div className="min-h-screen bg-background">
      <PageHeader />
      <main className="container mx-auto max-w-3xl space-y-6 px-6 py-12">
        {key && (
          <Card>
            <CardHeader>
              <CardTitle>Your key ending in {key.last4}</CardTitle>
              <CardDescription>{key.refused ? "Groq no longer accepts this key. Add a new one below." : "Working. To replace it, add another one below."}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {remove.isError && <p role="alert" className="text-sm text-destructive">{remove.error.message}</p>}
              <Button variant="outline" onClick={() => remove.mutate()} disabled={remove.isPending} data-testid="button-remove-key">Remove key</Button>
              <p className="text-sm text-muted-foreground">Your papers and results stay. You need a key only to make or mark new ones.</p>
            </CardContent>
          </Card>
        )}
        <AiKeyForm />
      </main>
    </div>
  );
}

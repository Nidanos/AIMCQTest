import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useLocation } from "wouter";
import { paperPlan, SECTIONS } from "@shared/exam";
import type { Test } from "@shared/schema";
import { AiKeyForm, needsKey } from "@/components/AiKey";
import { PageHeader, PageSpinner } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, retryWhenBusy } from "@/lib/queryClient";

type Paper = Test & { questionsReady: number };

/** Builds the paper if it isn't complete yet, then shows the instructions page of the exam. */
export default function Exam({ params }: { params: { testId: string } }) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryKey = ["/api/tests", params.testId];
  const { data: paper, error } = useQuery<Paper>({ queryKey });

  const build = useMutation({
    ...retryWhenBusy,
    mutationFn: async (): Promise<Paper> => (await apiRequest("POST", `/api/tests/${params.testId}/build`)).json(),
    onSuccess: (updated) => queryClient.setQueryData(queryKey, updated),
  });
  const start = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/tests/${params.testId}/reattempt`)).json(),
    onSuccess: ({ attemptId }: { attemptId: string }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/attempts"], exact: true });
      navigate(`/test/${attemptId}`);
    },
    onError: (err: Error) => toast({ title: "Couldn't start the exam", description: err.message, variant: "destructive" }),
  });

  const missing = paper ? paper.totalQuestions - paper.questionsReady : 0;
  // One request writes one batch of questions, so keep asking until the paper is complete
  useEffect(() => {
    if (missing > 0 && !build.isPending && !build.isError) build.mutate();
  }, [missing, build.isPending, build.isError]);

  if (error) return <Message title="Paper not found" text={error.message} />;
  if (!paper) return <PageSpinner label="Loading paper..." />;

  if (missing > 0) {
    return (
      <Layout>
        <Card>
          <CardHeader>
            <CardTitle>{build.isError ? "The paper isn't finished" : "Setting your paper"}</CardTitle>
            <CardDescription>{paper.title}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Progress value={(paper.questionsReady / paper.totalQuestions) * 100} className="h-2" />
            <p className="text-sm text-muted-foreground" role="status">
              {paper.questionsReady} of {paper.totalQuestions} questions ready.{" "}
              {build.isError ? build.error.message : build.failureCount > 0 ? "Your Groq key needs a short rest. Waiting to continue." : "You can leave this page. The paper continues from here when you come back."}
            </p>
            {needsKey(build.error) ? (
              <AiKeyForm onSaved={() => build.mutate()} />
            ) : build.isError ? (
              <Button onClick={() => build.mutate()} data-testid="button-retry-build">Continue</Button>
            ) : (
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            )}
          </CardContent>
        </Card>
      </Layout>
    );
  }

  const { sections, totalMarks } = paperPlan(paper.format, paper.totalQuestions);
  return (
    <Layout>
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">{paper.title}</CardTitle>
          <CardDescription>Read the instructions before you start. The clock starts when you press the button.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <dl className="grid grid-cols-3 gap-4 text-center">
            <Fact label="Time" value={paper.durationMinutes ? `${paper.durationMinutes} min` : "No limit"} />
            <Fact label="Questions" value={paper.totalQuestions} />
            <Fact label="Marks" value={totalMarks} />
          </dl>

          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 font-medium">Section</th>
                <th className="py-2 text-right font-medium">Questions</th>
                <th className="py-2 text-right font-medium">Marks each</th>
              </tr>
            </thead>
            <tbody>
              {sections.map(({ type, count }, i) => (
                <tr key={type} className="border-b align-top">
                  <td className="py-3">
                    <div className="font-medium">{String.fromCharCode(65 + i)}. {SECTIONS[type].title}</div>
                    <div className="text-muted-foreground">{SECTIONS[type].hint}</div>
                  </td>
                  <td className="py-3 text-right">{count}</td>
                  <td className="py-3 text-right">{SECTIONS[type].marks}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="list-disc space-y-1 pl-5 text-sm">
            {paper.durationMinutes && <li>The clock keeps running if you leave or reload the page. At zero, your paper is submitted as it is.</li>}
            <li>You can move between questions in any order and mark some to review later.</li>
            <li>There is no negative marking, so attempt everything.</li>
            <li>Answers and feedback appear only after you submit. You can submit once.</li>
            {paper.format !== "objective" && (
              <li>Your written answers are sent to Groq, an AI service, to be marked with your own key. Leave out personal details.</li>
            )}
          </ul>

          <Button size="lg" className="w-full" onClick={() => start.mutate()} disabled={start.isPending} data-testid="button-start-exam">
            {start.isPending ? "Starting..." : "Start exam"}
          </Button>
        </CardContent>
      </Card>
    </Layout>
  );
}

const Fact = ({ label, value }: { label: string; value: string | number }) => (
  <div className="rounded-lg bg-muted/50 p-4">
    <dd className="text-2xl font-bold">{value}</dd>
    <dt className="text-sm text-muted-foreground">{label}</dt>
  </div>
);

const Layout = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen bg-background">
    <PageHeader />
    <main className="container mx-auto max-w-3xl px-6 py-12">{children}</main>
  </div>
);

const Message = ({ title, text }: { title: string; text: string }) => (
  <Layout>
    <h1 className="text-2xl font-bold">{title}</h1>
    <p className="text-muted-foreground">{text}</p>
  </Layout>
);

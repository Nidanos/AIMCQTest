import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { companyPattern, paperPlan, questionsThrough, SECTIONS } from "@shared/exam";
import { PageHeader, PageSpinner } from "@/components/PageHeader";
import { PaperProgress } from "@/components/PaperProgress";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { usePaper } from "@/hooks/usePaper";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

/** Builds the paper if it isn't complete yet, then shows the instructions page of the exam. */
export default function Exam({ params }: { params: { testId: string } }) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { paper, error, build } = usePaper(params.testId);

  const start = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/tests/${params.testId}/reattempt`)).json(),
    onSuccess: ({ attemptId }: { attemptId: string }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/attempts"], exact: true });
      navigate(`/test/${attemptId}`);
    },
    onError: (err: Error) => toast({ title: "Couldn't start the exam", description: err.message, variant: "destructive" }),
  });

  if (error) return <Message title="Paper not found" text={error.message} />;
  if (!paper) return <PageSpinner label="Loading paper..." />;

  const { sections, totalMarks, timedBySection } = paperPlan(paper.format, paper.totalQuestions);
  const pattern = companyPattern(paper.format);
  // With a clock per section, the later ones can still be written during the first
  const needed = timedBySection ? questionsThrough(sections, 0) : paper.totalQuestions;
  const canStart = paper.questionsReady >= needed;

  return (
    <Layout>
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">{paper.title}</CardTitle>
          <CardDescription>Read the instructions before you start. The clock starts when you press Start.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {pattern && (
            <div className="space-y-2 rounded-lg bg-muted/50 p-4 text-sm" data-testid="text-pattern-note">
              <p>
                Practice in the style of {pattern.company}'s test, with new questions written by AI. These are not past questions,
                and we are not affiliated with {pattern.company}.
              </p>
              <p>Not included: {pattern.leftOut}.</p>
              <p>
                {pattern.basedOn} Checked on {pattern.checkedOn}. Patterns change, so follow the company's own notice for your drive.
              </p>
            </div>
          )}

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
                {timedBySection && <th className="py-2 text-right font-medium">Minutes</th>}
              </tr>
            </thead>
            <tbody>
              {sections.map(({ title, type, count, minutes }, i) => (
                <tr key={title} className="border-b align-top">
                  <td className="py-3">
                    <div className="font-medium">{String.fromCharCode(65 + i)}. {title}</div>
                    <div className="text-muted-foreground">{SECTIONS[type].hint}</div>
                  </td>
                  <td className="py-3 text-right">{count}</td>
                  <td className="py-3 text-right">{SECTIONS[type].marks}</td>
                  {timedBySection && <td className="py-3 text-right">{minutes}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="list-disc space-y-1 pl-5 text-sm">
            {timedBySection && (
              <li>Each section has its own clock and closes for good when it ends. You press Start for the next one, so you can take a short break in between.</li>
            )}
            {paper.durationMinutes && <li>The clock keeps running if you leave or reload the page. {timedBySection ? "When the last section ends, " : "At zero, "}your paper is submitted as it is.</li>}
            <li>You can move between questions{timedBySection && " of a section"} in any order and mark some to review later.</li>
            <li>There is no negative marking, so attempt everything.</li>
            <li>Answers and feedback appear only after you submit. You can submit once.</li>
            {sections.some((s) => s.type !== "mcq") && (
              <li>Your written answers are sent to Groq, an AI service, to be marked with your own key. Leave out personal details.</li>
            )}
          </ul>

          {canStart ? (
            <Button size="lg" className="w-full" onClick={() => start.mutate()} disabled={start.isPending} data-testid="button-start-exam">
              {start.isPending ? "Starting..." : "Start"}
            </Button>
          ) : (
            <div className="space-y-2">
              <h2 className="font-semibold">{build.isError ? "The paper isn't finished" : timedBySection ? "Writing your first section" : "Writing your paper"}</h2>
              <PaperProgress ready={paper.questionsReady} needed={needed} build={build} />
            </div>
          )}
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

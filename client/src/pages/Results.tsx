import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Award, Brain, CheckCircle2, XCircle, Share2, RotateCcw, Home, PencilLine } from "lucide-react";
import { Link, useLocation } from "wouter";
import { MARKING_POINTS, paperPlan, sectionIndexOf } from "@shared/exam";
import type { AttemptWithDetails } from "@shared/schema";
import { AiKeyForm, needsKey } from "@/components/AiKey";
import { PageHeader } from "@/components/PageHeader";
import { apiRequest, queryClient, retryWhenBusy } from "@/lib/queryClient";
import { Plus } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export default function Results({ params }: { params: { attemptId: string } }) {
  const { toast } = useToast();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      toast({
        title: "Unauthorized",
        description: "You are logged out. Logging in again...",
        variant: "destructive",
      });
      setTimeout(() => {
        window.location.href = import.meta.env.VITE_GRADPLACIFYR_LOGIN_URL;
      }, 500);
      return;
    }
  }, [isAuthenticated, authLoading, toast]);

  const queryKey = ["/api/attempts", params.attemptId, "results"];
  const { data: result, isLoading } = useQuery<AttemptWithDetails>({
    queryKey,
    enabled: isAuthenticated,
  });

  // One request marks a few written answers, so keep asking until every answer has its marks
  const marking = useMutation({
    ...retryWhenBusy,
    mutationFn: async () => { await apiRequest("POST", `/api/attempts/${params.attemptId}/mark`); },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: ["/api/attempts"], exact: true });
    },
  });
  const awaitingMarks = !!result?.completedAt && result.percentage === null;
  useEffect(() => {
    if (awaitingMarks && !marking.isPending && !marking.isError) marking.mutate();
  }, [awaitingMarks, marking.isPending, marking.isError]);

  const reattemptMutation = useMutation({
  mutationFn: async () => {
    // We get the test ID from the results we already loaded
    const response = await apiRequest("POST", `/api/tests/${result!.test.id}/reattempt`);
    return response.json();
  },
  onSuccess: (data: any) => {
    toast({
      title: "New Attempt Created!",
      description: "Good luck on your re-attempt.",
    });
    // Navigate to the new test attempt
    navigate(`/test/${data.attemptId}`);
  },
  onError: (error: Error) => {
    toast({
      title: "Failed to Create Re-attempt",
      description: error.message || "Please try again.",
      variant: "destructive",
    });
  },
});

const handleReattempt = () => {
  reattemptMutation.mutate();
};

  if (authLoading || isLoading || !result) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center space-y-4">
          <div className="flex justify-center">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent"></div>
          </div>
          <p className="text-muted-foreground">Loading results...</p>
        </div>
      </div>
    );
  }

  const getGradeColor = (grade: string) => {
    switch (grade) {
      case "A":
      case "A+":
        return "bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/20";
      case "B":
      case "B+":
        return "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20";
      case "C":
      case "C+":
        return "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400 border-yellow-500/20";
      default:
        return "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20";
    }
  };

  const getMessage = (percentage: number) => {
    if (percentage >= 90) return "Outstanding! You've mastered this topic!";
    if (percentage >= 80) return "Excellent work! You're well-prepared!";
    if (percentage >= 70) return "Good job! Keep practicing to improve!";
    if (percentage >= 60) return "Not bad! Review the topics and try again!";
    return "Keep learning! Practice makes perfect!";
  };

  if (awaitingMarks) {
    const written = result.userAnswers.filter((a) => a.question.type !== "mcq");
    const done = written.filter((a) => a.marksAwarded !== null).length;
    return (
      <div className="min-h-screen bg-background">
        <PageHeader />
        <main className="container mx-auto max-w-3xl px-6 py-12">
          <Card>
            <CardHeader>
              <CardTitle>{marking.isError ? "Marking stopped" : "Marking your written answers"}</CardTitle>
              <CardDescription>{result.test.title}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Progress value={(done / written.length) * 100} className="h-2" />
              <p className="text-sm text-muted-foreground" role="status">
                {done} of {written.length} marked. {marking.isError ? marking.error.message : "Your paper is submitted, so you can come back to this later."}
              </p>
              {needsKey(marking.error) ? (
                <AiKeyForm onSaved={() => marking.mutate()} />
              ) : (
                marking.isError && <Button onClick={() => marking.mutate()} data-testid="button-retry-marking">Continue marking</Button>
              )}
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  const objective = result.userAnswers.filter((a) => a.question.type === "mcq");
  const correctAnswers = objective.filter((a) => a.isCorrect).length;
  // Tests taken before papers had marks count 1 for each right answer
  const marksOf = (a: AttemptWithDetails["userAnswers"][number]) => a.marksAwarded ?? (a.isCorrect ? a.question.marks : 0);
  const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
  const totalMarks = sum(result.userAnswers.map((a) => a.question.marks));
  const plan = paperPlan(result.test.format, result.test.totalQuestions);
  const sections = plan.sections.map(({ title }, index) => ({
    title,
    answers: result.userAnswers.filter((a) => sectionIndexOf(plan.sections, a.question.questionNumber) === index),
  }));
  const percentage = result.percentage || 0;

  return (
    <div className="min-h-screen bg-background">
      <PageHeader />

      <div className="container mx-auto px-6 py-8 max-w-5xl">
        {/* Results Summary */}
        <Card className="mb-8">
          <CardHeader className="text-center pb-4">
            <div className="flex justify-center mb-4">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10">
                <Award className="h-10 w-10 text-primary" />
              </div>
            </div>
            <CardTitle className="text-3xl mb-2">Test Completed!</CardTitle>
            <CardDescription className="text-lg">{result.test.title}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Score Display */}
            <div className="text-center space-y-4">
              <div>
                <div className="text-6xl font-bold text-primary mb-2" data-testid="text-final-score">
                  {percentage}%
                </div>
                <p className="text-xl text-muted-foreground">
                  {result.score} out of {totalMarks} marks
                </p>
              </div>
              <Badge className={`text-2xl px-6 py-2 ${getGradeColor(result.grade || "F")}`} data-testid="badge-grade">
                Grade: {result.grade}
              </Badge>
              <p className="text-lg font-medium">{getMessage(percentage)}</p>
            </div>

            {/* Progress Bar */}
            <div className="space-y-2">
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Marks</span>
                <span>{percentage}%</span>
              </div>
              <Progress value={percentage} className="h-3" />
            </div>

            {/* Stats Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4">
              <div className="text-center p-4 rounded-lg bg-muted/50">
                <div className="text-2xl font-bold text-primary">{correctAnswers}</div>
                <div className="text-sm text-muted-foreground">Objective right</div>
              </div>
              <div className="text-center p-4 rounded-lg bg-muted/50">
                <div className="text-2xl font-bold text-destructive">{objective.length - correctAnswers}</div>
                <div className="text-sm text-muted-foreground">Objective wrong or blank</div>
              </div>
              <div className="text-center p-4 rounded-lg bg-muted/50">
                <div className="text-2xl font-bold">{Math.floor((result.timeTaken || 0) / 60)}</div>
                <div className="text-sm text-muted-foreground">Minutes</div>
              </div>
              <div className="text-center p-4 rounded-lg bg-muted/50">
                <div className="text-2xl font-bold capitalize">{result.test.difficulty}</div>
                <div className="text-sm text-muted-foreground">Level</div>
              </div>
            </div>

            {sections.length > 1 && (
              <ul className="space-y-3">
                {sections.map(({ title, answers }) => {
                  const got = sum(answers.map(marksOf)), outOf = sum(answers.map((a) => a.question.marks));
                  return (
                    <li key={title} className="space-y-1" data-testid="section-marks">
                      <div className="flex justify-between text-sm">
                        <span>{title}</span>
                        <span>{got} / {outOf}</span>
                      </div>
                      <Progress value={(got / outOf) * 100} className="h-2" />
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-3 pt-4">
  <Link href="/" className="flex-1">
    <Button variant="outline" className="w-full" data-testid="button-dashboard">
      <Home className="mr-2 h-4 w-4" />
      Back to Dashboard
    </Button>
  </Link>

  {/* --- NEW RE-ATTEMPT BUTTON --- */}
  <Button
    onClick={handleReattempt}
    disabled={reattemptMutation.isPending}
    className="w-full flex-1"
    data-testid="button-reattempt"
  >
    <RotateCcw className="mr-2 h-4 w-4" />
    {reattemptMutation.isPending ? "Creating..." : "Re-attempt This Test"}
  </Button>

  {/* --- RENAMED "GENERATE NEW" BUTTON --- */}
  <Link href="/generate" className="flex-1">
    <Button variant="outline" className="w-full" data-testid="button-new-test">
      <Plus className="mr-2 h-4 w-4" />
      Generate New Test
    </Button>
  </Link>
</div>
          </CardContent>
        </Card>

        {/* Detailed Breakdown */}
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Detailed Breakdown</CardTitle>
            <CardDescription>
              Questions, answers and marks come from an AI and can be wrong. Check anything that looks off in your textbook.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Accordion type="single" collapsible className="w-full">
              {result.userAnswers.map((answer, index) => {
                const question = answer.question;
                const isWritten = question.type !== "mcq";
                const marks = marksOf(answer);
                const isCorrect = marks === question.marks;
                return (
                  <AccordionItem key={answer.id} value={answer.id}>
                    <AccordionTrigger className="hover:no-underline" data-testid={`accordion-question-${index}`}>
                      <div className="flex items-center gap-3 text-left flex-1">
                        <div className={`flex h-8 w-8 items-center justify-center rounded-full ${
                          isCorrect ? "bg-green-500/10" : marks > 0 ? "bg-yellow-500/10" : "bg-red-500/10"
                        }`}>
                          {isCorrect ? (
                            <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400" />
                          ) : marks > 0 ? (
                            <PencilLine className="h-5 w-5 text-yellow-700 dark:text-yellow-400" />
                          ) : (
                            <XCircle className="h-5 w-5 text-red-600 dark:text-red-400" />
                          )}
                        </div>
                        <div className="flex-1">
                          <div className="font-medium">Question {index + 1} · {marks} / {question.marks}</div>
                          <div className="text-sm text-muted-foreground line-clamp-1">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {question.questionText}
			    </ReactMarkdown>
                          </div>
                        </div>
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="pt-4 pb-6">
                      <div className="space-y-6 pl-11">
                        {/* Question */}
                        <div>
                          <h4 className="font-semibold mb-2">Question:</h4>
                          <div className="text-foreground leading-relaxed prose prose-sm max-w-none dark:prose-invert">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {question.questionText}
                            </ReactMarkdown>
                          </div>
                        </div>

                        {isWritten && (
                          <>
                            <div>
                              <h4 className="font-semibold mb-2">Your answer:</h4>
                              <p className="whitespace-pre-wrap break-words rounded-lg border p-4 text-sm">{answer.answerText ?? "Not answered."}</p>
                            </div>
                            <div data-testid={`feedback-${index}`}>
                              <h4 className="font-semibold mb-2">Examiner's feedback:</h4>
                              <p className="leading-relaxed">{answer.feedback}</p>
                            </div>
                            <div>
                              <h4 className="font-semibold mb-2">What earns marks ({question.marks / MARKING_POINTS} each):</h4>
                              <ul className="list-disc space-y-1 pl-5 text-sm">
                                {question.markingPoints?.map((point) => <li key={point}>{point}</li>)}
                              </ul>
                            </div>
                          </>
                        )}

                        {/* Options */}
                        {!isWritten && <div className="space-y-2">
                          <h4 className="font-semibold">Options:</h4>
                          {question.options.map((option, optIdx) => {
                            const isUserAnswer = answer.selectedAnswer === optIdx;
                            const isCorrectAnswer = question.correctAnswer === optIdx;
                            
                            return (
                              <div
                                key={optIdx}
                                className={`rounded-lg border-2 p-3 ${
                                  isCorrectAnswer
                                    ? "border-green-500 bg-green-500/5"
                                    : isUserAnswer
                                    ? "border-red-500 bg-red-500/5"
                                    : "border-border"
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  {isCorrectAnswer && (
                                    <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" />
                                  )}
                                  {isUserAnswer && !isCorrectAnswer && (
                                    <XCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                                  )}
                                  <div
  className={`flex-1 prose prose-sm dark:prose-invert max-w-none [&_p]:my-0 [&_pre]:my-1 ${
    isCorrectAnswer || isUserAnswer ? "font-medium" : ""
  }`}
>
  <ReactMarkdown remarkPlugins={[remarkGfm]}>{option}</ReactMarkdown>
</div>
                                  {isUserAnswer && (
                                    <Badge variant="outline" className="ml-auto">Your Answer</Badge>
                                  )}
                                  {isCorrectAnswer && (
                                    <Badge variant="outline" className="ml-auto bg-green-500/10">Correct</Badge>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>}

                        {/* AI Reasoning */}
                        <div className="rounded-lg bg-muted/50 p-4">
                          <h4 className="font-semibold mb-2 flex items-center gap-2">
                            <Brain className="h-4 w-4 text-primary" />
                            {isWritten ? "Model answer:" : "AI Explanation:"}
                          </h4>
                          <div className="prose prose-sm max-w-none text-muted-foreground dark:prose-invert">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{question.reasoning}</ReactMarkdown>
                          </div>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/PageHeader";
import { PaperProgress } from "@/components/PaperProgress";
import { CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { usePaper } from "@/hooks/usePaper";
import { Textarea } from "@/components/ui/textarea";
import { Brain, Clock, ChevronLeft, ChevronRight, Flag, LogOut, CheckCircle2 } from "lucide-react";
import { useLocation } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { isUnauthorizedError } from "@/lib/authUtils";
import { paperPlan, questionsThrough, sectionIndexOf, SECTIONS, type PaperFormat } from "@shared/exam";
import type { Question } from "@shared/schema";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type TestData = {
  attemptId: string;
  testId: string;
  testTitle: string;
  format: PaperFormat;
  totalQuestions: number;
  /** The section being sat, when each has its own clock. Null when the paper has one clock. */
  sectionIndex: number | null;
  // The server leaves these out until the test is submitted.
  questions: Omit<Question, "correctAnswer" | "reasoning" | "markingPoints">[];
  completed: boolean;
  secondsElapsed: number;
  secondsLeft: number | null; // null when the test has no time limit
};

/** An option index for objective questions, text for written ones. */
type Answers = Record<string, number | string>;

const isAnswered = (answer: number | string | undefined) => typeof answer === "number" || !!answer?.trim();

/** Answers are kept on this device until the paper is submitted, so a reload or a crash loses nothing. */
function useSavedAnswers(attemptId: string) {
  const key = `answers:${attemptId}`;
  const [answers, setAnswers] = useState<Answers>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(answers));
    } catch (err) {
      console.warn("Answers can't be kept on this device:", err);
    }
  }, [key, answers]);
  const forget = useCallback(() => localStorage.removeItem(key), [key]);
  return { answers, setAnswers, forget };
}

export default function TakeTest({ params }: { params: { attemptId: string } }) {
  const { toast } = useToast();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [, navigate] = useLocation();
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const { answers, setAnswers, forget } = useSavedAnswers(params.attemptId);
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [showSubmitDialog, setShowSubmitDialog] = useState(false);
  const [finishedSection, setFinishedSection] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);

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

  const { data: testData, dataUpdatedAt, isLoading } = useQuery<TestData>({
    queryKey: ["/api/attempts", params.attemptId],
    enabled: isAuthenticated,
  });

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const sinceLoaded = Math.max(0, Math.floor((now - dataUpdatedAt) / 1000));
  const secondsLeft = testData && testData.secondsLeft !== null ? Math.max(0, testData.secondsLeft - sinceLoaded) : null;
  const timeUp = secondsLeft === 0;

  // In a paper timed by section, the AI may still be writing the later ones
  const { paper, build } = usePaper(testData?.testId);
  const plan = testData && paperPlan(testData.format, testData.totalQuestions);
  const sectionIndex = testData?.sectionIndex ?? null;
  const nextSection = plan && sectionIndex !== null ? plan.sections[sectionIndex + 1] : undefined;

  const startSection = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", `/api/attempts/${params.attemptId}/sections/${(sectionIndex ?? 0) + 1}/start`);
      await queryClient.invalidateQueries({ queryKey: ["/api/attempts", params.attemptId], exact: true });
    },
    onSuccess: () => setCurrentQuestionIndex(0),
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("POST", `/api/attempts/${params.attemptId}/submit`, {
        answers: Object.entries(answers).map(([questionId, answer]) => ({
          questionId,
          ...(typeof answer === "number" ? { selectedAnswer: answer } : { answerText: answer }),
        })),
      });
    },
    onSuccess: () => {
      forget();
      // The dashboard caches its lists forever (staleTime: Infinity), so tell it this attempt changed
      queryClient.invalidateQueries({ queryKey: ["/api/attempts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/tests"] });
      toast({
        title: "Test Submitted!",
        description: "Opening your results...",
      });
      navigate(`/results/${params.attemptId}`);
    },
    onError: (error: Error) => {
      if (isUnauthorizedError(error)) {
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
      toast({
        title: "Submission Failed",
        description: error.message || "Failed to submit test. Please try again.",
        variant: "destructive",
      });
    },
  });

  // A real exam ends by itself. If this fails (no network), the answers stay here and the button retries.
  useEffect(() => {
    if (timeUp && !nextSection && !testData?.completed && submitMutation.isIdle) submitMutation.mutate();
  }, [timeUp, nextSection, testData?.completed, submitMutation.isIdle]);

  useEffect(() => {
    if (testData?.completed) navigate(`/results/${params.attemptId}`, { replace: true });
  }, [testData?.completed]);

  if (authLoading || isLoading || !testData || !plan || testData.completed) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center space-y-4">
          <div className="flex justify-center">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent"></div>
          </div>
          <p className="text-muted-foreground">Loading test...</p>
        </div>
      </div>
    );
  }

  if (nextSection && sectionIndex !== null && (timeUp || finishedSection === sectionIndex)) {
    const needed = questionsThrough(plan.sections, sectionIndex + 1);
    const ready = paper?.questionsReady ?? 0;
    return (
      <div className="min-h-screen bg-background">
        <PageHeader />
        <main className="container mx-auto max-w-3xl px-6 py-12">
          <Card>
            <CardHeader>
              <CardDescription>
                {timeUp ? "Time is up for" : "You finished"} {plan.sections[sectionIndex].title}. Your answers are saved.
              </CardDescription>
              <CardTitle className="text-2xl">Section {sectionIndex + 2} of {plan.sections.length}: {nextSection.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p>{nextSection.count} questions in {nextSection.minutes} minutes. The clock starts when you press Start.</p>
              {ready < needed ? (
                <PaperProgress ready={Math.max(0, ready - (needed - nextSection.count))} needed={nextSection.count} build={build} />
              ) : (
                <Button size="lg" onClick={() => startSection.mutate()} disabled={startSection.isPending} data-testid="button-start-section">
                  {startSection.isPending ? "Starting..." : "Start"}
                </Button>
              )}
              {startSection.isError && <p role="alert" className="text-sm text-destructive">{startSection.error.message}</p>}
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  // A section with its own clock is all the student sees until it ends
  const questions = testData.questions.filter(
    (q) => sectionIndex === null || sectionIndexOf(plan.sections, q.questionNumber) === sectionIndex,
  );
  const currentQuestion = questions[Math.min(currentQuestionIndex, questions.length - 1)];
  const totalQuestions = questions.length;
  const answeredCount = questions.filter((q) => isAnswered(answers[q.id])).length;
  const progress = (answeredCount / totalQuestions) * 100;

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const section = SECTIONS[currentQuestion.type];
  const sectionName = (index: number) =>
    `${plan.sections.length > 1 ? `Section ${String.fromCharCode(65 + index)}: ` : ""}${plan.sections[index].title}`;
  const groups = plan.sections
    .map((_, index) => ({ index, items: questions.map((q, idx) => ({ q, idx })).filter(({ q }) => sectionIndexOf(plan.sections, q.questionNumber) === index) }))
    .filter((group) => group.items.length > 0);
  const locked = timeUp || submitMutation.isPending;

  const setAnswer = (answer: number | string) => {
    if (!locked) setAnswers((prev) => ({ ...prev, [currentQuestion.id]: answer }));
  };

  const handleNext = () => {
    if (currentQuestionIndex < totalQuestions - 1) {
      setCurrentQuestionIndex((prev) => prev + 1);
    }
  };

  const handlePrevious = () => {
    if (currentQuestionIndex > 0) {
      setCurrentQuestionIndex((prev) => prev - 1);
    }
  };

  const handleSubmit = () => {
    setShowSubmitDialog(true);
  };

  const confirmSubmit = () => {
    setShowSubmitDialog(false);
    if (nextSection) setFinishedSection(sectionIndex);
    else submitMutation.mutate();
  };

  const isLastQuestion = currentQuestionIndex === totalQuestions - 1;
  const selectedAnswer = answers[currentQuestion.id];

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur">
        <div className="container mx-auto px-6 py-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
                <Brain className="h-5 w-5 text-primary-foreground" />
              </div>
              <div>
                <h1 className="font-bold" data-testid="text-test-title">{testData.testTitle}</h1>
                <p className="text-sm text-muted-foreground">
                  {sectionName(sectionIndexOf(plan.sections, currentQuestion.questionNumber))} · Question {currentQuestionIndex + 1} of {totalQuestions}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2" data-testid="text-timer">
                <Clock className="h-5 w-5 text-muted-foreground" />
                <span
                  className={`font-mono text-lg font-semibold ${secondsLeft !== null && secondsLeft < 300 ? "text-destructive" : ""}`}
                  aria-label={secondsLeft === null ? "Time taken" : "Time left"}
                >
                  {formatTime(secondsLeft ?? testData.secondsElapsed + sinceLoaded)}
                </span>
              </div>
              <Button
                variant="outline"
                onClick={() => navigate("/")}
                data-testid="button-save-exit"
              >
                <LogOut className="mr-2 h-4 w-4" />
                Leave
              </Button>
            </div>
          </div>
          <div className="mt-4">
            <Progress value={progress} className="h-2" data-testid="progress-test" />
            <p className="text-xs text-muted-foreground mt-2">
              {answeredCount} of {totalQuestions} answered
            </p>
          </div>
        </div>
      </header>

      <div className="container mx-auto px-6 py-8 max-w-4xl">
        {timeUp && (
          <div role="alert" className="mb-6 flex items-center justify-between gap-4 rounded-lg border border-destructive p-4">
            <span>{submitMutation.isError ? "Time is up, but your paper couldn't be sent. Your answers are safe on this device." : "Time is up. Submitting your paper..."}</span>
            {submitMutation.isError && <Button onClick={() => submitMutation.mutate()}>Submit again</Button>}
          </div>
        )}

        {/* Question Card */}
        <Card className="mb-6">
          <CardContent className="p-8">
            <div className="mb-6">
              <div className="flex items-center gap-2 mb-4">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                  {currentQuestionIndex + 1}
                </div>
                <span className="text-sm font-medium text-muted-foreground">
                  {currentQuestion.marks} {currentQuestion.marks === 1 ? "mark" : "marks"} · {section.hint}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  aria-pressed={!!flagged[currentQuestion.id]}
                  onClick={() => setFlagged((prev) => ({ ...prev, [currentQuestion.id]: !prev[currentQuestion.id] }))}
                  data-testid="button-flag"
                >
                  <Flag className={`mr-2 h-4 w-4 ${flagged[currentQuestion.id] ? "fill-current" : ""}`} />
                  {flagged[currentQuestion.id] ? "Marked for review" : "Mark for review"}
                </Button>
              </div>
              <div className="text-lg leading-relaxed" data-testid={`text-question-${currentQuestion.id}`}>
               <div className="prose prose-sm max-w-none dark:prose-invert">
                 <ReactMarkdown remarkPlugins={[remarkGfm]}>
                   {currentQuestion.questionText}
                 </ReactMarkdown>
               </div>
              </div>
            </div>

            {currentQuestion.type !== "mcq" && (
              <div className="space-y-2">
                <Textarea
                  key={currentQuestion.id}
                  aria-label="Your answer"
                  value={String(answers[currentQuestion.id] ?? "")}
                  onChange={(e) => setAnswer(e.target.value)}
                  readOnly={locked}
                  maxLength={section.maxAnswer}
                  spellCheck={currentQuestion.type !== "problem"}
                  className={`min-h-[280px] ${currentQuestion.type === "problem" ? "font-mono text-sm" : "text-base"}`}
                  data-testid="textarea-answer"
                />
                <p className="text-right text-xs text-muted-foreground">
                  {String(answers[currentQuestion.id] ?? "").split(/\s+/).filter(Boolean).length} words
                </p>
              </div>
            )}

            <div className="space-y-3">
              {currentQuestion.options.map((option, index) => {
                const isSelected = selectedAnswer === index;
                return (
                  <button
                    key={index}
                    onClick={() => setAnswer(index)}
                    aria-pressed={isSelected}
                    className={`w-full text-left rounded-lg border-2 p-4 transition-all hover-elevate active-elevate-2 ${
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "border-border"
                    }`}
                    data-testid={`button-option-${index}`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors ${
                          isSelected
                            ? "border-primary bg-primary"
                            : "border-muted-foreground"
                        }`}
                      >
                        {isSelected && (
                          <CheckCircle2 className="h-4 w-4 text-primary-foreground" />
                        )}
                      </div>
                      <div
  className={`flex-1 prose prose-sm dark:prose-invert max-w-none [&_p]:my-0 [&_pre]:my-1 ${
    isSelected ? "font-medium" : ""
  }`}
>
  <ReactMarkdown remarkPlugins={[remarkGfm]}>{option}</ReactMarkdown>
</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Navigation */}
        <div className="flex flex-col sm:flex-row gap-4 justify-between">
          <Button
            variant="outline"
            onClick={handlePrevious}
            disabled={currentQuestionIndex === 0}
            data-testid="button-previous"
          >
            <ChevronLeft className="mr-2 h-4 w-4" />
            Previous
          </Button>

          {isLastQuestion ? (
            <Button
              onClick={handleSubmit}
              disabled={submitMutation.isPending}
              size="lg"
              data-testid="button-submit-test"
            >
              {nextSection ? "Finish section" : "Submit Test"}
            </Button>
          ) : (
            <Button onClick={handleNext} data-testid="button-next">
              Next
              <ChevronRight className="ml-2 h-4 w-4" />
            </Button>
          )}
        </div>

        {/* Question Navigator */}
        <Card className="mt-8">
          <CardContent className="p-6">
            <h3 className="font-semibold mb-4">Question Navigator</h3>
            {groups.map(({ index, items }) => (
              <div key={index} className="mb-4">
                {groups.length > 1 && <p className="mb-2 text-sm text-muted-foreground">{sectionName(index)}</p>}
                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
                  {items.map(({ q, idx }) => (
                    <button
                      key={q.id}
                      onClick={() => setCurrentQuestionIndex(idx)}
                      aria-label={`Question ${idx + 1}${isAnswered(answers[q.id]) ? ", answered" : ""}${flagged[q.id] ? ", marked for review" : ""}`}
                      aria-current={idx === currentQuestionIndex}
                      className={`relative h-10 rounded-lg border-2 font-medium transition-all hover-elevate ${
                        idx === currentQuestionIndex
                          ? "border-primary bg-primary text-primary-foreground"
                          : isAnswered(answers[q.id])
                          ? "border-primary/50 bg-primary/10"
                          : "border-border"
                      }`}
                      data-testid={`button-nav-${idx}`}
                    >
                      {idx + 1}
                      {flagged[q.id] && <Flag className="absolute right-1 top-1 h-3 w-3 fill-current" />}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!isLastQuestion && (
              <Button variant="outline" onClick={handleSubmit} disabled={submitMutation.isPending} data-testid="button-submit-early">
                {nextSection ? "Finish section" : "Submit paper"}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Submit Confirmation Dialog */}
      <AlertDialog open={showSubmitDialog} onOpenChange={setShowSubmitDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{nextSection ? "Finish this section?" : "Submit Test?"}</AlertDialogTitle>
            <AlertDialogDescription>
              You have answered {answeredCount} out of {totalQuestions} questions.
              {answeredCount < totalQuestions && (
                <span className="block mt-2 text-destructive font-medium">
                  Warning: You have {totalQuestions - answeredCount} unanswered questions.
                </span>
              )}
              <span className="block mt-2">
                {nextSection ? "You can't come back to it once the next section starts." : "Are you sure you want to submit? This action cannot be undone."}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-submit">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmSubmit} data-testid="button-confirm-submit">
              {nextSection ? "Finish section" : "Submit Test"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

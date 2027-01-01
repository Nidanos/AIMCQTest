import { useMemo } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Brain, KeyRound, LogOut, Mic, Plus, Clock, Target, TrendingUp, Award } from "lucide-react";
import { Link } from "wouter";
import { ROUND_LABELS } from "@shared/exam";
import type { Interview, TestAttempt, Test } from "@shared/schema";
import { PageError } from "@/components/PageHeader";
import { apiRequest, AUTH_USER, queryClient } from "@/lib/queryClient";

type AttemptWithTest = TestAttempt & { test: Test };

export default function Dashboard() {
  const { toast } = useToast();
  const { user } = useAuth();

  const { data: attempts = [], isLoading: attemptsLoading, error: attemptsError } = useQuery<AttemptWithTest[]>({ queryKey: ["/api/attempts"] });
  const { data: tests = [], isLoading: testsLoading, error: testsError } = useQuery<Test[]>({ queryKey: ["/api/tests"] });

  const { data: interviews = [] } = useQuery<Omit<Interview, "report" | "background">[]>({
    queryKey: ["/api/interviews"],
  });

  // One row per generated test, joined to the attempt that best represents it.
  // Preference order for which attempt to show on the card:
  //   1. Best *completed* attempt (highest percentage) — gives the user their best score.
  //   2. Most recent in-progress attempt — so half-finished tests don't disappear.
  //   3. null — test exists but was never started (auto-attempt creation failed, etc.).
  // `unfinished` is a newer re-attempt that is still open, so it can be continued.
  type DashboardRow = { test: Test; attempt: AttemptWithTest | null; unfinished: AttemptWithTest | null };

  const dashboardRows: DashboardRow[] = useMemo(() => {
    if (attemptsLoading || testsLoading) return [];

    // Bucket every attempt under its test ID so we don't do an O(n*m) scan below.
    const byTest = new Map<string, AttemptWithTest[]>();
    for (const a of attempts) {
      const list = byTest.get(a.test.id) ?? [];
      list.push(a);
      byTest.set(a.test.id, list);
    }

    const pick = (list: AttemptWithTest[]): AttemptWithTest | null => {
      if (list.length === 0) return null;
      const completed = list.filter((a) => a.completedAt);
      if (completed.length > 0) {
        return completed.reduce((best, a) =>
          (a.percentage || 0) > (best.percentage || 0) ? a : best
        );
      }
      // No completed attempts → take the most recently started in-progress one.
      return list.reduce((latest, a) =>
        new Date(a.startedAt || 0).getTime() > new Date(latest.startedAt || 0).getTime()
          ? a
          : latest
      );
    };

    // Drive off `tests` (the master list), not `attempts`, so tests with zero
    // attempts still get a row.
    const lastUsed = ({ test }: DashboardRow) => new Date(byTest.get(test.id)?.[0].startedAt ?? test.createdAt ?? 0).getTime();
    return tests
      .map((test) => {
        const list = byTest.get(test.id) ?? []; // newest first
        const attempt = pick(list);
        return { test, attempt, unfinished: attempt?.completedAt && !list[0].completedAt ? list[0] : null };
      })
      .sort((a, b) => lastUsed(b) - lastUsed(a));
  }, [attempts, tests, attemptsLoading, testsLoading]);

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/auth/logout");
    },
    // The router then opens the login page, which drops everything held in memory
    onSuccess: () => queryClient.setQueryData(AUTH_USER, null),
    onError: () => {
      toast({
        title: "Logout Failed",
        description: "An error occurred. Please try again.",
        variant: "destructive",
      });
    },
  });

  const handleLogout = () => {
    logoutMutation.mutate();
  };

  const error = attemptsError ?? testsError;
  if (error) return <PageError message={error.message} />;

  const totalAttempts = attempts.length;
  const marked = attempts.filter((a) => a.percentage !== null);
  const averageScore = marked.length > 0
    ? Math.round(marked.reduce((sum, a) => sum + (a.percentage || 0), 0) / marked.length)
    : 0;
  const completedTests = attempts.filter(a => a.completedAt).length;
  const bestScore = attempts.length > 0
    ? Math.max(...attempts.map(a => a.percentage || 0))
    : 0;

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur">
        <div className="container mx-auto flex h-16 items-center justify-between px-6">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
              <Brain className="h-5 w-5 text-primary-foreground" />
            </div>
            <span className="text-xl font-bold">AIMCQTest</span>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-3">
              {user?.profileImageUrl ? (
                <img
                  src={user.profileImageUrl}
                  alt="Profile"
                  className="h-8 w-8 rounded-full object-cover"
                  data-testid="img-profile"
                />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-medium text-primary-foreground">
                  {user?.firstName?.[0] || user?.email?.[0] || "U"}
                </div>
              )}
              <span className="text-sm font-medium hidden sm:inline" data-testid="text-username">
                {user?.firstName || user?.email?.split("@")[0] || "User"}
              </span>
            </div>
            <Link href="/ai-key">
              <Button variant="ghost" size="sm" data-testid="button-ai-key">
                <KeyRound className="h-5 w-5 sm:mr-2" />
                <span className="sr-only sm:not-sr-only">AI key</span>
              </Button>
            </Link>
            <Button variant="ghost" size="icon" onClick={handleLogout} disabled={logoutMutation.isPending} aria-label="Log out" data-testid="button-logout">
              <LogOut className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </header>

      <div className="container mx-auto px-6 py-8 max-w-7xl">
        {/* Welcome Section */}
        <div className="mb-8 space-y-2">
          <h1 className="text-4xl font-bold" data-testid="text-welcome">
            Welcome back, {user?.firstName || "there"}!
          </h1>
          <p className="text-xl text-muted-foreground">
            Ready to practice? Generate a new test or review your past attempts.
          </p>
        </div>

        {/* Stats Cards */}
        <div className="grid gap-6 mb-8 md:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Attempts</CardTitle>
              <Target className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="text-total-attempts">{totalAttempts}</div>
              <p className="text-xs text-muted-foreground">
                {completedTests} completed
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Average Score</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="text-average-score">{averageScore}%</div>
              <p className="text-xs text-muted-foreground">
                Across all tests
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Best Score</CardTitle>
              <Award className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="text-best-score">{bestScore}%</div>
              <p className="text-xs text-muted-foreground">
                Personal best
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Time Spent</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="text-time-spent">
                {Math.round(attempts.reduce((sum, a) => sum + (a.timeTaken || 0), 0) / 60)}m
              </div>
              <p className="text-xs text-muted-foreground">
                Total practice time
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Action Button */}
        <div className="mb-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/generate">
            <Button size="lg" className="w-full sm:w-auto" data-testid="button-generate-test">
              <Plus className="mr-2 h-5 w-5" />
              New practice paper
            </Button>
          </Link>
          <Link href="/interview">
            <Button size="lg" variant="outline" className="w-full sm:w-auto" data-testid="button-new-interview">
              <Mic className="mr-2 h-5 w-5" />
              Mock interview
            </Button>
          </Link>
        </div>

        {interviews.length > 0 && (
          <Card className="mb-8">
            <CardHeader>
              <CardTitle className="text-2xl">Mock Interviews</CardTitle>
            </CardHeader>
            <CardContent className="divide-y">
              {interviews.map((i) => (
                <Link key={i.id} href={`/interview/${i.id}`} className="flex items-center justify-between gap-4 py-4 hover-elevate" data-testid={`link-interview-${i.id}`}>
                  <div>
                    <div className="font-semibold">{i.role}{i.company ? ` (${i.company})` : ""}</div>
                    <div className="text-sm text-muted-foreground">{ROUND_LABELS[i.round]}</div>
                  </div>
                  <div className={i.completedAt ? "text-2xl font-bold" : "text-sm text-muted-foreground"}>
                    {i.completedAt ? `${i.score}%` : "Not finished"}
                  </div>
                </Link>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Test History */}
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Test History</CardTitle>
            <CardDescription>
              Your best score for each test you've completed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {attemptsLoading || testsLoading ? (
              <div className="space-y-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-20 rounded-lg bg-muted animate-pulse"></div>
                ))}
              </div>
            ) : dashboardRows.length === 0 ? (
              <div className="text-center py-12 space-y-4">
                <div className="flex justify-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted">
                    <Target className="h-8 w-8 text-muted-foreground" />
                  </div>
                </div>
                <div className="space-y-2">
                  <h3 className="text-lg font-semibold">No tests yet</h3>
                  <p className="text-muted-foreground max-w-md mx-auto">
                    Generate your first AI-powered test to start practicing for your technical interviews
                  </p>
                </div>
                <Link href="/generate">
                  <Button data-testid="button-empty-generate">
                    <Plus className="mr-2 h-4 w-4" />
                    Create Your First Test
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                {dashboardRows.map(({ test, attempt, unfinished }) => {
                  const isCompleted = !!attempt?.completedAt;
                  const isInProgress = !!attempt && !isCompleted;
                  // An unfinished paper continues from its own page, a running attempt from the test
                  const href = isCompleted ? `/results/${attempt.id}` : isInProgress ? `/test/${attempt.id}` : `/exam/${test.id}`;
                  const card = (
                    <Card
                      className="hover-elevate active-elevate-2 cursor-pointer"
                      data-testid={`card-test-${test.id}`}
                    >
                      <CardContent className="p-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-1 flex-1">
                            <h4 className="font-semibold text-lg" data-testid={`text-test-title-${test.id}`}>
                              {test.title}
                            </h4>
                            <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                              <span className="capitalize">{test.difficulty}</span>
                              <span>•</span>
                              <span>{test.totalQuestions} questions</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-6">
                            {isCompleted && attempt.percentage === null ? (
                              <div className="text-sm font-medium">Being marked</div>
                            ) : isCompleted && attempt ? (
                              <>
                                <div className="text-right">
                                  <div className="text-2xl font-bold" data-testid={`text-score-${test.id}`}>
                                    {attempt.percentage}%
                                  </div>
                                  <div className="text-xs text-muted-foreground">
                                    Grade: {attempt.grade}
                                  </div>
                                </div>
                                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                                  <Award className="h-6 w-6 text-primary" />
                                </div>
                              </>
                            ) : isInProgress ? (
                              <div className="text-sm font-medium text-amber-600 dark:text-amber-400">
                                In Progress
                              </div>
                            ) : (
                              <div className="text-sm text-muted-foreground">
                                Not Started
                              </div>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                  return (
                    <div key={test.id}>
                      <Link href={href}>{card}</Link>
                      {unfinished && (
                        <Link href={`/test/${unfinished.id}`} className="inline-block px-6 py-3 text-sm font-medium underline" data-testid={`link-continue-${test.id}`}>
                          Continue your unfinished re-attempt
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

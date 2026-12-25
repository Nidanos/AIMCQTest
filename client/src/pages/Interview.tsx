import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Keyboard, Mic } from "lucide-react";
import { Link } from "wouter";
import { INTERVIEW_QUESTIONS, MAX_ANSWER_SECONDS, MAX_TYPED_ANSWER, ROUND_LABELS } from "@shared/exam";
import type { InterviewWithTurns } from "@shared/schema";
import { AiKeyForm, needsKey } from "@/components/AiKey";
import { PageError, PageHeader, PageSpinner } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient, retryWhenBusy } from "@/lib/queryClient";
import { record, speak, stopSpeaking } from "@/lib/voice";

const MIN_ANSWERS = 3; // the server needs this many to write an evaluation

export default function Interview({ params }: { params: { id: string } }) {
  const queryKey = ["/api/interviews", params.id];
  const { data: interview, error } = useQuery<InterviewWithTurns>({ queryKey });
  const [ended, setEnded] = useState(false);
  const update = (updated: InterviewWithTurns) => queryClient.setQueryData(queryKey, updated);

  if (error && !interview) return <PageError message={error.message} />;
  if (!interview) return <PageSpinner label="Loading interview..." />;
  if (interview.completedAt) return <Layout><Report interview={interview} /></Layout>;

  const answered = interview.turns.filter((t) => t.answer !== null).length;
  if (ended || answered === INTERVIEW_QUESTIONS) return <Layout><Evaluating interview={interview} onDone={update} /></Layout>;
  return <Layout><Room interview={interview} answered={answered} onUpdate={update} onEnd={() => setEnded(true)} /></Layout>;
}

const Layout = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen bg-background">
    <PageHeader />
    <main className="container mx-auto max-w-3xl px-6 py-12">{children}</main>
  </div>
);

type RoomProps = { interview: InterviewWithTurns; answered: number; onUpdate: (i: InterviewWithTurns) => void; onEnd: () => void };

function Room({ interview, answered, onUpdate, onEnd }: RoomProps) {
  const [mode, setMode] = useState<"voice" | "typed" | null>(null);
  const [micError, setMicError] = useState(false);
  const [phase, setPhase] = useState<"asking" | "answering">("asking");
  const [secondsLeft, setSecondsLeft] = useState(MAX_ANSWER_SECONDS);
  const [text, setText] = useState("");
  const stream = useRef<MediaStream | null>(null);
  const stopRecording = useRef<(() => Promise<Blob>) | null>(null);

  const turn = interview.turns[interview.turns.length - 1];
  // The answer was saved but the next question failed: sending anything for this turn only asks for the question again
  const questionMissing = turn.answer !== null;

  const send = useMutation({
    ...retryWhenBusy,
    mutationFn: async (answer: Blob | { text: string } | undefined): Promise<InterviewWithTurns> =>
      (await apiRequest("POST", `/api/interviews/${interview.id}/turns/${turn.turnNumber}/answer`, answer)).json(),
    onSuccess: (updated) => {
      setText("");
      onUpdate(updated);
    },
  });

  const startAnswer = () => {
    stopSpeaking();
    setSecondsLeft(MAX_ANSWER_SECONDS);
    try {
      if (stream.current) stopRecording.current = record(stream.current);
      setPhase("answering");
    } catch (err) {
      // For example a headset that was unplugged: go back to the choice of microphone or typing
      console.warn("Recording can't start:", err);
      setMicError(true);
      setMode(null);
    }
  };

  const finishAnswer = async () => {
    if (mode === "typed") return send.mutate({ text });
    const stop = stopRecording.current;
    stopRecording.current = null;
    if (stop) send.mutate(await stop());
  };

  // The interviewer asks, then it is the candidate's turn, without a click in between
  useEffect(() => {
    if (!mode || questionMissing) return;
    let left = false;
    setPhase("asking");
    speak(turn.question).then(() => {
      if (!left && !stopRecording.current) startAnswer();
    });
    return () => {
      left = true;
      stopSpeaking();
    };
  }, [mode, turn.id, questionMissing]);

  const recording = mode === "voice" && phase === "answering" && !send.isPending && !send.isError;
  useEffect(() => {
    if (!recording) return;
    const interval = setInterval(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearInterval(interval);
  }, [recording]);
  useEffect(() => {
    if (recording && secondsLeft <= 0) finishAnswer();
  }, [recording, secondsLeft]);

  // Turn the microphone off when the candidate leaves the room
  useEffect(() => () => stream.current?.getTracks().forEach((track) => track.stop()), []);

  const joinWithVoice = async () => {
    setMicError(false);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      setMode("voice");
    } catch {
      setMicError(true);
    }
  };

  const title = `${interview.role}${interview.company ? ` at ${interview.company}` : ""}`;
  if (!mode) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">{title}</CardTitle>
          <CardDescription>{ROUND_LABELS[interview.round]}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            {answered > 0
              ? `You have answered ${answered} of ${INTERVIEW_QUESTIONS} questions. The interview continues where you left it.`
              : "The interviewer starts as soon as you join. Turn your sound on and answer as you would in the real interview."}
          </p>
          {micError && (
            <p role="alert" className="text-sm text-destructive">
              The microphone isn't available. Allow it in your browser's site settings and try again, or type your answers.
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button size="lg" onClick={joinWithVoice} data-testid="button-join-voice"><Mic className="mr-2 h-5 w-5" />Join with microphone</Button>
            <Button size="lg" variant="outline" onClick={() => setMode("typed")} data-testid="button-join-typed"><Keyboard className="mr-2 h-5 w-5" />Type my answers</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const status = send.isPending
    ? "The interviewer is thinking..."
    : phase === "asking"
      ? "The interviewer is speaking"
      : mode === "voice"
        ? `Your turn. Recording, ${Math.floor(secondsLeft / 60)}:${String(Math.max(0, secondsLeft % 60)).padStart(2, "0")} left`
        : "Your turn";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>Question {turn.turnNumber} of {INTERVIEW_QUESTIONS}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-xl leading-relaxed" data-testid="text-interview-question">{turn.question}</p>

        {needsKey(send.error) ? (
          <AiKeyForm onSaved={() => send.mutate(questionMissing ? undefined : send.variables)} />
        ) : send.isError ? (
          <div role="alert" className="space-y-3 rounded-lg border border-destructive p-4">
            <p>{send.error.message}</p>
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => send.mutate(questionMissing ? undefined : send.variables)} data-testid="button-send-again">Send again</Button>
              {mode === "voice" && !questionMissing && <Button variant="outline" onClick={() => { send.reset(); startAnswer(); }}>Record again</Button>}
            </div>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 font-medium">
            {recording && <span className="h-3 w-3 animate-pulse rounded-full bg-destructive" />}
            {questionMissing && !send.isPending ? "Your last answer is saved." : status}
          </p>
        )}

        {mode === "typed" && !questionMissing && (
          <Textarea aria-label="Your answer" value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_TYPED_ANSWER} readOnly={send.isPending} className="min-h-[180px] text-base" data-testid="textarea-interview-answer" />
        )}

        <div className="flex flex-wrap gap-3">
          {questionMissing && !send.isPending && !send.isError && (
            <Button size="lg" onClick={() => send.mutate(undefined)}>Continue the interview</Button>
          )}
          {!questionMissing && !send.isPending && !send.isError && (
            phase === "asking" && mode === "voice"
              ? <Button size="lg" variant="outline" onClick={startAnswer} data-testid="button-start-answer">Answer now</Button>
              : <Button size="lg" onClick={finishAnswer} disabled={mode === "typed" && !text.trim()} data-testid="button-finish-answer">I've finished my answer</Button>
          )}
          {answered >= MIN_ANSWERS && (
            <Button size="lg" variant="ghost" onClick={onEnd} disabled={send.isPending} data-testid="button-end-interview">End and get my evaluation</Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Evaluating({ interview, onDone }: { interview: InterviewWithTurns; onDone: (i: InterviewWithTurns) => void }) {
  const evaluate = useMutation({
    ...retryWhenBusy,
    mutationFn: async (): Promise<InterviewWithTurns> => (await apiRequest("POST", `/api/interviews/${interview.id}/report`)).json(),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["/api/interviews"], exact: true });
      onDone(updated);
    },
  });
  useEffect(() => evaluate.mutate(), []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{evaluate.isError ? "The evaluation isn't ready" : "Thank you, that was the interview"}</CardTitle>
        <CardDescription role="status">
          {evaluate.isError ? evaluate.error.message : "Your evaluation is being written. This takes a few seconds."}
        </CardDescription>
      </CardHeader>
      {evaluate.isError && (
        <CardContent>
          {needsKey(evaluate.error) ? (
            <AiKeyForm onSaved={() => evaluate.mutate()} />
          ) : (
            <Button onClick={() => evaluate.mutate()} data-testid="button-retry-report">Try again</Button>
          )}
        </CardContent>
      )}
    </Card>
  );
}

function Report({ interview }: { interview: InterviewWithTurns }) {
  const { report, turns, score } = interview;
  if (!report) return null;
  const answered = turns.filter((t) => t.answer !== null);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">{interview.role}{interview.company ? ` at ${interview.company}` : ""}</CardTitle>
          <CardDescription>{ROUND_LABELS[interview.round]} · {answered.length} of {INTERVIEW_QUESTIONS} questions answered</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="text-5xl font-bold" data-testid="text-interview-score">{score}%</div>
          <p className="leading-relaxed">{report.summary}</p>
          <p className="text-sm text-muted-foreground">Written by an AI, which can be wrong. Use it to practise, not as a verdict on you.</p>
          <PointList title="What went well" points={report.strengths} />
          <PointList title="Work on this next" points={report.improvements} />
          <Link href="/interview"><Button>New mock interview</Button></Link>
        </CardContent>
      </Card>
      {answered.map((turn) => {
        const result = report.answers.find((a) => a.turnNumber === turn.turnNumber);
        return (
          <Card key={turn.id}>
            <CardHeader>
              <CardDescription>Question {turn.turnNumber} · {result?.score} / 10</CardDescription>
              <CardTitle className="text-lg leading-relaxed">{turn.question}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Part title="You said" text={turn.answer ?? ""} />
              <Part title="Feedback" text={result?.feedback ?? ""} />
              <Part title="A stronger answer" text={result?.betterAnswer ?? ""} />
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

const PointList = ({ title, points }: { title: string; points: string[] }) => (
  <section>
    <h2 className="mb-2 font-semibold">{title}</h2>
    <ul className="list-disc space-y-1 pl-5">{points.map((p) => <li key={p}>{p}</li>)}</ul>
  </section>
);

const Part = ({ title, text }: { title: string; text: string }) => (
  <section>
    <h3 className="mb-1 text-sm font-semibold">{title}</h3>
    <p className="whitespace-pre-wrap break-words leading-relaxed">{text}</p>
  </section>
);

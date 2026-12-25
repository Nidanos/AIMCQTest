import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { INTERVIEW_QUESTIONS, INTERVIEW_ROUNDS, MAX_ANSWER_SECONDS, ROUND_LABELS, type InterviewRound } from "@shared/exam";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";

export default function InterviewSetup() {
  const [, navigate] = useLocation();
  const [role, setRole] = useState("");
  const [company, setCompany] = useState("");
  const [round, setRound] = useState<InterviewRound>("mixed");
  const [difficulty, setDifficulty] = useState("medium");
  const [background, setBackground] = useState("");
  const [agreed, setAgreed] = useState(false);

  const create = useMutation({
    mutationFn: async (): Promise<{ id: string }> => {
      const body = { role, company, round, difficulty, background, agreedToVoiceNotice: agreed };
      return (await apiRequest("POST", "/api/interviews", body)).json();
    },
    onSuccess: ({ id }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/interviews"], exact: true });
      navigate(`/interview/${id}`);
    },
  });

  return (
    <div className="min-h-screen bg-background">
      <PageHeader />
      <main className="container mx-auto max-w-3xl px-6 py-12">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Mock interview</CardTitle>
            <CardDescription>
              {INTERVIEW_QUESTIONS} spoken questions, about 15 minutes. The interviewer follows up on what you say, and you get
              your evaluation only at the end.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
              <div className="space-y-2">
                <Label htmlFor="role">Role you are interviewing for *</Label>
                <Input id="role" required maxLength={100} value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g., Junior Java Developer" data-testid="input-role" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company">Company (optional)</Label>
                <Input id="company" maxLength={100} value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g., Infosys" />
              </div>
              <div className="grid gap-6 sm:grid-cols-2">
                <Choice id="round" label="Round" value={round} onChange={(v) => setRound(v as InterviewRound)} options={INTERVIEW_ROUNDS.map((r) => [r, ROUND_LABELS[r]])} />
                <Choice id="difficulty" label="Difficulty" value={difficulty} onChange={setDifficulty} options={[["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"]]} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="background">Your skills and projects (optional)</Label>
                <Textarea id="background" maxLength={1500} className="min-h-[120px]" value={background} onChange={(e) => setBackground(e.target.value)} placeholder="Paste the skills and projects part of your resume. The interviewer will ask about them." />
                <p className="text-sm text-muted-foreground">Leave out your phone number, address and other personal details.</p>
              </div>
              <div className="flex items-start gap-3 rounded-lg bg-muted/50 p-4">
                <Checkbox id="agree" checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} className="mt-1" data-testid="checkbox-voice" />
                <Label htmlFor="agree" className="font-normal leading-relaxed">
                  I agree that my voice is sent to Groq, an AI service, with my own key, to be turned into text. This app does not keep the
                  recording. The text of my answers and the evaluation are saved in my account. You can also type your
                  answers instead of speaking.
                </Label>
              </div>
              {create.isError && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
              <Button type="submit" size="lg" className="w-full" disabled={!agreed || !role.trim() || create.isPending} data-testid="button-create-interview">
                {create.isPending ? "Preparing..." : "Continue"}
              </Button>
              <p className="text-sm text-muted-foreground">
                Find a quiet place. You have up to {MAX_ANSWER_SECONDS / 60} minutes for each answer.
              </p>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

type ChoiceProps = { id: string; label: string; value: string; onChange: (value: string) => void; options: [string, string][] };

const Choice = ({ id, label, value, onChange, options }: ChoiceProps) => (
  <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>
);

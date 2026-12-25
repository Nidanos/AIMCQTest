import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Test } from "@shared/schema";
import { apiRequest, queryClient, retryWhenBusy } from "@/lib/queryClient";

type Paper = Test & { questionsReady: number };

/** Loads a paper and keeps asking for its next questions until it is complete. */
export function usePaper(testId: string | undefined) {
  const queryKey = ["/api/tests", testId];
  const { data: paper, error } = useQuery<Paper>({ queryKey, enabled: !!testId });
  const build = useMutation({
    ...retryWhenBusy,
    mutationFn: async (): Promise<Paper> => (await apiRequest("POST", `/api/tests/${testId}/build`)).json(),
    onSuccess: (updated) => queryClient.setQueryData(queryKey, updated),
  });

  const missing = paper ? paper.totalQuestions - paper.questionsReady : 0;
  // One request writes one batch of questions
  useEffect(() => {
    if (missing > 0 && !build.isPending && !build.isError) build.mutate();
  }, [missing, build.isPending, build.isError]);

  return { paper, error, build };
}
export type PaperBuild = ReturnType<typeof usePaper>["build"];

CREATE UNIQUE INDEX "questions_number_idx" ON "questions" USING btree ("test_id","question_number");--> statement-breakpoint
CREATE INDEX "test_attempts_user_id_idx" ON "test_attempts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tests_user_id_idx" ON "tests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_answers_attempt_id_idx" ON "user_answers" USING btree ("attempt_id");
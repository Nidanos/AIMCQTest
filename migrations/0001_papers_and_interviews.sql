CREATE TABLE "interview_turns" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"interview_id" varchar NOT NULL,
	"turn_number" integer NOT NULL,
	"question" text NOT NULL,
	"answer" text
);
--> statement-breakpoint
CREATE TABLE "interviews" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"role" text NOT NULL,
	"company" text,
	"round" varchar(20) NOT NULL,
	"difficulty" varchar(20) NOT NULL,
	"background" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp,
	"score" integer,
	"report" jsonb
);
--> statement-breakpoint
ALTER TABLE "questions" ALTER COLUMN "correct_answer" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "type" varchar(10) DEFAULT 'mcq' NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "marks" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "marking_points" jsonb;--> statement-breakpoint
ALTER TABLE "tests" ADD COLUMN "format" varchar(20) DEFAULT 'objective' NOT NULL;--> statement-breakpoint
ALTER TABLE "tests" ADD COLUMN "duration_minutes" integer;--> statement-breakpoint
ALTER TABLE "user_answers" ADD COLUMN "answer_text" text;--> statement-breakpoint
ALTER TABLE "user_answers" ADD COLUMN "marks_awarded" integer;--> statement-breakpoint
ALTER TABLE "user_answers" ADD COLUMN "feedback" text;--> statement-breakpoint
ALTER TABLE "interview_turns" ADD CONSTRAINT "interview_turns_interview_id_interviews_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interview_turns_number_idx" ON "interview_turns" USING btree ("interview_id","turn_number");--> statement-breakpoint
CREATE INDEX "interviews_user_id_idx" ON "interviews" USING btree ("user_id");
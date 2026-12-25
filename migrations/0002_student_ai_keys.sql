CREATE TABLE "ai_keys" (
	"user_id" varchar PRIMARY KEY NOT NULL,
	"sealed_key" text NOT NULL,
	"last4" varchar(4) NOT NULL,
	"refused" boolean DEFAULT false NOT NULL,
	"added_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_keys" ADD CONSTRAINT "ai_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
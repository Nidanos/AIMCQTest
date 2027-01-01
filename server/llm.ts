import OpenAI, { toFile } from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import type { z } from "zod";

/** Set by whoever runs the server, never by a student, so a key only ever goes to this address. */
const BASE_URL = process.env.OPENAI_BASE_URL || "https://api.groq.com/openai/v1";
const MODEL = process.env.OPENAI_MODEL || "openai/gpt-oss-120b";
const SPEECH_MODEL = process.env.SPEECH_MODEL || "whisper-large-v3-turbo";
// Thinking counts towards the per-minute token limit, so keep it short. Qwen can turn it off with "none",
// which the SDK's type doesn't list; gpt-oss always thinks and refuses "none".
const THINKS = MODEL.includes("gpt-oss");
const REASONING_EFFORT = (process.env.OPENAI_REASONING_EFFORT || (THINKS ? "low" : "none")) as OpenAI.ReasoningEffort;

/** A client for one student's key. Limits are mostly per minute, and the SDK waits as long as Retry-After says. */
export const clientFor = (apiKey: string) => new OpenAI({ apiKey, baseURL: BASE_URL, maxRetries: 3, timeout: 60_000 });

/** The AI service failed or is out of allowance. The message is safe to show to a student. */
export class AiUnavailableError extends Error {
  /** `busy` means the same call is likely to work a little later, so the page waits and asks again by itself. */
  constructor(message: string, readonly busy = false) {
    super(message);
  }
}

/** Groq no longer accepts the student's key. */
export class KeyRefusedError extends Error {
  constructor(readonly last4: string) {
    super("Groq refused your key. Add a new one to continue. Your work is saved.");
  }
}

function toAiError(err: unknown, ai: OpenAI): Error {
  // An error text can quote the key it was given
  const reason = (err instanceof Error ? err.message : String(err)).replaceAll(ai.apiKey, "[key]");
  console.error("AI call failed:", reason);
  if (err instanceof OpenAI.AuthenticationError) return new KeyRefusedError(ai.apiKey.slice(-4));
  if (err instanceof OpenAI.PermissionDeniedError || err instanceof OpenAI.NotFoundError) {
    return new AiUnavailableError(`Your Groq account doesn't allow the AI models we need (${MODEL} and ${SPEECH_MODEL}). Allow them in Groq's settings. Your work is saved.`);
  }
  if (err instanceof OpenAI.RateLimitError) {
    return /per day/i.test(reason)
      ? new AiUnavailableError("Your Groq key has reached its limit for today. Your work is saved. Please continue tomorrow.")
      : new AiUnavailableError("Your Groq key has reached its limit for this minute. Your work is saved. Please try again in a few minutes.", true);
  }
  return new AiUnavailableError("The AI service didn't give a usable reply. Your work is saved. Please try again.");
}

/** What is wrong with a key, or null if it works. Listing models doesn't use the student's allowance. */
export async function checkKey(apiKey: string): Promise<string | null> {
  const ai = clientFor(apiKey);
  try {
    const models = (await ai.models.list()).data.map((m) => m.id);
    return models.includes(MODEL) ? null : `This key's Groq account doesn't offer the model we need (${MODEL}).`;
  } catch (err) {
    const known = toAiError(err, ai);
    return known instanceof KeyRefusedError
      ? "Groq refused this key. Copy the whole key and try again, or create a new one."
      : "We couldn't reach Groq to check this key. Please try again.";
  }
}

/** Zod puts the largest safe integer on every whole number as its limit. Groq's strict mode takes only part of JSON Schema, so leave those out. */
export const replyFormat = (schema: z.ZodType, name: string): ReturnType<typeof zodResponseFormat> =>
  JSON.parse(JSON.stringify(zodResponseFormat(schema, name), (_key, value) => (Math.abs(value) === Number.MAX_SAFE_INTEGER ? undefined : value)));

interface AskOptions<T, R> {
  name: string;
  /** Keep to plain types: strict mode supports only part of JSON Schema. Check lengths and ranges in `check`. */
  schema: z.ZodType<T>;
  system: string;
  /** Sent as JSON, so nothing a student typed can pass for an instruction. */
  input: Record<string, unknown>;
  maxTokens: number;
  temperature: number;
  /** Think longer, for work where a small slip makes the whole result wrong. Costs more tokens. */
  careful?: boolean;
  /** Turns the reply into the result, or throws with the reason it breaks the rules. */
  check: (reply: T) => R;
}

/** Asks for JSON in a fixed shape. A reply that breaks the rules is sent back once with the reason. */
export async function askJson<T, R>(ai: OpenAI, options: AskOptions<T, R>): Promise<R> {
  const { name, schema, system, input, maxTokens, temperature, careful, check } = options;
  let rejected = "";
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await ai.chat.completions.create({
        model: MODEL,
        temperature,
        max_tokens: maxTokens,
        reasoning_effort: careful && THINKS ? "medium" : REASONING_EFFORT,
        response_format: replyFormat(schema, name),
        messages: [
          { role: "system", content: system + rejected },
          { role: "user", content: JSON.stringify(input) },
        ],
      });
      return check(schema.parse(JSON.parse(response.choices[0]?.message?.content ?? "")));
    } catch (err) {
      // The SDK has already retried connection problems and rate limits
      const retry = attempt === 0 && (!(err instanceof OpenAI.APIError) || err.status === 400);
      if (!retry) throw toAiError(err, ai);
      const reason = err instanceof Error ? err.message.slice(0, 300) : "invalid reply";
      console.warn(`[${name}] reply rejected, asking again: ${reason}`);
      rejected = `\n\nYour previous reply was rejected: ${reason}\nFollow every rule exactly this time.`;
    }
  }
}

/** Speech to text. Returns "" when the recording holds no speech. The audio is not kept. */
export async function transcribe(ai: OpenAI, audio: Buffer, fileName: string, vocabulary: string): Promise<string> {
  try {
    const result = await ai.audio.transcriptions.create({
      file: await toFile(audio, fileName),
      model: SPEECH_MODEL,
      language: "en",
      temperature: 0,
      prompt: vocabulary,
      response_format: "verbose_json",
    });
    // Whisper invents phrases such as "Thank you." for silence, and flags them itself
    const spoken = (result.segments ?? []).filter((s) => s.no_speech_prob < 0.6);
    return spoken.map((s) => s.text).join("").trim();
  } catch (err) {
    throw toAiError(err, ai);
  }
}

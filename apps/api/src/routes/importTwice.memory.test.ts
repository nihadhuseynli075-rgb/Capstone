import { importTwiceCases } from "./importTwice.cases";

/** With no Supabase settings the API keeps everything in memory. */
importTwiceCases("memory store", async () => {
  Object.assign(process.env, { SUPABASE_URL: "", SUPABASE_SECRET_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", OPENAI_API_KEY: "", GEMINI_API_KEY: "" });
  return async () => {};
});

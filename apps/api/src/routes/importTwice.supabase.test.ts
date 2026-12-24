import { importTwiceCases } from "./importTwice.cases";

/** The repository's own Supabase stand-in, on a local port: nothing here can reach a real project. */
importTwiceCases("Supabase stand-in", async () => {
  // A variable, so that the compiler does not look for types in a script that has none.
  const standinScript = "../../../../scripts/supabase-standin.mjs";
  const { startStandin } = await import(standinScript);
  const standin: { url: string; close: () => Promise<void> } = await startStandin({ port: 0 });
  Object.assign(process.env, {
    SUPABASE_URL: standin.url,
    SUPABASE_SECRET_KEY: "standin-secret",
    SUPABASE_SERVICE_ROLE_KEY: "standin-secret",
    OPENAI_API_KEY: "",
    GEMINI_API_KEY: ""
  });
  return () => standin.close();
});

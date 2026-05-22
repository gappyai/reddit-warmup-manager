import { LemmaClient } from "lemma-sdk";
import { runtimeConfig } from "@/lib/runtime-config";

export const client = new LemmaClient({
  ...(runtimeConfig.podId ? { podId: runtimeConfig.podId } : {}),
});

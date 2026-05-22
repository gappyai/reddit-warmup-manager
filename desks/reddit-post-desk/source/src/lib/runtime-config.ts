export const runtimeConfig = {
  podId: import.meta.env.VITE_LEMMA_POD_ID ?? "",
  agentName: import.meta.env.VITE_LEMMA_AGENT_NAME ?? "",
};

export const hasPodId = runtimeConfig.podId.trim().length > 0;

import * as React from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Flame,
  Loader2,
  PencilLine,
  RotateCcw,
  X,
} from "lucide-react";
import { AuthGuard, useRecords, useUpdateRecord } from "lemma-sdk/react";
import { Button } from "@/components/lemma/ui/button";
import { Textarea } from "@/components/lemma/ui/textarea";
import { cn } from "@/components/lemma/lib/utils";
import { client } from "@/lib/client";
import { hasPodId, runtimeConfig } from "@/lib/runtime-config";

export default function App() {
  return (
    <AuthGuard client={client} loadingFallback={<BootFallback />}>
      <HomePage />
    </AuthGuard>
  );
}

type CommentDraft = {
  id: string;
  reddit_post_id: string;
  reddit_post_fullname: string;
  subreddit: string;
  post_title: string;
  draft_text: string;
  rationale?: string | null;
  status: string;
  quality_score?: number | null;
  risk_flags?: string[] | null;
  reddit_comment_url?: string | null;
  manual_post_reason?: string | null;
};

type RedditPost = {
  id: string;
  reddit_id: string;
  fullname: string;
  subreddit: string;
  title: string;
  selftext?: string | null;
  permalink: string;
  author?: string | null;
  score?: number | null;
  num_comments?: number | null;
  relevance_score?: number | null;
  opportunity_status: string;
  why_relevant?: string | null;
  risk_flags?: string[] | null;
};

function HomePage() {
  const podId = runtimeConfig.podId;
  const scopedClient = React.useMemo(() => (podId ? client.withPod(podId) : client), [podId]);
  const draftsState = useRecords<CommentDraft>({
    client,
    podId,
    tableName: "comment_drafts",
    limit: 50,
    sortBy: "updated_at",
    order: "desc",
    enabled: hasPodId,
  });
  const postsState = useRecords<RedditPost>({
    client,
    podId,
    tableName: "reddit_posts",
    limit: 50,
    enabled: hasPodId,
  });

  const pendingDrafts = draftsState.records.filter((draft) => draft.status !== "posted" && draft.status !== "rejected");
  const pendingIds = pendingDrafts.map((draft) => draft.id).join("|");
  const [selectedDraftId, setSelectedDraftId] = React.useState<string | null>(null);
  const selectedDraft = pendingDrafts.find((draft) => draft.id === selectedDraftId) ?? pendingDrafts[0] ?? null;
  const selectedPost = selectedDraft ? postsState.records.find((post) => post.reddit_id === selectedDraft.reddit_post_id) ?? null : null;
  const selectedIndex = selectedDraft ? Math.max(0, pendingDrafts.findIndex((draft) => draft.id === selectedDraft.id)) : 0;
  const [draftText, setDraftText] = React.useState("");
  const [posting, setPosting] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!pendingDrafts.length) {
      setSelectedDraftId(null);
      return;
    }
    if (!selectedDraftId || !pendingDrafts.some((draft) => draft.id === selectedDraftId)) {
      setSelectedDraftId(pendingDrafts[0].id);
    }
  }, [pendingIds, selectedDraftId, pendingDrafts]);

  React.useEffect(() => {
    setDraftText(selectedDraft?.draft_text ?? "");
    setMessage(null);
  }, [selectedDraft?.id, selectedDraft?.draft_text]);

  const updateDraft = useUpdateRecord<CommentDraft>({
    client,
    podId,
    tableName: "comment_drafts",
    recordId: selectedDraft?.id,
    enabled: hasPodId && Boolean(selectedDraft?.id),
    onSuccess: () => void draftsState.refresh(),
  });

  function advanceFromCurrent() {
    if (!selectedDraft) return;
    const next = pendingDrafts.find((draft) => draft.id !== selectedDraft.id);
    setSelectedDraftId(next?.id ?? null);
  }

  async function saveDraft() {
    if (!selectedDraft) return;
    await updateDraft.update({
      draft_text: draftText,
      status: selectedDraft.status,
      manual_post_reason: null,
    });
    setMessage("Saved.");
  }

  async function rejectDraft() {
    if (!selectedDraft) return;
    await updateDraft.update({ draft_text: draftText, status: "rejected" });
    setMessage("Rejected.");
    advanceFromCurrent();
  }

  async function postApproved() {
    if (!selectedDraft) return;
    setPosting(true);
    setMessage(null);
    try {
      const run = (await scopedClient.functions.runs.create("post_approved_reddit_comment", {
        input: { draft_id: selectedDraft.id, approved_text: draftText, confirm_post: true },
      })) as { status?: string; error?: string };
      if (run.status === "FAILED") {
        throw new Error(run.error || "Posting failed.");
      }
      setMessage("Posted.");
      await Promise.all([draftsState.refresh(), postsState.refresh()]);
      advanceFromCurrent();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Posting failed.");
      await draftsState.refresh();
    } finally {
      setPosting(false);
    }
  }

  if (!hasPodId) {
    return <RuntimeWarning />;
  }

  return (
    <main className="relative min-h-screen overflow-hidden px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto grid min-h-[calc(100vh-2.5rem)] w-full max-w-7xl gap-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-center">
        <QueueList
          drafts={pendingDrafts}
          selectedDraftId={selectedDraft?.id ?? null}
          posting={posting}
          onSelect={setSelectedDraftId}
        />
        {!selectedDraft ? (
          <EmptyState />
        ) : (
          <section className="relative w-full max-w-3xl justify-self-center">
            <div className="absolute inset-0 translate-x-5 translate-y-5 rotate-3 rounded-lg border-[3px] border-foreground bg-[#19e6a7]" />
            <div className="absolute inset-0 -translate-x-4 translate-y-3 -rotate-2 rounded-lg border-[3px] border-foreground bg-[#ff4fd8]" />
            <article className="relative overflow-hidden rounded-lg border-[3px] border-foreground bg-card shadow-[12px_12px_0_#111]">
              {posting ? <PostingOverlay /> : null}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-foreground bg-[#f8f32b] px-4 py-3 sm:px-5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="rounded-md border-[2px] border-foreground bg-background px-3 py-1 text-sm font-black">
                    r/{selectedDraft.subreddit}
                  </span>
                  <span className="rounded-md border-[2px] border-foreground bg-[#98f5ff] px-3 py-1 text-sm font-black">
                    {selectedDraft.quality_score ?? "-"}%
                  </span>
                  {selectedDraft.status === "manual_required" ? (
                    <span className="rounded-md border-[2px] border-foreground bg-[#ffb703] px-3 py-1 text-sm font-black">
                      Check
                    </span>
                  ) : null}
                </div>
                <span className="shrink-0 rounded-md border-[2px] border-foreground bg-card px-3 py-1 text-sm font-black">
                  {selectedIndex + 1}/{pendingDrafts.length}
                </span>
              </div>

              <div className="grid gap-5 p-4 sm:p-6">
                <div className="space-y-3">
                  <h1 className="text-2xl font-black leading-tight sm:text-4xl">{selectedDraft.post_title}</h1>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                    <span className="rounded-md border-[2px] border-foreground bg-[#d8ff4f] px-3 py-1">
                      u/{selectedPost?.author ?? "unknown"}
                    </span>
                    <span className="rounded-md border-[2px] border-foreground bg-background px-3 py-1">
                      score {selectedPost?.score ?? 0}
                    </span>
                    <span className="rounded-md border-[2px] border-foreground bg-background px-3 py-1">
                      {selectedPost?.num_comments ?? 0} comments
                    </span>
                    {selectedPost ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md border-[2px] border-foreground bg-[#c8b6ff] px-3 py-1 font-black shadow-[3px_3px_0_#111] transition active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                        onClick={() => window.open(`https://www.reddit.com${selectedPost.permalink}`, "_blank", "noopener,noreferrer")}
                      >
                        <ExternalLink className="size-4" /> Open
                      </button>
                    ) : null}
                  </div>
                </div>

                {selectedDraft.manual_post_reason ? (
                  <div className="rounded-lg border-[3px] border-foreground bg-[#ffb703] p-4 text-sm font-bold shadow-[6px_6px_0_#111]">
                    <div className="mb-2 flex items-center gap-2">
                      <AlertTriangle className="size-4" /> Reddit bounced it
                    </div>
                    <p className="whitespace-pre-wrap break-words font-medium">{selectedDraft.manual_post_reason}</p>
                  </div>
                ) : null}

                <div className="grid gap-3">
                  <div className="rounded-lg border-[3px] border-foreground bg-[#fff8d6] p-3 shadow-[6px_6px_0_#111]">
                    <div className="mb-2 flex items-center gap-2 text-sm font-black">
                      <PencilLine className="size-4" /> Comment
                    </div>
                    <Textarea
                      value={draftText}
                      onChange={(event) => setDraftText(event.target.value)}
                      className="min-h-52 resize-y border-0 bg-transparent p-0 text-base font-semibold leading-relaxed shadow-none focus-visible:ring-0"
                    />
                  </div>
                  {selectedDraft.rationale ? (
                    <p className="rounded-lg border-[3px] border-foreground bg-card px-4 py-3 text-sm font-semibold shadow-[5px_5px_0_#111]">
                      {selectedDraft.rationale}
                    </p>
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                  <Button
                    variant="outline"
                    onClick={() => void rejectDraft()}
                    disabled={posting}
                    className="h-16 rounded-lg border-[3px] border-foreground bg-[#ff4f7b] text-lg font-black text-foreground shadow-[7px_7px_0_#111] hover:bg-[#ff6d91] active:translate-x-[3px] active:translate-y-[3px] active:shadow-none"
                  >
                    <X className="size-6" /> Reject
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void saveDraft()}
                    disabled={posting || !selectedDraft}
                    className="h-12 rounded-lg border-[3px] border-foreground bg-card px-5 font-black text-foreground shadow-[5px_5px_0_#111] hover:bg-[#f8f32b] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                  >
                    <RotateCcw className="size-4" /> Save
                  </Button>
                  <Button
                    onClick={() => void postApproved()}
                    disabled={posting || draftText.trim().length < 40}
                    className="h-16 rounded-lg border-[3px] border-foreground bg-[#19e6a7] text-lg font-black text-foreground shadow-[7px_7px_0_#111] hover:bg-[#37f0b6] active:translate-x-[3px] active:translate-y-[3px] active:shadow-none"
                  >
                    <Check className="size-6" /> Approve
                  </Button>
                </div>
                {message ? <p className="text-center text-sm font-black">{message}</p> : null}
              </div>
            </article>
          </section>
        )}
      </div>
    </main>
  );
}

function QueueList({
  drafts,
  selectedDraftId,
  posting,
  onSelect,
}: {
  drafts: CommentDraft[];
  selectedDraftId: string | null;
  posting: boolean;
  onSelect: (draftId: string) => void;
}) {
  return (
    <aside className="relative z-10 w-full rounded-lg border-[3px] border-foreground bg-card p-3 shadow-[9px_9px_0_#111] lg:max-h-[calc(100vh-3rem)]">
      <div className="mb-3 flex items-center justify-between gap-3 border-b-[3px] border-foreground pb-3">
        <div>
          <p className="text-xl font-black">Queue</p>
          <p className="text-xs font-black uppercase">{drafts.length} waiting</p>
        </div>
        <span className="rounded-md border-[2px] border-foreground bg-[#f8f32b] px-3 py-1 text-sm font-black">
          Live
        </span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-1 lg:block lg:max-h-[calc(100vh-10rem)] lg:space-y-3 lg:overflow-y-auto lg:pb-0">
        {drafts.map((draft) => {
          const selected = draft.id === selectedDraftId;
          return (
            <button
              key={draft.id}
              type="button"
              disabled={posting}
              onClick={() => onSelect(draft.id)}
              className={cn(
                "min-w-64 rounded-lg border-[3px] border-foreground p-3 text-left transition active:translate-x-[2px] active:translate-y-[2px] active:shadow-none lg:min-w-0 lg:w-full",
                selected
                  ? "bg-[#98f5ff] shadow-[6px_6px_0_#111]"
                  : "bg-[#fff8d6] shadow-[4px_4px_0_#111] hover:-translate-y-0.5 hover:bg-[#f8f32b]",
              )}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="rounded-md border-[2px] border-foreground bg-card px-2 py-0.5 text-xs font-black">
                  r/{draft.subreddit}
                </span>
                <span className="rounded-md border-[2px] border-foreground bg-[#d8ff4f] px-2 py-0.5 text-xs font-black">
                  {draft.quality_score ?? "-"}%
                </span>
              </div>
              <p className="line-clamp-2 text-sm font-black leading-snug">{draft.post_title}</p>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="truncate text-xs font-bold text-muted-foreground">{draft.status.replaceAll("_", " ")}</span>
                {draft.status === "manual_required" ? (
                  <span className="rounded-md border-[2px] border-foreground bg-[#ffb703] px-2 py-0.5 text-xs font-black">
                    Fix
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
        {!drafts.length ? <p className="p-3 text-sm font-bold text-muted-foreground">No drafts waiting.</p> : null}
      </div>
    </aside>
  );
}

function PostingOverlay() {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#fffdf0]/90 p-6 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-lg border-[3px] border-foreground bg-[#98f5ff] p-5 text-center shadow-[10px_10px_0_#111]">
        <Loader2 className="mx-auto mb-4 size-12 animate-spin stroke-[3]" />
        <div className="mb-3 flex items-center justify-center gap-2 text-xl font-black">
          <Flame className="size-5" /> Posting
        </div>
        <div className="h-4 overflow-hidden rounded-md border-[3px] border-foreground bg-card">
          <div className="h-full w-1/2 animate-[loading-sweep_1.2s_ease-in-out_infinite] bg-[#ff4fd8]" />
        </div>
        <p className="mt-3 text-sm font-bold">Reddit can take a few seconds.</p>
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <section className="w-full max-w-lg rounded-lg border-[3px] border-foreground bg-card p-6 text-center shadow-[12px_12px_0_#111]">
      <h1 className="text-3xl font-black">Queue clear</h1>
      <p className="mt-2 text-sm font-semibold text-muted-foreground">The next scout run will drop fresh drafts here.</p>
    </section>
  );
}

function RuntimeWarning() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <section className="w-full max-w-lg rounded-lg border-[3px] border-foreground bg-[#ffb703] p-6 shadow-[12px_12px_0_#111]">
        <h1 className="text-2xl font-black">Pod connection missing</h1>
        <p className="mt-2 font-semibold">Set VITE_LEMMA_POD_ID in .env.local before using live data.</p>
      </section>
    </main>
  );
}

function BootFallback() {
  return (
    <main className="flex min-h-screen items-center justify-center text-sm font-black text-foreground">
      Loading desk...
    </main>
  );
}

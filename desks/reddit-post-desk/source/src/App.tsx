import * as React from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Flame,
  Loader2,
  Newspaper,
  PencilLine,
  RotateCcw,
  X,
} from "lucide-react";
import { AuthGuard, useRecords, useUpdateRecord } from "lemma-sdk/react";
import { Button } from "@/components/lemma/ui/button";
import { Input } from "@/components/lemma/ui/input";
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

type PostDraft = {
  id: string;
  subreddit: string;
  title: string;
  body_text: string;
  angle?: string | null;
  personal_context?: string | null;
  news_context?: string | null;
  source_urls?: string[] | null;
  status: string;
  quality_score?: number | null;
  risk_flags?: string[] | null;
  flair_id?: string | null;
  reddit_post_url?: string | null;
  manual_post_reason?: string | null;
};

type SubredditRecord = {
  id: string;
  name: string;
  flair_required?: boolean | null;
  post_flairs_json?: FlairOption[] | string | null;
};

type FlairOption = {
  id?: string | null;
  flair_template_id?: string | null;
  text?: string | null;
  mod_only?: boolean | null;
};

function HomePage() {
  const podId = runtimeConfig.podId;
  const scopedClient = React.useMemo(() => (podId ? client.withPod(podId) : client), [podId]);
  const draftsState = useRecords<PostDraft>({
    client,
    podId,
    tableName: "post_drafts",
    limit: 50,
    sortBy: "updated_at",
    order: "desc",
    enabled: hasPodId,
  });
  const subredditsState = useRecords<SubredditRecord>({
    client,
    podId,
    tableName: "subreddits",
    limit: 200,
    enabled: hasPodId,
  });

  const pendingDrafts = draftsState.records.filter((draft) => draft.status !== "posted" && draft.status !== "rejected");
  const pendingIds = pendingDrafts.map((draft) => draft.id).join("|");
  const [selectedDraftId, setSelectedDraftId] = React.useState<string | null>(null);
  const selectedDraft = pendingDrafts.find((draft) => draft.id === selectedDraftId) ?? pendingDrafts[0] ?? null;
  const selectedIndex = selectedDraft ? Math.max(0, pendingDrafts.findIndex((draft) => draft.id === selectedDraft.id)) : 0;
  const selectedSubreddit = React.useMemo(() => {
    const name = normalizeSubredditName(selectedDraft?.subreddit);
    return subredditsState.records.find((record) => normalizeSubredditName(record.name) === name) ?? null;
  }, [selectedDraft?.subreddit, subredditsState.records]);
  const flairOptions = React.useMemo(() => normalizeFlairOptions(selectedSubreddit?.post_flairs_json), [selectedSubreddit?.post_flairs_json]);
  const needsFlair =
    Boolean(selectedSubreddit?.flair_required) ||
    Boolean(selectedDraft?.manual_post_reason?.toUpperCase().includes("FLAIR")) ||
    flairOptions.length > 0;
  const [titleText, setTitleText] = React.useState("");
  const [bodyText, setBodyText] = React.useState("");
  const [flairId, setFlairId] = React.useState("");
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
    setTitleText(selectedDraft?.title ?? "");
    setBodyText(selectedDraft?.body_text ?? "");
    setFlairId(selectedDraft?.flair_id ?? "");
    setMessage(null);
  }, [selectedDraft?.id, selectedDraft?.title, selectedDraft?.body_text, selectedDraft?.flair_id]);

  const updateDraft = useUpdateRecord<PostDraft>({
    client,
    podId,
    tableName: "post_drafts",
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
      title: titleText,
      body_text: bodyText,
      flair_id: flairId || null,
      status: selectedDraft.status,
      manual_post_reason: null,
    });
    setMessage("Saved.");
  }

  async function rejectDraft() {
    if (!selectedDraft) return;
    await updateDraft.update({ title: titleText, body_text: bodyText, flair_id: flairId || null, status: "rejected" });
    setMessage("Rejected.");
    advanceFromCurrent();
  }

  async function postApproved() {
    if (!selectedDraft) return;
    setPosting(true);
    setMessage(null);
    try {
      const run = (await scopedClient.functions.runs.create("post_approved_reddit_post", {
        input: {
          draft_id: selectedDraft.id,
          approved_title: titleText,
          approved_body: bodyText,
          approved_flair_id: flairId || undefined,
          confirm_post: true,
        },
      })) as { status?: string; error?: string };
      if (run.status === "FAILED") {
        throw new Error(run.error || "Posting failed.");
      }
      setMessage("Posted.");
      await draftsState.refresh();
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
                {selectedDraft.manual_post_reason ? (
                  <div className="rounded-lg border-[3px] border-foreground bg-[#ffb703] p-4 text-sm font-bold shadow-[6px_6px_0_#111]">
                    <div className="mb-2 flex items-center gap-2">
                      <AlertTriangle className="size-4" /> Reddit bounced it
                    </div>
                    <p className="whitespace-pre-wrap break-words font-medium">{selectedDraft.manual_post_reason}</p>
                  </div>
                ) : null}

                <div className="grid gap-3">
                  {needsFlair ? (
                    <label className="grid gap-2">
                      <span className="text-sm font-black">Flair</span>
                      <select
                        value={flairId}
                        onChange={(event) => setFlairId(event.target.value)}
                        className="h-12 rounded-lg border-[3px] border-foreground bg-[#c8b6ff] px-3 text-sm font-black shadow-[6px_6px_0_#111] outline-none focus-visible:ring-2 focus-visible:ring-foreground"
                      >
                        <option value="">{flairOptions.length ? "Pick a subreddit flair" : "Fetch flairs by approving once"}</option>
                        {flairOptions.map((flair) => (
                          <option key={flair.id} value={flair.id}>
                            {flair.text || flair.id}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  <label className="grid gap-2">
                    <span className="text-sm font-black">Title</span>
                    <Input
                      value={titleText}
                      onChange={(event) => setTitleText(event.target.value)}
                      className="h-auto rounded-lg border-[3px] border-foreground bg-[#fff8d6] px-4 py-3 text-xl font-black shadow-[6px_6px_0_#111]"
                    />
                  </label>
                  <div className="rounded-lg border-[3px] border-foreground bg-[#fff8d6] p-3 shadow-[6px_6px_0_#111]">
                    <div className="mb-2 flex items-center gap-2 text-sm font-black">
                      <PencilLine className="size-4" /> Post
                    </div>
                    <Textarea
                      value={bodyText}
                      onChange={(event) => setBodyText(event.target.value)}
                      className="min-h-80 resize-y border-0 bg-transparent p-0 text-base font-semibold leading-relaxed shadow-none focus-visible:ring-0"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <ContextBlock icon={<Flame className="size-4" />} label="Angle" value={selectedDraft.angle} />
                  <ContextBlock icon={<Newspaper className="size-4" />} label="Why now" value={selectedDraft.news_context} />
                </div>
                {selectedDraft.personal_context ? (
                  <p className="rounded-lg border-[3px] border-foreground bg-card px-4 py-3 text-sm font-semibold shadow-[5px_5px_0_#111]">
                    {selectedDraft.personal_context}
                  </p>
                ) : null}
                {selectedDraft.source_urls?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {selectedDraft.source_urls.slice(0, 4).map((url) => (
                      <button
                        key={url}
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md border-[2px] border-foreground bg-[#c8b6ff] px-3 py-1 text-xs font-black shadow-[3px_3px_0_#111]"
                        onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                      >
                        <ExternalLink className="size-3" /> Source
                      </button>
                    ))}
                  </div>
                ) : null}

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
                    disabled={posting || titleText.trim().length < 5 || bodyText.trim().length < 120 || (needsFlair && flairOptions.length > 0 && !flairId)}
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

function normalizeSubredditName(value?: string | null) {
  return String(value ?? "").trim().replace(/^r\//i, "").toLowerCase();
}

function normalizeFlairOptions(value?: FlairOption[] | string | null) {
  const parsed = typeof value === "string" ? safeParseFlairs(value) : value;
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((flair) => {
      const id = flair.flair_template_id || flair.id;
      return id && !flair.mod_only ? { id: String(id), text: flair.text ? String(flair.text) : String(id) } : null;
    })
    .filter((flair): flair is { id: string; text: string } => Boolean(flair));
}

function safeParseFlairs(value: string) {
  try {
    return JSON.parse(value) as FlairOption[];
  } catch {
    return [];
  }
}

function ContextBlock({ icon, label, value }: { icon: React.ReactNode; label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="rounded-lg border-[3px] border-foreground bg-card px-4 py-3 text-sm font-semibold shadow-[5px_5px_0_#111]">
      <div className="mb-1 flex items-center gap-2 font-black">
        {icon} {label}
      </div>
      <p>{value}</p>
    </div>
  );
}

function QueueList({
  drafts,
  selectedDraftId,
  posting,
  onSelect,
}: {
  drafts: PostDraft[];
  selectedDraftId: string | null;
  posting: boolean;
  onSelect: (draftId: string) => void;
}) {
  return (
    <aside className="relative z-10 w-full rounded-lg border-[3px] border-foreground bg-card p-3 shadow-[9px_9px_0_#111] lg:max-h-[calc(100vh-3rem)]">
      <div className="mb-3 flex items-center justify-between gap-3 border-b-[3px] border-foreground pb-3">
        <div>
          <p className="text-xl font-black">Post Queue</p>
          <p className="text-xs font-black uppercase">{drafts.length} waiting</p>
        </div>
        <span className="rounded-md border-[2px] border-foreground bg-[#f8f32b] px-3 py-1 text-sm font-black">
          Daily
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
              <p className="line-clamp-2 text-sm font-black leading-snug">{draft.title}</p>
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
        {!drafts.length ? <p className="p-3 text-sm font-bold text-muted-foreground">No post drafts waiting.</p> : null}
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
      <h1 className="text-3xl font-black">Post queue clear</h1>
      <p className="mt-2 text-sm font-semibold text-muted-foreground">The daily web-search composer will drop fresh post ideas here.</p>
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

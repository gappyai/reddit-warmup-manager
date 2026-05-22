# Reddit Warmup Manager

A Lemma pod export for building Reddit karma and launch readiness before a product launch.

This kit installs into a Lemma pod and gives you a human-approved Reddit operating loop: monitor relevant communities, draft useful comments, draft original posts from recent web context, review everything in swipe-style desks, and only post after explicit approval.

![Reddit Warmup Manager desk](docs/assets/reddit-warmup-desk.svg)

## What It Installs

- `subreddits`: target community watchlist with relevance, joining status, and rule notes.
- `reddit_posts`: candidate posts discovered from monitored communities.
- `comment_drafts`: AI-prepared replies waiting for review.
- `post_drafts`: AI-prepared original subreddit posts waiting for review.
- `karma_snapshots`: account karma tracking.
- `manual_actions`: human-owned steps such as joining subs, checking rules, and resolving flair requirements.
- `reddit-warmup-scout`: scheduled agent that finds relevant threads and drafts helpful comments.
- `reddit-post-composer`: daily web-search agent that turns recent AI/startup/devtool context into personal post drafts.
- `post_approved_reddit_comment`: function that posts a reviewed comment to Reddit.
- `post_approved_reddit_post`: function that posts a reviewed self-post to Reddit.
- `reddit-warmup-desk`: swipe-style comment review desk.
- `reddit-post-desk`: swipe-style original post review desk.

## Install Into A Pod

Create or select a target pod, then import this exported bundle:

```bash
lemma pods create reddit-warmup-manager --org <org-id-or-slug>
lemma use pod reddit-warmup-manager
lemma pods import ./reddit-warmup-manager --dry-run
lemma pods import ./reddit-warmup-manager
```

If you already have a pod:

```bash
lemma pods import ./reddit-warmup-manager --pod <target-pod-id> --dry-run
lemma pods import ./reddit-warmup-manager --pod <target-pod-id>
```

After import, connect a Reddit account in Lemma. The agents and posting functions are configured for user-owned Reddit access, so every public action still runs through the installed pod's connected account and explicit approval path.

## Operating Loop

1. Fill or edit `subreddits` with communities relevant to your launch.
2. Let `reddit-warmup-scout` run every 30 minutes to find comment opportunities.
3. Review comment drafts in `reddit-warmup-desk`.
4. Let `reddit-post-composer` run daily to produce original post drafts from recent web context.
5. Review post drafts in `reddit-post-desk`.
6. Approve only the replies or posts that feel genuinely useful and subreddit-native.

Nothing posts automatically. Agents draft; functions post only after a human clicks approve.

## Schedules

- Comment scout: every 30 minutes.
- Post composer: daily at `03:30 UTC`.

Adjust the exported schedule JSON before import, or update schedules after installing into a pod.

## Desks

Both desks are intentionally fast and loud: queue on the left, one active draft in the center, reject/save/approve actions at the bottom, and a loading state while Reddit/Lemma functions execute.

To work on a desk locally:

```bash
cd desks/reddit-warmup-desk/source
npm install
cp .env.example .env.local
npm run dev
```

Set `VITE_LEMMA_POD_ID` in `.env.local` to your target pod.

## Safety Notes

- Do not use this for spam, vote manipulation, astroturfing, or automated posting.
- Keep subreddit rules and self-promotion policies current.
- Prefer helpful comments over launch posts while warming up.
- Keep links out of comments unless the community clearly welcomes them.
- Treat `manual_actions` as the source of truth for work that should remain human-owned.


#input_type_name: PostApprovedRedditPostInput
#output_type_name: PostApprovedRedditPostResult
#function_name: post_approved_reddit_post

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from httpx import HTTPStatusError
from lemma_sdk import ApplicationExecutionClient, FunctionContext, LemmaDataStoreClient
from pydantic import BaseModel, Field


class PostApprovedRedditPostInput(BaseModel):
    draft_id: str
    approved_title: str | None = None
    approved_body: str | None = None
    confirm_post: bool = Field(default=False)


class PostApprovedRedditPostResult(BaseModel):
    draft_id: str
    posted: bool
    reddit_post_id: str | None = None
    reddit_post_url: str | None = None
    message: str


def unwrap_result(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise RuntimeError(f"Unexpected Reddit response type: {type(raw)}")
    payload = raw
    for key in ("result", "data", "output", "response"):
        nested = payload.get(key)
        if isinstance(nested, dict):
            payload = nested
            break
    if not isinstance(payload, dict):
        raise RuntimeError("Reddit operation did not return an object")
    return payload


def integration_error_message(exc: HTTPStatusError, subreddit: str, title: str, body: str) -> str:
    status_code = getattr(exc.response, "status_code", "unknown")
    try:
        response_body = exc.response.text
    except Exception:
        response_body = ""
    detail = response_body.strip() or str(exc)
    return (
        f"Reddit integration returned HTTP {status_code}: {detail}. "
        f"Payload summary: subreddit={subreddit}, title_length={len(title)}, body_length={len(body)}."
    )


def validation_error_message(payload: dict[str, Any]) -> str | None:
    if payload.get("successful") is False:
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        error = payload.get("error") or data.get("validation_error")
        message = data.get("validation_message")
        return f"Reddit rejected the post: {error or 'unknown'} {message or ''}".strip()
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    if data.get("success") is False:
        error = data.get("validation_error")
        message = data.get("validation_message")
        return f"Reddit rejected the post: {error or 'unknown'} {message or ''}".strip()
    return None


def extract_post(payload: dict[str, Any]) -> tuple[str | None, str | None, str | None]:
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    post_id = data.get("id")
    fullname = data.get("name")
    url = data.get("url")
    return (
        str(post_id) if post_id else None,
        str(fullname) if fullname else None,
        str(url) if url else None,
    )


async def post_approved_reddit_post(
    ctx: FunctionContext, data: PostApprovedRedditPostInput
) -> PostApprovedRedditPostResult:
    if not data.confirm_post:
        raise ValueError("confirm_post must be true before posting to Reddit")

    datastore = LemmaDataStoreClient(pod_id=ctx.pod_id)
    draft_record = await datastore.get_record("post_drafts", data.draft_id)
    draft = LemmaDataStoreClient.record_data(draft_record)
    status = str(draft.get("status") or "")
    if status not in {"pending_review", "manual_required"}:
        raise ValueError(f"Draft status {status!r} cannot be posted")

    subreddit = str(draft.get("subreddit") or "").strip().removeprefix("r/")
    title = (data.approved_title or draft.get("title") or "").strip()
    body = (data.approved_body or draft.get("body_text") or "").strip()
    flair_id = str(draft.get("flair_id") or "").strip()

    if not subreddit:
        raise ValueError("Draft is missing a subreddit")
    if not title or len(title) > 300:
        raise ValueError("Approved Reddit post title must be 1-300 characters")
    if len(body) < 120:
        raise ValueError("Approved Reddit post body is too short to post safely")

    payload: dict[str, Any] = {
        "subreddit": subreddit,
        "title": title,
        "text": body,
        "kind": "self",
    }
    if flair_id:
        payload["flair_id"] = flair_id

    account_id = await ctx.resolve_account_id("reddit")
    reddit = ApplicationExecutionClient("reddit")
    try:
        raw = await reddit.execute("REDDIT_CREATE_REDDIT_POST", payload, account_id=account_id)
    except HTTPStatusError as exc:
        reason = integration_error_message(exc, subreddit, title, body)
        await datastore.update_record(
            "post_drafts",
            data.draft_id,
            {"status": "manual_required", "manual_post_reason": reason},
        )
        raise RuntimeError(reason) from exc

    result = unwrap_result(raw)
    reason = validation_error_message(result)
    if reason:
        await datastore.update_record(
            "post_drafts",
            data.draft_id,
            {"status": "manual_required", "manual_post_reason": reason},
        )
        raise RuntimeError(reason)

    post_id, fullname, url = extract_post(result)
    now_iso = datetime.now(timezone.utc).isoformat()
    await datastore.update_record(
        "post_drafts",
        data.draft_id,
        {
            "status": "posted",
            "title": title,
            "body_text": body,
            "approved_by_user_id": str(ctx.user_id),
            "approved_at": now_iso,
            "posted_at": now_iso,
            "reddit_post_id": post_id,
            "reddit_post_fullname": fullname,
            "reddit_post_url": url,
            "manual_post_reason": None,
        },
    )

    return PostApprovedRedditPostResult(
        draft_id=data.draft_id,
        posted=True,
        reddit_post_id=post_id,
        reddit_post_url=url,
        message="Post submitted to Reddit and draft marked posted.",
    )

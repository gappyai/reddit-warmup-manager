#input_type_name: PostApprovedRedditCommentInput
#output_type_name: PostApprovedRedditCommentResult
#function_name: post_approved_reddit_comment

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from httpx import HTTPStatusError
from lemma_sdk import ApplicationExecutionClient, FunctionContext, LemmaDataStoreClient
from pydantic import BaseModel, Field


class PostApprovedRedditCommentInput(BaseModel):
    draft_id: str
    approved_text: str | None = None
    confirm_post: bool = Field(default=False)


class PostApprovedRedditCommentResult(BaseModel):
    draft_id: str
    posted: bool
    reddit_comment_id: str | None = None
    reddit_comment_url: str | None = None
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


def extract_comment(payload: dict[str, Any]) -> tuple[str | None, str | None]:
    json_payload = payload.get("json") if isinstance(payload.get("json"), dict) else {}
    data = json_payload.get("data") if isinstance(json_payload.get("data"), dict) else {}
    things = data.get("things") if isinstance(data.get("things"), list) else []
    if things:
        thing_data = things[0].get("data") if isinstance(things[0], dict) else {}
        if isinstance(thing_data, dict):
            comment_id = thing_data.get("name") or thing_data.get("id")
            permalink = thing_data.get("permalink")
            comment_url = f"https://www.reddit.com{permalink}" if permalink else None
            return str(comment_id) if comment_id else None, comment_url
    return None, None


def integration_error_message(exc: HTTPStatusError, thing_id: str, text: str) -> str:
    status_code = getattr(exc.response, "status_code", "unknown")
    try:
        body = exc.response.text
    except Exception:
        body = ""
    detail = body.strip() or str(exc)
    return (
        f"Reddit integration returned HTTP {status_code}: {detail}. "
        f"Payload summary: thing_id={thing_id}, text_length={len(text)}."
    )


async def post_approved_reddit_comment(
    ctx: FunctionContext, data: PostApprovedRedditCommentInput
) -> PostApprovedRedditCommentResult:
    if not data.confirm_post:
        raise ValueError("confirm_post must be true before posting to Reddit")

    datastore = LemmaDataStoreClient(pod_id=ctx.pod_id)
    draft_record = await datastore.get_record("comment_drafts", data.draft_id)
    draft = LemmaDataStoreClient.record_data(draft_record)
    status = str(draft.get("status") or "")
    if status not in {"pending", "pending_review", "approved", "manual_required"}:
        raise ValueError(f"Draft status {status!r} cannot be posted")

    text = (data.approved_text or draft.get("draft_text") or "").strip()
    if len(text) < 40:
        raise ValueError("Approved Reddit comment is too short to post safely")
    if "http://" in text or "https://" in text:
        raise ValueError("Approved Reddit comment contains a link; post manually if this is intentional")

    thing_id = str(draft.get("reddit_post_fullname") or "").strip()
    if not thing_id.startswith("t3_") and not thing_id.startswith("t1_"):
        raise ValueError("Draft is missing a valid Reddit parent fullname")

    account_id = await ctx.resolve_account_id("reddit")
    reddit = ApplicationExecutionClient("reddit")
    try:
        raw = await reddit.execute(
            "REDDIT_POST_REDDIT_COMMENT",
            {"thing_id": thing_id, "text": text},
            account_id=account_id,
        )
    except HTTPStatusError as exc:
        reason = integration_error_message(exc, thing_id, text)
        await datastore.update_record(
            "comment_drafts",
            data.draft_id,
            {"status": "manual_required", "manual_post_reason": reason},
        )
        raise RuntimeError(reason) from exc
    payload = unwrap_result(raw)
    errors = (
        payload.get("json", {}).get("errors")
        if isinstance(payload.get("json"), dict)
        else None
    )
    if errors:
        reason = f"Reddit rejected the comment: {errors}"
        await datastore.update_record(
            "comment_drafts",
            data.draft_id,
            {"status": "manual_required", "manual_post_reason": reason},
        )
        raise RuntimeError(reason)

    comment_id, comment_url = extract_comment(payload)
    now_iso = datetime.now(timezone.utc).isoformat()
    await datastore.update_record(
        "comment_drafts",
        data.draft_id,
        {
            "status": "posted",
            "draft_text": text,
            "approved_by_user_id": str(ctx.user_id),
            "approved_at": now_iso,
            "posted_at": now_iso,
            "reddit_comment_id": comment_id,
            "reddit_comment_url": comment_url,
            "manual_post_reason": None,
        },
    )

    post_id = str(draft.get("reddit_post_id") or "").strip()
    if post_id:
        existing = await datastore.list_records(
            "reddit_posts",
            limit=1,
            advanced_filters=[{"field": "reddit_id", "op": "eq", "value": post_id}],
        )
        for item in existing.get("items") or []:
            row = LemmaDataStoreClient.record_data(item)
            record_id = row.get("id")
            if record_id:
                await datastore.update_record(
                    "reddit_posts",
                    str(record_id),
                    {"opportunity_status": "commented"},
                )

    return PostApprovedRedditCommentResult(
        draft_id=data.draft_id,
        posted=True,
        reddit_comment_id=comment_id,
        reddit_comment_url=comment_url,
        message="Comment posted to Reddit and draft marked posted.",
    )

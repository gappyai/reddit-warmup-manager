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
    approved_flair_id: str | None = None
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


def validation_error_details(payload: dict[str, Any]) -> tuple[str | None, str | None]:
    if payload.get("successful") is False:
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        error = payload.get("error") or data.get("validation_error")
        message = data.get("validation_message")
        return (
            f"Reddit rejected the post: {error or 'unknown'} {message or ''}".strip(),
            str(error) if error else None,
        )
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    if data.get("success") is False:
        error = data.get("validation_error")
        message = data.get("validation_message")
        return (
            f"Reddit rejected the post: {error or 'unknown'} {message or ''}".strip(),
            str(error) if error else None,
        )
    return None, None


def extract_flairs(payload: dict[str, Any]) -> list[dict[str, Any]]:
    candidates: list[Any] = [payload]
    for key in ("result", "data", "output", "response"):
        nested = payload.get(key)
        if isinstance(nested, dict):
            candidates.append(nested)

    for candidate in candidates:
        flairs = candidate.get("flairs") if isinstance(candidate, dict) else None
        if isinstance(flairs, list):
            normalized = []
            for flair in flairs:
                if not isinstance(flair, dict):
                    continue
                flair_id = flair.get("flair_template_id") or flair.get("id")
                text = flair.get("text") or flair.get("name") or ""
                if flair_id:
                    normalized.append(
                        {
                            "id": str(flair_id),
                            "flair_template_id": str(flair_id),
                            "text": str(text),
                            "mod_only": bool(flair.get("mod_only", False)),
                            "text_editable": bool(flair.get("text_editable", False)),
                            "css_class": flair.get("css_class"),
                            "background_color": flair.get("background_color"),
                            "text_color": flair.get("text_color"),
                        }
                    )
            return normalized
    return []


def flair_required_error(code: str | None, reason: str) -> bool:
    token = (code or reason or "").upper()
    return "FLAIR_REQUIRED" in token or "INVALID_FLAIR" in token


def flair_prompt_message(subreddit: str, flairs: list[dict[str, Any]]) -> str:
    if not flairs:
        return (
            f"Reddit requires post flair for r/{subreddit}, but the integration returned no available flairs. "
            "Open Reddit manually or re-check subreddit rules before posting."
        )
    visible = [f"{item.get('text') or 'Untitled'} ({item.get('id')})" for item in flairs[:12]]
    return (
        f"Reddit requires post flair for r/{subreddit}. Pick one in the desk, save the draft, "
        f"and approve again. Available flairs: {', '.join(visible)}"
    )


async def update_subreddit_flairs(
    datastore: LemmaDataStoreClient, subreddit: str, flairs: list[dict[str, Any]]
) -> None:
    existing = await datastore.list_records(
        "subreddits",
        limit=1,
        advanced_filters=[{"field": "name", "op": "eq", "value": subreddit}],
    )
    for item in existing.get("items") or []:
        row = LemmaDataStoreClient.record_data(item)
        record_id = row.get("id")
        if record_id:
            await datastore.update_record(
                "subreddits",
                str(record_id),
                {"flair_required": True, "post_flairs_json": flairs},
            )
            return


async def fetch_and_store_flairs(
    datastore: LemmaDataStoreClient,
    reddit: ApplicationExecutionClient,
    account_id: str,
    subreddit: str,
) -> list[dict[str, Any]]:
    raw = await reddit.execute(
        "REDDIT_LIST_SUBREDDIT_POST_FLAIRS",
        {"subreddit": subreddit},
        account_id=account_id,
    )
    flairs = extract_flairs(unwrap_result(raw))
    await update_subreddit_flairs(datastore, subreddit, flairs)
    return flairs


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
    flair_id = str(data.approved_flair_id or draft.get("flair_id") or "").strip()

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
    reason, validation_code = validation_error_details(result)
    if reason:
        if flair_required_error(validation_code, reason):
            flairs = await fetch_and_store_flairs(datastore, reddit, account_id, subreddit)
            reason = flair_prompt_message(subreddit, flairs)
        await datastore.update_record(
            "post_drafts",
            data.draft_id,
            {"status": "manual_required", "manual_post_reason": reason, "flair_id": flair_id or None},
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

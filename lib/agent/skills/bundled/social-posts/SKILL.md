---
name: social-posts
description: Post or schedule videos, images and text on TikTok, Instagram (Reels), YouTube, Facebook, LinkedIn, X and other networks with the connected Buffer connector, or see how posts did.
---

# Posting with Buffer

Use this when the person wants something posted or scheduled on their social networks. The tools are their connected **Buffer** MCP server's (`create_post`, `edit_post`, `list_channels`…).

## Steps

1. **Who and where.** `get_account` gives the organization, the time zone and the local time now; `list_channels` gives the networks they connected. If the one they ask for isn't there, tell them to connect it at buffer.com and go on with the others.
2. **The video or image.** Call `upload_asset` with its `url` and a `name` with its extension (`clip.mp4`). The link must open the file itself with no login: the URL of a file attached to the chat works, and so does a file of a published site. If you have neither, ask them to attach it here (videos up to 50 MB). While it says `processing`, ask `list_assets` again, waiting longer each time; if it says `failed`, say so. You can't watch a video: ask what it shows if the text depends on it.
3. **One draft per network**, with `create_post` and `saveToDraft: true`, with its own text for each one:
   - Instagram: `metadata.instagram.type`, `reel` for a single video. A personal Instagram profile only takes `schedulingType: "notification"`: Buffer reminds them and they post it themselves. Say so.
   - YouTube: `type` (`short`, or `regularVideo` for a landscape one or one over 3 minutes), a title and a category in `metadata.youtube`.
   - TikTok: a video or an image.
   - A date: `mode: "customScheduled"` and `dueAt` with its offset (`2026-01-09T18:00:00-05:00`), in their time zone.
4. **Show each one in the chat** — network, text, media, date and time — and ask if it goes ahead. A new post is always a draft first: OpenLen refuses to schedule or publish one the person hasn't seen, so don't look for another way.
5. **When they say yes** in their next message, call `edit_post` with `saveToDraft: false` and the same date. If they ask for changes, save them as a draft and show it again, unless they gave you the exact change and told you to go ahead.
6. **Check** with `get_post` and say what is scheduled and when. A post that ended in `error` isn't posted: say what Buffer answered.

With nobody in the chat (a scheduled task), leave drafts and tell them which ones are waiting.

## Limits

- Buffer's free plan takes 3 networks and 10 scheduled posts on each. On a 429, stop and say when it can be tried again.
- Only post what is theirs or what they may use. Say when a video was made with AI if the network asks for it. No fake reviews, no spam, no posts that pretend to be somebody else.

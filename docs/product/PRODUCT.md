# GLANCEWIRE — Product Overview

**Category**: AI-powered wearable communication intelligence · **Platform**: Even Realities G2 / Even Hub
**Tagline**: *Your digital world. Only what matters.*

## Problem

High-volume communicators — founders, community managers, distributed teams — drown in messaging
surfaces. Notifications demand attention but carry none. On a wearable, the failure mode is worse:
a messaging app squeezed onto a 576×288 display is noise you can't escape.

## Solution

GLANCEWIRE is not a messaging client. It is a **signal layer** between communication streams and
the wearer:

1. **GLANCE** — one important thing at a time. Signals are scored 0–100 with an explainable reason,
   gated by the active Focus Profile (sources, threshold, quiet hours), and expire when stale.
2. **THINK** — thread summaries, decisions, open questions and contradictions, each traceable to a
   source message. The commitment radar surfaces promises, assignments, approvals, meetings,
   deadlines and questions — with explicit confidence and clearly-labeled inferred dates.
3. **ACT** — replies drafted in eight styles, edited by voice or touch, and sent only after an
   explicit confirmation with a visible 15-second window. Every action is permission-gated and audited.

## Differentiators

- **Explainable priority**: every signal shows *why* it surfaced ("Urgency (critical) (+30),
  Important sender (+15), Explicit request detected (+15)") — and the weights are user-editable.
- **Anti-fabrication discipline**: AI drafts refuse to invent commitments or answers ("I can't
  confirm… check with the product team"); briefs are composed only from real events; empty days say
  "no events" instead of inventing filler; inferred due dates are labeled until confirmed.
- **One state machine, two surfaces**: the G2 hardware app and the companion's simulator run the
  same reducer, so the wearable interaction contract is testable without hardware.
- **Voice that respects the wearer**: 13 commands, fixed capture windows (the mic is never left on),
  honest "I did not catch a supported command" instead of guessing, text fallback everywhere.
- **Telegram done properly**: explicit chat selection, verified bot pairing, webhook secret
  authentication, 429-aware client, replay-safe outbound sends — and a labeled simulator that
  exercises the identical pipeline for demos without fake receipts.

## Target customers

Founders and executives; professionals with high communication volume; remote/distributed teams;
developers and technical operators; Telegram community managers. Future: enterprise communication
teams, financial operations, emergency coordination, field workers.

## Experience walkthrough (3 minutes, mirrors DEMO-SCRIPT.md)

1. Signal arrives (simulator-labeled): urgent client incident → G2 pulses, P83 CRITICAL.
2. Voice: "What matters?" → spoken summary of the top signal.
3. Press → thread summary with open questions → hold → AI draft on the display.
4. Press → confirmation screen with countdown → press → "Sent OK" (labeled in simulator mode).
5. Companion: Reply Studio shows the same draft with edit/shorten/tone controls; Commitments
   timeline shows the detected task with an inferred due date, labeled.
6. Privacy & Security: revoke voice consent → voice locks on the active profile; export data;
   purge beyond retention. Activity History shows the full redacted audit trail.

## What it is not

Not a chat client, not a notification mirror, not a dashboard. No message is ever sent without
explicit confirmation. No fabricated data — in the demo or the database.

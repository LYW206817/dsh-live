# Changelog

## 0.9.2 · Unreleased

- Keep each Desktop follow-up receipt bound to its host-confirmed message and current turn. Clear temporary annotations when the native running line ends or the session changes.
- Accumulate silent time across short tool calls and reuse the existing Desktop running line for a neutral hint. Preserve native guidance, spontaneous public replies and ACP behavior.
- Add isolated regressions for sequential follow-ups, turn-end cleanup and a chain of short tools before the first public reply.

## 0.9.1 · Unreleased

- Clear the previous ACP checklist when a later turn selects a Timeline tree without a current-turn snapshot, including after session resume. Deduplicate on the last successful write for that ACP session.
- Check bundle identity and version from the archive manifest, include the walkthrough assets in both bundles, and scan the checkout in CI.
- Record the Windows rc.2 manual install, upgrade and rollback path. Mark Desktop rc.1 end-to-end coverage as pending. ACP coverage retains both CLI versions.

## 0.9.0 · 2026-12-30

- Distinguish queued, steered and included inputs. Show the current wait reason beside each confirmed follow-up.
- Use the native Desktop running line for quiet phases. Yield to replies, pending input and approval without changing the model instructions.
- Exercise the optional eight-iteration official Timeline setting on Desktop and ACP. Both packages retain native defaults and both supported DSH releases.

## 0.8.0 · 2026-12-30

- Remove the adaptive Desktop activity strip and timers. Keep per-message steering receipts, expiring inclusion after up to eight seconds.
- Defer to official Timeline planning on Desktop. Preserve native narration, permissions and the compatibility indicator.
- Publish changed foreground Timeline snapshots as standard plans in adaptive ACP. Preserve native tool cards, message text and fallback without Timeline.

## 0.7.1 · 2026-12-30

- Support verified DSH 0.4.0-rc.1 and 0.4.0-rc.2 runtimes on Desktop and ACP. Reject mixed module versions.
- Show a brief adaptive activation notice or a persistent fallback warning in the official Desktop input dock. Native mode stays quiet.
- Match the last assistant step to the closing text before folding recovered turns. The rc.2 fork action can also appear after a tool or a stop.

## 0.7.0 · 2026-12-29

- Show separate temporary receipts on native Desktop rows, with inbox counts and per-turn cleanup.
- Give pending interactions priority and distinguish a returned tool from an active wait.
- Make routine adaptive guidance explicitly optional on Desktop and ACP. Preserve upstream guidance, native defaults, tool semantics and permission handling.
- Exercise consecutive interventions in one turn, partial replies, cancellation and final cleanup.

## 0.6.0 · 2026-12-29

- Keep Desktop steering feedback visible through slow first replies and short tool phases.
- Track gaps in partial public replies in the composer without adding chat messages.
- Preserve native defaults, official guidance, ACP wire behavior and permissions.

## 0.5.0 · 2026-12-29

- Follow Desktop assistant-step and tool preparation, execution and result projections, keeping steering and queue state visible.
- Adapt supplemental checks to elapsed batch time and returned work. Preserve the official instruction and explicit intervals.
- Add optional bounded phase diagnostics on host stderr and the renderer debug console. The native default stays unchanged.

## 0.4.0

- Keep upstream progress text on every adaptive step. Only a committed public reply resets its clock.
- Show transient Desktop tool waits and distinguish queued, steering and received input in the composer. Preserve native cancellation and approval handling.
- Use standard ACP tool card title updates for pending foreground work. Keep native defaults and DSH 0.4.0-rc.1 build guards.

## 0.3.0 · 2026-12-28

- Add an independent Desktop bundle for scoped official progress guidance and reversible disclosure after an explicit continuation.
- Share the adaptive policy across Desktop and ACP. Group updates, flag possible blockers early and request concise result-first answers. Keep native narration by default.
- Add isolation, recovery and timing tests. Preserve approval, streaming and resume semantics.

## 0.2.1 · 2026-12-28

- In adaptive mode, combine routine tool batches and withdraw the host update request between checkpoints. The default reminder interval changes from 15 to 30 seconds. Explicit intervals are retained.
- Suggest outcome-first final replies with relevant evidence and limitations, respecting user formats and quiet requests. Preserve all model output.
- Keep native as the default. Add clock-driven and real host tests for quiet steps, grouped reminders and final guidance.

## 0.2.0 · 2026-12-28

- Keep native narration by default. Add opt-in concise, adaptive and verbose guidance via the installed DSH progress and system prompt services.
- Scope guidance to foreground ACP user turns. Use public text commit times and tool outcomes to suggest checkpoints without sending synthetic messages.
- Support a profile setting and a process override. Preserve the existing streaming switch and fall back to native guidance on invalid options or unverified helpers.
- Exercise SDK and raw clients, concurrent activity, resume, background turns and configuration changes using offline fixtures.

## 0.1.0 · 2026-12-28

- Initial independent bundle for the DeepSeek Harness CLI 0.4.0-rc.1.
- Reuse the official ACP server, transport codec and block assembler.
- Preview public text within verified sessions. Reconcile locally successful writes by block, with bounded batching and explicit interruption markers.
- Add compatibility checks, a committed-only switch, offline JSON-RPC coverage and install/remove verification.
- Known limits include non-retractable previews, distinct persisted IDs and terminal transport failures. See the README.

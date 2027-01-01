# DSH Live

[简体中文](./README.zh-CN.md) · [Desktop walkthrough](./docs/README.md) · [Changes](./CHANGELOG.md) · [MIT](./LICENSE)

See what DeepSeek Harness is waiting for, check whether a follow-up reached the current turn, or read public text as it arrives in an ACP client. DSH Live is an independent community project for ACP on DSH **0.4.0-rc.1** and **0.4.0-rc.2**, plus Desktop on verified Windows rc.2.

| Where you work | Bundle | What you get |
| --- | --- | --- |
| [DeepSeek Harness Desktop](#separate-desktop-plugin) | `dsh-desktop-progress` | Opt into `adaptive` for wait hints on the running line and a receipt under each steered message. |
| [ACP v1 client](#install-in-a-separate-profile) | `dsh-acp-stream` | Preview the first public text block. DSH handles tools, approvals, cancellation and history. |

Both bundles default to **native** progress guidance. ACP text preview is independent and enabled by default. Adaptive mode leaves the model free to speak naturally. Official Timeline is optional and configured separately.

**Desktop preview** · Two follow-ups arrive while a tool is running. The [three screenshots in the source tree](./docs/README.md) use a real isolated Desktop renderer with a synthetic provider.

![Two messages with separate receipts while Desktop waits for a tool](./docs/images/steered.png)

## Build from source

Run the command for your client from the repository root with a supported Node.js and npm. Neither bundle needs a dependency install in this checkout. Review a local build before installing it.

```sh
npm run pack:desktop
npm pack --ignore-scripts
```

The first command produces `dsh-desktop-progress-0.9.2.tgz` and the second produces `dsh-acp-stream-0.9.2.tgz`. Install only the matching bundle in each profile. The archives contain installation instructions, a synthetic walkthrough and runtime files.

## Separate Desktop plugin

Desktop uses **dsh-desktop-progress**. Its [package manifest](./packages/dsh-desktop-progress/package.json) targets Windows and DSH `0.4.0-rc.2`. Both bundles default to **native** narration. Install the matching bundle in each profile. The Desktop runtime checks the host build and keeps native behavior if a loadable combination fails that check.

In adaptive mode the official input dock shows the plugin version and a success label for up to 8 seconds when it first becomes visible. Hover for the verified DSH version. A failed host check keeps a fallback warning in the dock. Native mode is silent. If DSH skips the plugin before loading or the input dock is unavailable, no badge can appear. ACP logs a compatibility warning on fallback without inserting messages into the conversation.

### Install on Windows Desktop rc.2

1. In Desktop, confirm that About reports DSH `0.4.0-rc.2`. Go to **Plugins → Add plugin**, enter the absolute path of the built `dsh-desktop-progress-0.9.2.tgz`, then choose **Enable now**. Quit and reopen Desktop.
2. To turn on adaptive mode, quit Desktop and add this override to the active `desktop` profile's `cordis.patch.yml`. Use the `profiles/desktop` directory under `DSH_HOME`, or under `%USERPROFILE%\.dsh` when `DSH_HOME` is unset. If the file contains `[]`, replace it with the override.

```yaml
- id: dsh-desktop-progress
  config:
    mode: adaptive
```

3. Reopen Desktop and start a new chat. The input area briefly shows `0.9.2` and the adaptive status. To remove the plugin, use **Uninstall** in Plugins and remove the override if you added it. Reopen Desktop to confirm it was removed.

#### Manual profile installation

1. Build the desktop tarball. In the app, confirm that About reports DSH `0.4.0-rc.2`, then quit Desktop before editing the profile.
2. Locate the profile Desktop actually runs. If its launch environment sets `DSH_HOME`, open that directory. Otherwise on Windows open the `.dsh` folder under `%USERPROFILE%`. Open `profiles` and then `desktop`. Confirm that you found the active profile and its `cordis.patch.yml`. Leave Electron's separate app-data settings alone. Save a local copy of the patch. Keep profile contents private.
3. Create `local-plugins/dsh-desktop-progress-0.9.2/` in that profile and extract the contents of the tarball's `package` directory into it. Check that `desktop-entry.mjs` sits directly inside the new directory. Append the following item to the existing YAML list. When the list is empty, replace the empty list with the item.

```yaml
- insert:
    - id: dsh-desktop-progress
      name: ./local-plugins/dsh-desktop-progress-0.9.2/desktop-entry.mjs
      config:
        mode: adaptive
```

4. Start Desktop and open a new chat. In adaptive mode the input area briefly shows the plugin version and compatibility status. Check a message and the running view before using an existing session.

To upgrade from 0.9.0, keep both versioned directories and change only the existing entry path while Desktop is stopped. Keep one entry per ID and preserve its mode and other settings. Restart and check the reported version. To roll back, restore the last working entry path and restart again. To disable adaptive mode set `mode: native`. To uninstall, remove only this plugin's entry and restart. Keep profile configuration and session files. If Desktop fails to start, remove the new entry or restore the saved patch if no other settings have changed.

Use a single installation method per profile. Electron owns the Desktop profile. The optional compact and final-reply display settings are controlled by Desktop.

Adaptive Desktop keeps DSH’s progress guidance intact. When the official Timeline planning section is active, DSH owns planning and reminders. The plugin adds no extra narration instructions. Otherwise an optional reminder can be offered at a natural step after a long pause or potential blocker. There is no required reply, tone or script. Custom sections, guest sessions and background work are left alone.

A queued item is distinct from a steered message. After the official inbox confirms steering, its row shows receipt and the current wait reason. Local messages are tracked individually. Ambiguous rows are skipped. Inclusion confirms that the input entered the turn and is shown for up to eight seconds while the host is still running. If the host publishes a steered input as an ordinary row, the same-turn message ID observed in the official inbox can identify its receipt. The running line and turn state both guard the temporary annotations. A running step is not interrupted. Use the host Stop control for cancellation.

During a prolonged wait, the existing running line may show a short stage after eight seconds preparing a tool, ten seconds executing it, or twelve seconds without a visible output change. The clock starts when the UI observes a stage and resets on remount. Repeated short tool calls can keep changing the stage before any one timeout is reached. After 18 seconds without new public text, the running line can show a neutral work-in-progress hint. It uses host state and public text length. A pending interaction or follow-up takes priority. No extra dock, timer text, model request, private reasoning or tool arguments are added. Verified UI builds only. If the native line is unavailable the hint is omitted.

### Optional official Timeline

Both packages work without Timeline. Enable the matching official experimental `@deepseek-ai/dsh-timeline` bundle separately in the intended profile. For an existing `timeline-experimental` entry these are optional overrides. Avoid duplicate registration.

```yaml
- id: timeline-experimental
  config:
    allowTodo: false
    autoOpenSidebar: false
    segmentedProgress: true
    progressDecimals: 0
    reminderIterations: 8
    reportsEnabled: false
```

This uses segmented integer progress, keeps the sidebar closed on updates, replaces Todo and disables auxiliary reports. Eight is a per-profile example. Installing this plugin does not enable or configure Timeline. The reminder threshold counts agent iterations without a successful update. Progress reflects model-maintained tasks and can stay empty for simple requests. Changing our mode to native leaves independently enabled Timeline settings in place.

In adaptive ACP, an active Timeline planning section also suppresses supplemental reminders on each request. Selecting a tree reuses up to eight recently confirmed snapshots from this turn. An unknown selection clears the previous plan. Successful foreground Timeline calls publish changed [ACP plans](https://agentclientprotocol.com/protocol/v1/agent-plan) after the official completion card. Each snapshot contains task titles, priorities and statuses. Paused or blocked tasks count as pending. Retired tasks are omitted. A current snapshot can include task titles created earlier in the same session. History fields, notes and reports are omitted. A client may ignore plans. The official tool output stays intact.

Without active Timeline guidance, both surfaces check for useful updates at a natural next step after 30 seconds. After any tool batch lasting 12 seconds or three results since the latest public reply or turn start, the threshold drops to 20 seconds. A configured ACP `minIntervalMs` fixes the regular interval. An unreported potential blocker can trigger an immediate cue when both onBlocked and onError are enabled. Reminders preserve the full upstream instruction. They do not start an extra model request or limit spontaneous responses.

Optional diagnostics are off by default. For adaptive mode set `diagnostics: true` beside Desktop `mode` or under ACP `progress` and restart. Look for `[dsh-progress]` on host stderr and in the Desktop renderer debug console. Each host turn or UI mount emits at most 64 fixed events with a surface, phase and relative durations. The plugin creates no log file. The host may retain logs. A checkpoint indicates guidance assembly. UI events indicate component state. Neither establishes user visibility or model compliance. Disable the option and restart to turn it off.

The client uses Chat turn data to recognize an adjacent explicit continuation such as “continue” or “retry” with a completed text reply. While idle it offers a reversible disclosure for closed process groups from the preceding interrupted or failed turn. Status and public text remain visible. The display does not establish business success. Interleaved input, other tasks, expanded cards and unavailable markup can leave original cards visible. The presentation adapter depends on verified Chat markup. ACP client presentation is independent.

Desktop integration needs a separately installed Playwright and Chromium. Set `PLAYWRIGHT_PATH` and `CHROMIUM_PATH` as needed. From an unpacked runtime, pass the directory containing `node_modules`. For the packaged Windows app, set `DSH_TEST_ELECTRON` to the installed Desktop executable and pass `resources/app.asar/dsh` under that installation as the runtime. The bundled Electron process resolves the archive in Node mode. The test renderer runs headlessly. Use only trusted, locally built packages. The tests use an isolated profile and headless renderer. The lifecycle command also takes the previously verified 0.9.0 Desktop archive.

```sh
npm run pack:desktop
node test/check-package.mjs ./dsh-desktop-progress-0.9.2.tgz
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz native
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz adaptive
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz local
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz receipts
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz silence
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz mismatch
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz timeline
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz lifecycle "<desktop-0.9.0.tgz>"
```

## Install in a separate profile

Use npm DSH `0.4.0-rc.1` or `0.4.0-rc.2`, Node.js `^24.22.3 || >=26.13.1`, host ACP SDK `1.4.0` and pnpm supported by DSH. Windows tests and Ubuntu CI cover both DSH CLI versions using a local synthetic provider. Desktop rendering is verified separately on Windows rc.2. Use trusted local clients and workspaces.

Choose an unused profile name. Put the local tarball in your current directory. Keep configuration dumps private.

```sh
dsh --profile fish-stream --from-default-profile acp --dump-config
dsh plugin --profile fish-stream add ./dsh-acp-stream-0.9.2.tgz
dsh --profile fish-stream --dump-config
```

Check for one disabled stock ACP entry and one active `entry.mjs`. Configure the client to run `dsh --profile fish-stream`. For source development, use `dsh --profile fish-stream --patch ./cordis.patch.yml` on a clean ACP profile without the installed bundle.

The bundle disables the stock ACP row and inserts a replacement with the same ID, startup dependency and stock model defaults. Later profile, home and command-line layers can configure `id: acp`. Earlier bundle overrides may be reset. Check the effective provider and model before use. A new profile starts from the official ACP template and does not clone your custom settings. Avoid mixing ACP replacements.

## Disable or remove

Set `DSH_ACP_STREAM=0` in the launch environment and reconnect for committed output only. Remove before upgrading DSH. DSH 0.4.0-rc.1 warns and skips an incompatible bundle before loading it. Other versions may behave differently. When the official ACP entry resolves, unrecognized ACP, agent loop or LLM builds and SDK version mismatches fall back to official behavior. Digests check compatibility only.

```sh
dsh plugin --profile fish-stream remove dsh-acp-stream
dsh --profile fish-stream --dump-config
```

Profiles and session files remain in place. Switch the client back to its original profile if startup fails.

## Optional progress guidance

Default **native** keeps the host's current narration and still streams public text. To opt in, set `DSH_ACP_PROGRESS=adaptive` in the launcher's environment or configure the active ACP entry in the profile's `cordis.patch.yml`. The environment overrides the mode only. Reconnect after changes. Use a dedicated profile for interactive clients.

**DSH replaces the entire config object.** Preserve the existing provider, model and any other options when adding `progress`. The values below are for the unmodified ACP template. One active entry is enough.

```yaml
- id: acp
  config:
    provider: deepseek-official
    model: deepseek-v4-flash
    progress:
      mode: adaptive
      beforeFirstTool: true
      afterMilestone: true
      onError: true
      onRecovery: true
      onBlocked: true
      # minIntervalMs: 30000  # optional fixed interval
      language: auto
```

| Mode | First tool | Default interval | Behavior |
| --- | --- | ---: | --- |
| native | host | — | No plugin guidance |
| concise | off | 30 s | Major changes only |
| adaptive | upstream | 30 or 20 s | Keep natural updates and measure gaps from real public text |
| verbose | on | 0 s | A note for each meaningful tool group |

The other four switches default to true. Use a nonnegative integer for `minIntervalMs` and `auto`, `zh` or `en` for `language`. Invalid settings or unsupported guidance modules disable this enhancement. Set `DSH_ACP_PROGRESS=native` to keep streaming without guidance. `DSH_ACP_STREAM=0` disables both.

Adaptive keeps the full upstream instruction, including its opening suggestion. beforeFirstTool controls additional cues in concise and verbose modes. minIntervalMs controls supplemental checkpoints. Empty responses, tool calls and unanswered reminders do not reset the public-text clock. No style, format or length is imposed.

Adaptive ACP attempts two standard tool_call_update title changes after about 12 and 60 seconds on a foreground card, using the original ID. Approval waits pause reminders. Terminal updates restore the title. Clients may ignore title changes or retain one if interrupted without a terminal update. Both supported DSH builds reject concurrent prompts in one session. Clients own queuing and cancellation. The plugin never resubmits, fabricates acceptance or appends timer text to a reply.

ACP registers dsh-acp-stream:progress in the agent scope at the original section order and retires it after the turn. DSH persists guidance normally and input tokens may increase. Status updates add no model calls or private protocol extensions.

The agent must claim the message ID observed at ACP admission. Unmatched messages are skipped. Autonomous turns receive no new prompts from this feature. An automated caller submitting an ordinary user prompt can look identical to a person. Use native for unattended, externally delivered or strict-output sessions. The model decides whether to narrate. The client decides how to display or fold messages.

On resume, the loaded plugin uses the verified system prompt module to retire its previous section when inactive, including in native mode or with streaming disabled. History remains intact. Start a new session if the bundle is removed or skipped or the system prompt module is unverified.

## Client compatibility

Use this bundle with a supported DSH host and an ACP v1 client over stdio. The same transport serves local bots, project chats, editors and custom clients. It needs no client name, bot directory, external messaging command or vendor extension. The host owns [capability negotiation](https://agentclientprotocol.com/protocol/v1/initialization), tool calls and approvals. Host version checks still apply.

- Consume public text from `session/update` → `agent_message_chunk`. Preserve event order within each session. Group chunks by `messageId` when available. A client that only appends text can show the words but loses message boundaries. Do not use a live ID to join historical records.
- If the model writes a progress note before a tool, the client can display it during the turn. If it only calls tools, the plugin forwards the official tool events without inventing progress. The default mode adds no instructions. Optional guidance works without bot settings or external messaging tools.
- An optional preference for interactive tasks is “Give a short public update before the first tool and at significant milestones. Continue working in the same turn. Report observed results only.” Keep unattended and external delivery policies separate.
- The client suite uses real DSH with a simulated provider. It covers raw JSON-RPC with no client identity and SDK clients advertising file/terminal or form capabilities. These are protocol fixtures, not certifications of individual applications, rendering latency or model behavior.

## Behavior and limits

- Only successfully activated ACP agent and session instances qualify, including background turns. Track turns, steps, attempts, revisions and chunk indices. Ignore stale frames and defer on gaps.
- Use the host's `BlockAssembler` for the first public text block. Queue the first delta immediately, coalesce subsequent writes over roughly 12 ms and cap previews at 131072 UTF-16 units per attempt. Defer images, later blocks and overflow to official conversion. A pending tool or assistant update can suppress the next preview. A failed background image conversion may delay the interruption notice until the next ordered update. A background conversion failure without a preview may leave committed-only output until a foreground prompt completes normally or the session reconnects.
- A single queue serializes all output. Subtract only a locally written prefix of the first committed text block. A recoverable rejection leaves the missing text eligible at commit. A broken Web Stream terminates the connection. Notifications have no delivery acknowledgement or exactly-once guarantee.
- The live UUID stays on the wire for that message's remaining chunks. The durable ID becomes available only at commit. This bundle leaves the log untouched. Official `session/resume` does not replay history. Discard temporary views before merging history from another source.
- ACP v1 cannot generally retract output. A retried, rewritten or abandoned preview can leave text plus an interruption notice before a new message. Plain concatenating clients retain both. Use committed mode for strict consistency.
- Only public text is previewed. Official thought updates may follow early text. The host handles tool start, completion, failure and one-shot decisions. No extra reasoning or argument deltas are sent.

## Test from a source checkout

```sh
npm test
node test/integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js"
node test/clients.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js"
npm pack --ignore-scripts
node test/check-package.mjs ./dsh-acp-stream-0.9.2.tgz
node test/package.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" ./dsh-acp-stream-0.9.2.tgz
node test/progress-integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" ./dsh-acp-stream-0.9.2.tgz
node test/timeline-integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" ./dsh-acp-stream-0.9.2.tgz
node test/wait-integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js"
```

The integration suite creates temporary homes and drives real stdio JSON-RPC with a mock adapter. Before expanding version support, review host event order, content conversion and session contracts, update fingerprints and rerun the suite.

Independent MIT project. [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) is copyright DeepSeek under MIT. See the [ACP prompt turn specification](https://agentclientprotocol.com/protocol/prompt-turn).

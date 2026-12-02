---
name: command-hub
description: >-
  Guides the agent when working with the Command Hub (command-hub) plugin:
  opening the interactive side-pane/global panel via open_command_hub (/hub),
  lossless clean-dialogue handoff, in-place clean archive (--in-place), and
  session management.
---

# Command Hub Skill

- **Open Panel**: Call `open_command_hub` (or respond to `/hub`). Pass `{"tab": "conversations"}` to jump straight to session management.
- **Clean-Dialogue Handoff (exact current session)**: Run the bundled `clean-handoff-cli.mjs` path provided in the user prompt (which reads `ANTIGRAVITY_CONVERSATION_ID` from the active conversation shell, strips `thinking` / tool logs / system messages, saves `*_clean.md`, and creates a `[纯净接力]` session via `ConversationService/CreateConversation`). If localhost port access is blocked by the sandbox, retry only that command with `BypassSandbox: true`.
- **In-Place Clean Archive (`--in-place`)**: Run `clean-handoff-cli.mjs --in-place` to save `*_clean.md` without creating a new session, then remind the user they can run `/compact` safely with the saved anchor path preserved.

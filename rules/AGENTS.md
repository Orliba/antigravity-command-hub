# Command Hub Anti-Amnesia Rule

When a conversation has been compacted (`/compact`) or handed off via **Command Hub** and references a `*_clean.md` archive file:

1. **Mandatory Verification Before Acting**: Before answering detail questions, making architectural/research decisions, or editing files—if the relevant prior constraints, rejected options, file paths, or conclusions are not 100% verbatim in your current context, you **MUST** read the referenced `*_clean.md` file first (using `read_file`, or `ctx_search` if the archive is large).
2. **Never Guess From Vague Summaries**: Treat the user's exact requests and verified conclusions recorded inside `*_clean.md` as authoritative ground truth. Do not rely on lossy compaction summaries or guess missing parameters.
3. **Scope**: Skip reading `*_clean.md` only when the user explicitly starts a completely unrelated new topic.

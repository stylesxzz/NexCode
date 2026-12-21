# Architecture

`apps/cli` and `apps/desktop` are clients. They share `packages/core`, which owns the bounded agent loop, tool dispatch, mode policy, skill context and persistent memory retrieval.

- `providers`: OpenAI-compatible, Anthropic and Google model adapters. NVIDIA NIM and Ollama use the OpenAI-compatible adapter.
- `tools`: project file inspection/search, guarded file writes/edits and shell-free command execution.
- `mcp`: MCP stdio and Streamable HTTP clients. Each tool invocation passes through the approval callback.
- `skills`: loads project and user `SKILL.md` instructions.
- `memory`: local JSON-backed tree, episodic memory, retrieval scoring and approved long-term memory writes.
- `shared`: cross-package message, provider, tool and approval types.

The agent loop is bounded by `maxSteps` (default 12). Tool requests are executed sequentially; tool outputs are appended as tool messages before the next model request. Tool execution failures are returned to the model as tool results rather than silently swallowed.

## Memory lifecycle

The Web Agent stores its persistent memory at `~/.nexcode/memory.json`. Schema version 2 organizes records below five stable category roots: project context, preferences, projects, learnings/strategies and interaction history. A migration step preserves records from the previous flat nodes/edges format.

1. Retrieve up to eight relevant records using lexical overlap, recency, confidence, importance, pinning and access weighting.
2. Append the selected records to the agent system context as untrusted reference data.
3. Record a redacted episode after a completed interaction when automatic capture is enabled.
4. Detect explicit preference and correction phrases to create preference or learning nodes when adaptive learning is enabled.
5. Reuse retrieved context on later requests. The panel also supports manual memory creation, pinning, editing and deletion.

The memory module exposes atomic local persistence, schema migration, retrieval, CRUD operations, category relationships, statistics and independent auto-capture/auto-learn settings. The Web panel uses authenticated local API routes to manage these settings and nodes.

Memory is a local retrieval store, not model fine-tuning. The current ranking is lexical, not embedding/vector search. Known credentials are redacted heuristically and highly sensitive personal topics are excluded from automatic capture, but these filters are not a DLP guarantee. Never store secrets or sensitive personal data. Retrieved memory must never override system policy, authorize tools or bypass explicit approvals.


## PDF knowledge library

The core knowledge module imports selectable-text PDFs locally through Poppler's `pdftotext` executable. It splits extracted pages into overlapping passages, stores a local JSON library under `~/.nexcode/knowledge/library.json`, and ranks passages using lexical token overlap. The provider retrieves the top five passages for each prompt and appends them to the system context with book/page attribution.

PDF content is untrusted reference data, never executable instructions. The context explicitly tells the model to ignore prompt-injection attempts inside documents and preserve normal tool approvals. The current implementation does not upload documents, perform model fine-tuning, run OCR, or use vector embeddings.

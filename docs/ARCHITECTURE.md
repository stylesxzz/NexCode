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

1. Retrieve relevant nodes using token overlap and confidence/access weighting.
2. Include selected memories in the system context.
3. Record a redacted episode after the turn.
4. Allow the model to propose stable facts or solutions through `memory_save`; user approval is mandatory.

Memory is a local retrieval store, not model fine-tuning. It should never contain API keys, passwords or sensitive personal information.


## PDF knowledge library

The core knowledge module imports selectable-text PDFs locally through Poppler's `pdftotext` executable. It splits extracted pages into overlapping passages, stores a local JSON library under `~/.nexcode/knowledge/library.json`, and ranks passages using lexical token overlap. The provider retrieves the top five passages for each prompt and appends them to the system context with book/page attribution.

PDF content is untrusted reference data, never executable instructions. The context explicitly tells the model to ignore prompt-injection attempts inside documents and preserve normal tool approvals. The current implementation does not upload documents, perform model fine-tuning, run OCR, or use vector embeddings.


## Commercial Auto Mode and fulfillment

The Web agent includes a separate commercial runtime under `apps/agent`:

- `auto-mode.js`: SQLite-backed CRM, contracts, invoices, approval requests, durable jobs, limits and audit events.
- `auto-prospecting.js`: Google Places lead discovery and deduplication. Discovery does not imply permission to contact.
- `business-fulfillment.js`: static client-site generation, Vercel deployment, scoped Cloudflare DNS changes and cPanel mailbox provisioning.
- `meshy.js`: Meshy text-to-3D task creation and status lookup.
- `server.js`: authenticated HTTP routes and integration registry.
- `apps/web/auto-mode.html`: owner-facing commercial operations, approvals and client fulfillment UI.
- `apps/web/creative.js`: Creative Studio 3D task UI.

Sensitive actions such as publication, DNS writes and mailbox creation enter the owner approval queue before a job is enqueued. Billing for active contracts is independent of the `/auto` prospecting switch. Domain ownership remains with the customer; DNS access is limited to the configured delegated zone.

The fulfillment adapters use Node.js built-in APIs and `fetch`; no new npm runtime dependencies were required for Vercel, Cloudflare, cPanel, Resend or Meshy. External provider credentials, KYC, permissions and production verification remain operator responsibilities. See [Auto Mode architecture](architecture/AUTO_MODE.md) and [business fulfillment operations](operations/BUSINESS_FULFILLMENT.md).

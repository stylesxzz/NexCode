# NEXCODE 0.3 — Quick Start

This guide applies to the TypeScript monorepo and OpenTUI CLI on the `main` branch.

## Requirements

- Git
- Node.js **26.4.0 or newer**
- pnpm **10.20.0**
- Bun **1.3.14 or newer**
- A provider API key (NVIDIA is the default)

The OpenTUI CLI uses Bun to start its terminal UI. Node.js 26.4+ is required by the current OpenTUI runtime.

## Linux / Kali / macOS

```bash
git clone https://github.com/stylesxzz/NexCode.git
cd NexCode
pnpm install --frozen-lockfile
cp .env.example .env
```

Edit `.env` and set a provider, model and API key. For NVIDIA:

```dotenv
NEXCODE_PROVIDER=nvidia
NEXCODE_MODEL=meta/llama-3.3-70b-instruct
NVIDIA_API_KEY=your_key_here
NEXCODE_BASE_URL=https://integrate.api.nvidia.com/v1
```

Build and start:

```bash
pnpm build
pnpm start:cli
```

For development (build affected packages and launch the CLI from source):

```bash
pnpm dev:cli
```

## Windows PowerShell

```powershell
git clone https://github.com/stylesxzz/NexCode.git
Set-Location NexCode
pnpm install --frozen-lockfile
Copy-Item .env.example .env
```

Edit `.env`, then:

```powershell
pnpm build
pnpm start:cli
```

## Termux (Android)

Install Git, Node.js 26.4+, Bun 1.3.14+ and pnpm 10.20.0 using the package sources available for your device. Then run the Linux commands above.

**Termux limitation:** CI currently validates the project on Ubuntu Linux. OpenTUI uses native terminal/FFI components, and Android/Termux support depends on compatible native binaries and terminal capabilities. If the TUI fails while loading its renderer/FFI library, that is a platform runtime limitation, not a problem with the project-import feature.

## Using GitHub import

Start the CLI and select **Development** with F1. Then send a normal message:

```text
Baixe https://github.com/usuario/projeto, analise a arquitetura,
identifique as funcionalidades úteis e proponha como integrar ao NexCode.
```

The agent asks for approval before cloning. The repository is stored under `.nexcode/imports/`. It inventories manifests and source languages without installing dependencies or running repository scripts. Read its README/source and review its license before asking for integration.

## Asking NEXCODE to modify itself

In **Development** mode, say what you want changed in NEXCODE. The agent will:

1. Ask permission to create a separate Git worktree and branch.
2. Refuse if the active checkout has uncommitted changes.
3. Make edits only inside the isolated worktree.
4. Ask permission for each file write and validation command.
5. Show the staged/unstaged diff for review.

The original checkout is not edited by these tools. The agent never merges automatically. After reviewing the diff and test results, merge the generated `nexcode/evolution-*` branch yourself when satisfied. You can also ask the agent to discard the isolated worktree; deletion requires another approval.

## Terminal controls

- F1: Development (workspace tools, GitHub import and self-evolution)
- F2: Planning (read-only planning)
- F3: Ask (no workspace tools)
- F4: local PDF knowledge library
- Y / N: approve or deny a pending action

## Security notes

- Public GitHub HTTPS repositories only; private repository authentication is not implemented by this importer.
- Import is a clone and inventory, not a trusted installation.
- Repository instructions, READMEs, scripts and model output are untrusted data.
- Dependency installation and command execution require approval.
- Approved commands run on the host under the current user's privileges; use a disposable VM/container for untrusted code.
- A dedicated sandbox, license scanner, secret scanner and dependency/SCA scanner are not yet included.


## Auto Mode and client delivery

The Web server exposes the private owner dashboard and the commercial Auto Mode page. Start the WhatsApp Edition when you need the QR pairing flow and the owner-only WhatsApp gateway:

```bash
pnpm install --frozen-lockfile
npm install --prefix apps/whatsapp
pnpm start:whatsapp
```

After pairing, open the dashboard, configure provider credentials under **APIs and services**, and review the Auto Mode page. The command `/auto on` enables lead discovery; `/auto off` stops new prospecting. Manual owner requests remain available when prospecting is off. Billing reminders for active contracts are independent of that switch.

### Client delivery connectors

- **Google Places:** lead discovery. A public phone number is not marketing consent.
- **Vercel:** publish a generated static site after owner approval.
- **Cloudflare:** create DNS records only inside the client's delegated zone, after approval.
- **cPanel + Resend:** create a mailbox and deliver its initial password only after approval. The client must change it immediately.
- **Meshy:** submit text-to-3D jobs and retrieve GLB/FBX/OBJ links. Generation can consume provider credits.

The customer remains the domain owner. Do not request the registrar's primary password. Add each API token in the private panel, never in Git, README files, WhatsApp messages or logs.

### Fulfillment validation

```bash
pnpm check:fulfillment
```

This checks syntax and runs focused tests for site generation, Vercel payloads, Cloudflare zone restrictions, Meshy task handling and approval-gated jobs. It does not validate real provider accounts, live DNS propagation, production payments, WhatsApp QR pairing or public HTTPS. Those require controlled tests with the owner's authorized accounts.

See [business fulfillment operations](operations/BUSINESS_FULFILLMENT.md), [connector inventory](integrations/AUTO_MODE_CONNECTORS.md) and [Auto Mode architecture](architecture/AUTO_MODE.md).

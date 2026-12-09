# NexCode WhatsApp Edition

Gateway local para conversar com o agente NexCode pelo WhatsApp pessoal usando Baileys e QR Code.

## Requisitos

- Node.js 26.4+
- pnpm 10.20+
- Uma configuração de provedor/modelo já salva no NexCode
- WhatsApp no celular

## Instalação

Na raiz do repositório:

```bash
pnpm install --frozen-lockfile
npm install --prefix apps/whatsapp
```

## Iniciar

Na raiz do repositório:

```bash
pnpm start:whatsapp
```

O comando inicia o agente local, autentica o gateway usando o código de pareamento local do NexCode e mostra o QR Code do Baileys. No celular, abra **WhatsApp → Aparelhos conectados → Conectar aparelho** e leia o QR.

Depois de conectado, envie mensagens para a conversa **Mensagem para você** (self-chat). O gateway responde usando o mesmo runtime, modelo, ferramentas, workspace, Skills, MCP e memória disponíveis no agente local.

## Segurança

- Por padrão, apenas a conversa consigo mesmo é autorizada.
- Para autorizar contatos específicos, defina `NEXCODE_WHATSAPP_ALLOWLIST` com números internacionais separados por vírgula, somente dígitos e código do país.
- Exemplo: `NEXCODE_WHATSAPP_ALLOWLIST=5511999999999,5531999999999`.
- Não exponha a porta local do agente à internet.
- A sessão Baileys fica em `~/.nexcode/whatsapp-auth`, com permissões restritas. Não compartilhe nem versione essa pasta.
- O histórico separado por conversa fica em `~/.nexcode/whatsapp/history.json`.
- Revogue o dispositivo em **WhatsApp → Aparelhos conectados** se perder acesso ao computador/servidor.
- Baileys é uma integração comunitária não oficial e não é afiliada nem endossada pelo WhatsApp. Consulte e respeite os termos de uso da plataforma. Mudanças no WhatsApp podem interromper a conexão ou gerar restrições; use por sua conta e risco.

## Mídia

- Imagens: baixadas e enviadas ao runtime multimodal do NexCode (limite de 8 MB por imagem).
- Vídeos e documentos: baixados para `<workspace>/.nexo/whatsapp-media/` (limite de 24 MB) e referenciados no prompt. A análise visual direta de vídeo depende de ferramentas locais, como FFmpeg, e de um fluxo de análise configurado.
- Áudios, figurinhas, mensagens de voz e transcrição automática ainda não fazem parte desta primeira integração.

## Comandos

- `/status` — estado do agente e modelo ativo.
- `/skills` — lista Skills instaladas.
- `/skills instalar https://.../SKILL.md` — instala uma Skill por HTTPS.
- `/skills remover Nome` — remove uma Skill instalada.
- `/mcp` — lista servidores MCP cadastrados.
- `/mcp adicionar Nome|https://servidor/mcp` — cadastra um servidor MCP Streamable HTTP.
- `/mcp conectar Nome` — inicia conexão ou devolve o link de autorização OAuth.
- `/mcp remover Nome` — remove um servidor MCP.
- `/memoria` — mostra os registros recentes da árvore de memória.
- `/ajuda` — mostra instruções rápidas.

## Limitações desta primeira etapa

O gateway encaminha mensagens ao endpoint local `/api/chat` do NexCode. Ele reutiliza as capacidades existentes do agente; não adiciona por si só novos runtimes MCP, carregamento contextual de Skills ou sandbox. A instalação/execução desses recursos depende do estado do core NexCode.

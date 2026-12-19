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

## Modelos de IA e funções

Perfis padrão por função:

- **Cérebro principal:** Kimi K3.1 Pro (`moonshotai/kimi-k3.1-pro`) para raciocínio, planejamento e coordenação.
- **Executor de desenvolvimento:** GLM 5.3 Flash (`z-ai/glm-5.3-flash`) para editar arquivos, executar ferramentas, testar e consolidar as mudanças.
- **Arquiteto e depurador paralelo:** Nemotron 3 Ultra 550B (`nvidia/nemotron-3-ultra-550b-a55b`) para arquitetura, estratégia técnica, dependências e diagnóstico de bugs.
- **Engenharia e revisão paralela:** Nemotron 3.5 Super VL 120B (`nvidia/nemotron-3.5-super-vl-120b-a12b`) para implementação, qualidade, UX, segurança, testes e casos extremos.
- Os quatro perfis usam a mesma chave `NVIDIA_API_KEY`, configurada no painel `/integrations.html` ou no ambiente do processo. Em pedidos de desenvolvimento, Ultra e Super são consultados em paralelo e seus pareceres são entregues ao GLM; somente o GLM executa as alterações e os comandos. Para conversas comuns, o Kimi continua sendo o cérebro principal.

**Atenção ao acesso do Kimi:** o modelo aparece no catálogo NVIDIA, mas a disponibilidade de chamadas pela API pode estar limitada a preview/playground e variar por conta. Antes de depender dele, confirme no NVIDIA Build se a API está habilitada para sua conta. Se a NVIDIA ainda não liberou, o Kimi retornará erro de autorização/indisponibilidade; o GLM continua usando a mesma chave normalmente. Nunca envie chaves pelo WhatsApp nem as coloque no Git.

## APIs alternativas e modelos locais

O núcleo NexCode mantém perfis de modelos com endpoint compatível com OpenAI, identificador do modelo e chave próprios. Isso permite conectar provedores de API diferentes e servidores locais compatíveis com a API Chat Completions.

O runtime local GGUF atual utiliza `llama-server` do llama.cpp. Para usar um modelo local, instale o llama.cpp, importe um arquivo GGUF pelo painel local de modelos e selecione o perfil local. O gateway WhatsApp utiliza automaticamente o modelo ativo do núcleo.

Os perfis padrão usam APIs remotas. O NexCode mantém a opção de perfis alternativos e modelos locais GGUF. Em pedidos de desenvolvimento, os pareceres independentes dos dois Nemotron são incorporados ao contexto do GLM executor. 

## Iniciar

Na raiz do repositório:

```bash
pnpm start:whatsapp
```

O comando inicia o agente local, autentica o gateway usando o código de pareamento local do NexCode e mostra o QR Code do Baileys. No celular, abra **WhatsApp → Aparelhos conectados → Conectar aparelho** e leia o QR.

Depois de conectado, envie mensagens para a conversa **Mensagem para você** (self-chat). O gateway responde usando o mesmo runtime, modelo, ferramentas, workspace, Skills, MCP e memória disponíveis no agente local.

## Cadastro de clientes pela conversa

- Na conversa privada consigo mesmo, envie os dados do cliente e peça explicitamente: **“Salve esta ficha de cliente”**.
- O agente exige nome, telefone com código do país, e-mail, data de vencimento, canal de lembrete e consentimento explícito para o canal escolhido. Se faltar algo, pergunta antes de salvar.
- O cadastro é gravado em `~/.nexcode/clients.json`, sem abrir o painel. O comando `/clientes` continua disponível para listar os registros.
- Telefones já cadastrados não são duplicados.

## Modo privado e clientes de manutenção

- O agente só responde mensagens enviadas pelo próprio número conectado, na conversa pessoal consigo mesmo. Não há allowlist nem acesso de clientes ao agente.
- Clientes são cadastrados no painel local `/clients.html`; cada registro inclui nome, telefone, e-mail, próximo vencimento e canal autorizado.
- O plano padrão é R$ 100 por mês. Três dias antes do vencimento, o gateway cria uma cobrança Hodle de R$ 100 e envia QR Code + Pix copia e cola pelo canal escolhido.
- Após a Hodle confirmar `COMPLETED`, o próximo vencimento avança um mês automaticamente.
- Para WhatsApp, o lembrete sai pelo mesmo número pareado, para o telefone cadastrado. Para e-mail, configure SMTP em `/integrations.html`.
- Cadastre somente clientes que aceitaram receber lembretes no canal selecionado.
- Não exponha a porta local do agente à internet.
- A sessão Baileys fica em `~/.nexcode/whatsapp-auth`, com permissões restritas. Não compartilhe nem versione essa pasta.
- O histórico separado por conversa fica em `~/.nexcode/whatsapp/history.json`.
- Revogue o dispositivo em **WhatsApp → Aparelhos conectados** se perder acesso ao computador/servidor.
- Baileys é uma integração comunitária não oficial e não é afiliada nem endossada pelo WhatsApp. Consulte e respeite os termos de uso da plataforma. Mudanças no WhatsApp podem interromper a conexão ou gerar restrições; use por sua conta e risco.

## Mídia

- Imagens: baixadas e enviadas ao runtime multimodal do NexCode (limite de 8 MB por imagem).
- Vídeos e documentos: baixados para `<workspace>/.nexo/whatsapp-media/` (limite de 24 MB) e referenciados no prompt. A análise visual direta de vídeo depende de ferramentas locais, como FFmpeg, e de um fluxo de análise configurado.
- Áudios, figurinhas, mensagens de voz e transcrição automática ainda não fazem parte desta primeira integração.

## Bridge privada de notificações

A edição WhatsApp inicia uma bridge HTTP autenticada em loopback (`127.0.0.1`) antes de iniciar o agente. O Auto Mode pode reutilizar a sessão Baileys para enviar lembretes consentidos e o SMTP configurado no painel para e-mails. A porta é escolhida dinamicamente; opcionalmente, defina `NEXCODE_BRIDGE_PORT` para uma porta livre. A bridge não é publicada no domínio e exige um token aleatório em memória entre o processo pai e o agente.

## Comandos

- `/status` — estado do agente e modelo ativo.
- `/auto status` — status da operação comercial, tarefas e cobranças.
- `/auto on` — ativa a prospecção autônoma (quando os conectores e limites estiverem configurados).
- `/auto off` — interrompe novas prospecções; não pausa cobranças de contratos ativos.
- `/auto pause`, `/auto resume`, `/auto stop`, `/auto report` — pausar, retomar, acionar parada de emergência e consultar relatório.
- `/approve ID` — aprova uma ação sensível específica.
- `/reject ID motivo` — rejeita uma ação sensível pendente.

- `/skills` — lista Skills instaladas.
- `/skills instalar https://.../SKILL.md` — instala uma Skill por HTTPS.
- `/skills remover Nome` — remove uma Skill instalada.
- `/mcp` — lista servidores MCP cadastrados.
- `/mcp adicionar Nome|https://servidor/mcp` — cadastra um servidor MCP Streamable HTTP.
- `/mcp conectar Nome` — inicia conexão ou devolve o link de autorização OAuth.
- `/mcp remover Nome` — remove um servidor MCP.
- `/modelos` — lista os perfis de API e modelos locais configurados.
- `/modelo usar ID` — seleciona um perfil já cadastrado (não envie chaves secretas pelo WhatsApp).
- `/memoria` — mostra os registros recentes da árvore de memória.
- `/ajuda` — mostra instruções rápidas.

## Limitações desta primeira etapa

O gateway encaminha mensagens ao endpoint local `/api/chat` do NexCode. Ele reutiliza as capacidades existentes do agente; não adiciona por si só novos runtimes MCP, carregamento contextual de Skills ou sandbox. A instalação/execução desses recursos depende do estado do core NexCode.


## WhatsApp, visão multimodal e pagamentos Hodle

- **Cérebro:** `moonshotai/kimi-k3.1-pro` pela NVIDIA. **Desenvolvimento:** `z-ai/glm-5.3-flash` executa as tarefas; `nvidia/nemotron-3-ultra-550b-a55b` e `nvidia/nemotron-3.5-super-vl-120b-a12b` contribuem com pareceres paralelos. Todos usam a mesma chave NVIDIA.
- **Visão:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` para análise de imagens e vídeos recebidos pelo WhatsApp. A análise é enviada como contexto ao agente principal.
- **Imagem:** `black-forest-labs/flux-3-image-klein` pela NVIDIA FLUX API (`https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein`), usando a mesma `NVIDIA_API_KEY`. A saída é salva em `generated-media/` no workspace.
- **Áudio recebido:** notas de voz são processadas pelo Nemotron 3 Nano Omni após conversão FFmpeg para WAV; TTS de saída foi removido desta configuração.

Abra `http://127.0.0.1:4173/integrations.html`, pareie com o código exibido no terminal e configure as chave NVIDIA/Hodle. A chave NVIDIA autentica os perfis Kimi, GLM e os dois revisores Nemotron, desde que estejam habilitados para sua conta, e também pode ser fornecida por `NVIDIA_API_KEY`. As consultas aos dois revisores acrescentam chamadas e consumo de API em cada tarefa de desenvolvimento; se um revisor falhar ou não estiver liberado, o GLM continua sozinho.

### Hodle: Pix em reais → cripto na carteira

Configure o ambiente sandbox/produção, chave API, ativo, rede, endereço de destino, declaração do titular e subconta opcional. No painel, confirme KYC aprovado e Pix de terceiros habilitado somente após a Hodle liberar esses recursos na conta. A ferramenta `create_hodle_payment` cria a cobrança usando `POST /api/deposit/asset`. A ferramenta `check_hodle_payment` consulta o estado; só considere a cripto entregue quando o status for `COMPLETED`. No WhatsApp, o gateway envia o QR Pix como imagem e também o código copia e cola.

**Pré-requisitos da conta:** KYC aprovado, rota/ativo habilitados e, para cobranças pagas por clientes, permissão de depósitos de terceiros habilitada pela Hodle. A primeira entrega a uma carteira externa não declarada exige declaração ACAM. Consulte https://docs.hodle.com.br/docs/deposit-asset.

O sandbox não movimenta dinheiro real. Não envie chaves pelo WhatsApp. As credenciais são criptografadas com AES-256-GCM no `~/.nexcode/config.json`; a chave fica em `~/.nexcode/secrets.key`. Faça backup seguro dos dois arquivos juntos. O projeto não armazena PINs nem chaves privadas de carteira.

### Limitações e validação

A API multimodal aceita imagem e vídeo, mas a análise depende dos limites da NVIDIA (o modelo Omni documenta MP4 até 2 minutos). O teste de ponta a ponta ainda exige pareamento real, acesso de API aos modelos selecionados habilitado na NVIDIA e chave NVIDIA válida e conta Hodle sandbox/produção habilitada. Não considerar produção validada até testar esses fluxos.


### Link público da cobrança

Se a NexCode estiver publicada em um domínio HTTPS acessível ao pagador, defina `NEXCODE_PUBLIC_URL=https://seu-dominio.example` no ambiente do processo antes de iniciar o gateway. A criação da cobrança retornará `paymentUrl` no formato `https://seu-dominio.example/pay/{externalId}`; o gateway envia esse link junto com o QR Pix. Sem essa variável, o agente ainda envia o QR Code e o código Pix copia e cola, mas não gera um link público acessível pela internet. Configure HTTPS e um proxy reverso para o servidor local antes de compartilhar links externos.


## Dashboard privado e primeira configuração

- Inicie com `pnpm start:whatsapp`; o gateway inicia o agente local e imprime o endereço do painel e o QR do WhatsApp.
- Abra `http://127.0.0.1:4173/`. Na primeira configuração, crie uma senha de pelo menos 12 caracteres, informe o telefone do proprietário em formato internacional e a chave NVIDIA. A senha é guardada como hash scrypt; a sessão do navegador usa cookie HttpOnly temporário.
- Depois entre no painel com a senha. O QR aparece no bloco WhatsApp do dashboard. O número conectado precisa corresponder ao número do proprietário cadastrado; caso contrário, as mensagens para o agente ficam bloqueadas.
- O painel mostra contadores locais de mensagens recebidas/enviadas, execuções, erros e chamadas por modelo, atividade recente, estado WhatsApp e saúde das APIs. Os contadores mostram chamadas observadas pelo NexCode, não custo, tokens ou cota oficial da NVIDIA.
- O painel de clientes permanece em `/clients.html`; integrações em `/integrations.html`; o workspace web anterior fica em `/workspace.html`.

### Domínio público opcional

- Por padrão o servidor escuta em `127.0.0.1`, acessível apenas nesse computador.
- Para acesso de outros aparelhos, cadastre domínio HTTPS em Configurações. O valor é guardado, mas reinicie o NexCode para escutar em `0.0.0.0`. Configure também DNS e proxy reverso/túnel HTTPS (Caddy, Nginx ou Cloudflare Tunnel) para a porta local; salvar o domínio não publica a máquina automaticamente.
- Só defina `NEXCODE_TRUST_PROXY=1` atrás de um proxy confiável que sobrescreva `X-Forwarded-For` e `X-Forwarded-Proto`. Não exponha o servidor diretamente sem HTTPS e proxy reverso confiável.

### Notas de voz e chamadas

- Notas de voz recebidas são convertidas com FFmpeg para WAV e enviadas ao Nemotron 3 Nano Omni para análise. Instale FFmpeg (`sudo apt install ffmpeg` no Debian/Ubuntu; `pkg install ffmpeg` no Termux).
- O model card NVIDIA declara entrada WAV/MP3 e suporte de idioma em inglês; português precisa de validação. As respostas desta versão continuam em texto.
- Atendimento de chamadas WhatsApp e conversa por voz em tempo real ainda não estão implementados. Isso exige módulo VoIP compatível, canal de áudio em tempo real, FFmpeg e TTS; não é equivalente a receber uma nota de voz.


## Auto Mode comercial e entrega de clientes

O Auto Mode controla a prospecção, não o atendimento manual nem a cobrança de contratos já ativos. Use `/auto on` para habilitar prospecção e `/auto off` para interromper novas prospecções. Com ele desligado, continue solicitando tarefas normalmente ao agente. As cobranças de contratos ativos e os lembretes D-3 continuam independentes do estado do Auto Mode.

O painel privado `/auto-mode.html` permite acompanhar leads, clientes, contratos, faturas, jobs, aprovações e auditoria. O fluxo comercial segue estas regras:

- Leads descobertos começam com permissão de contato desconhecida. Registre evidência de permissão/base legal e respeite opt-out antes de abordar.
- Primeiro contato exige aprovação individual com revisão do destinatário e da mensagem.
- O gerador cria um site estático responsivo e uma prévia local; publicação Vercel exige aprovação.
- DNS Cloudflare só pode ser alterado na zona do cliente autorizada e após aprovação. A titularidade do domínio permanece com o cliente.
- Caixa postal pode ser criada por cPanel UAPI e senha inicial entregue via Resend após aprovação. O cliente deve alterar a senha imediatamente. Se o envio falhar após a criação, verifique a caixa no cPanel antes de tentar novamente.
- O Creative Studio pode criar tarefas text-to-3D via Meshy e consultar o progresso. A geração consome créditos do provedor e pede confirmação.
- Canva Connect e Google Workspace Admin SDK não estão implementados nesta etapa. CMS, loja virtual, editor visual completo e sites multipágina também não fazem parte do gerador atual.

Configure Vercel, Cloudflare, cPanel, Resend, Meshy e Google Places em **APIs e serviços** no painel. Não coloque tokens em mensagens WhatsApp, arquivos versionados ou logs. Consulte o [guia de entrega comercial](../../docs/operations/BUSINESS_FULFILLMENT.md) e o [inventário de conectores](../../docs/integrations/AUTO_MODE_CONNECTORS.md).

### Validação local

Na raiz do monorepo:

```bash
pnpm install --frozen-lockfile
npm install --prefix apps/whatsapp
pnpm check:fulfillment
pnpm start:whatsapp
```

A integração com contas externas, DNS público, QR/reconexão Baileys, webhooks e cobrança real ainda precisa ser testada com as credenciais e autorizações do proprietário. CI não valida serviços externos.

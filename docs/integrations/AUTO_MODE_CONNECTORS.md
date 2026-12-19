# NexCode Auto Mode — APIs e servidores MCP necessários

Este inventário foi preparado para as decisões aprovadas: domínio pertence ao cliente; e-mail deve ser provisionado automaticamente quando possível e de forma assistida nos demais casos; ações sensíveis exigem aprovação do proprietário.

> Estado do código em 19/12/2026: a base persistente de Auto Mode, fila, agendador, CRM mínimo, contratos, aprovações e APIs locais estão em `apps/agent/auto-mode.js` e `apps/agent/server.js`. Hodle é o provedor prioritário para cobrança Pix→cripto, com webhook HMAC e reconciliação; Asaas é alternativa opcional quando configurado. SMTP/Resend e WhatsApp Cloud são canais alternativos de notificação conforme credenciais e consentimento. A operação precisa ser validada em sandbox antes da produção. Também foi adicionada descoberta de leads via Google Places API (New), com auditoria PageSpeed opcional, deduplicação e limite diário. Leads são gravados com `contactPermission: unknown`; isso NÃO habilita contato automático. A branch de entrega comercial adiciona primeiro contato sujeito a consentimento documentado e aprovação individual, geração de site estático, publicação Vercel aprovada, DNS Cloudflare com escopo de zona, provisionamento cPanel + Resend aprovado e geração Meshy text-to-3D. Canva OAuth, Google Workspace Admin SDK, CRM externo, CMS multi-página e pipeline 3D/Blender avançado continuam pendentes. A presença de uma integração cadastrada não significa que as credenciais estão conectadas ou que a conta externa foi validada.

## 1. Stack mínima recomendada

| Área | Recomendação | Para que serve | Prioridade |
|---|---|---|---|
| Modelos de IA | NVIDIA API / NVIDIA NIM | Planejamento, código, análise de sites, texto e imagem, conforme modelos habilitados na conta | Já adotado |
| Banco e fila | SQLite local inicialmente; PostgreSQL/Neon quando houver múltiplos workers ou host distribuído | Leads, clientes, contratos, faturas, aprovações, jobs e auditoria | Alta |
| Descoberta de empresas | Google Places API (New) + pesquisa web com Tavily ou Brave | Encontrar empresas e registrar origem/website; não equivale a autorização para marketing | Alta |
| CRM | CRM interno do NexCode; HubSpot opcional | Etapas de vendas, contatos, propostas e histórico | Alta |
| Cobranças BRL | Hodle API (prioritária) e Asaas opcional | Depósitos Pix/cripto e reconciliação Hodle; Asaas como fallback configurado separadamente | Alta |
| E-mail transacional | Resend API | Enviar avisos de cobrança, propostas e mensagens de serviço com rastreabilidade | Alta |
| WhatsApp comercial | WhatsApp Business Platform Cloud API (Meta) | Contato e atendimento comercial autorizado, templates e webhooks | Alta |
| DNS | Cloudflare API | Configurar A, AAAA, CNAME, TXT e MX em zonas autorizadas pelo cliente | Alta |
| Hospedagem | Cloudflare Pages/Workers ou VPS + Docker/Coolify | Publicar sites e previews, com custos dentro do orçamento aprovado | Alta |
| Design | Canva Connect APIs ou Canva MCP | Criar/editar/exportar peças, propostas, apresentações e kits de marca | Média |
| 3D | Meshy API v2 + Blender em modo headless | Gerar modelos 3D, texturas e conversões; renderização local com Blender | Média |
| Vídeo | Replicate API ou provedor compatível com jobs assíncronos | Gerar vídeos e acompanhar estado/custos da tarefa | Média |
| E-mail corporativo | Google Workspace Admin SDK ou cPanel UAPI | Criar caixas/usuários quando domínio, plano e licenças estiverem prontos | Média |
| QA de sites | Playwright MCP + Lighthouse/PageSpeed Insights | Testar navegação, formulários, responsividade e desempenho | Média |
| Repositórios e CI | GitHub API/MCP + GitHub Actions | Gerar projetos, commits, PRs e validar builds | Alta |

## 2. APIs por função

### IA, raciocínio e desenvolvimento
- **NVIDIA API/NIM:** manter a chave NVIDIA já usada pelo NexCode; conferir no catálogo da conta quais modelos e endpoints estão efetivamente habilitados.
- **OpenAI-compatible APIs:** interface alternativa para provedores e modelos que usem Chat Completions.
- **Replicate:** API de previsões assíncronas, útil para tarefas de imagem, vídeo e modelos especializados. Os IDs de modelo, versões, entradas, custo e tempos devem ser validados antes de cada integração.
- **NVIDIA Image Generation:** pode permanecer como primeira opção para geração de imagens quando o endpoint e o modelo estiverem liberados à conta.

### Prospecção e inteligência comercial
- **Google Places API (New), Text Search:** integração de descoberta implementada em `apps/agent/auto-prospecting.js`. Recebe consultas separadas por `;` em `NEXCODE_AUTO_PROSPECT_QUERIES`, cria leads deduplicados e limita novos cadastros por dia. O campo de telefone público é apenas referência; cada lead fica com permissão de contato `unknown`. PageSpeed Insights pode auditar até o limite configurado por `NEXCODE_AUTO_PROSPECT_AUDIT_LIMIT` quando `PAGESPEED_API_KEY` estiver disponível. Respeitar políticas, atribuição, limites e retenção do Google.
- **Tavily Search API ou Brave Search API:** encontrar páginas públicas, referências e notícias empresariais. São fontes auxiliares; o CRM deve guardar URL, horário da coleta e motivo da qualificação.
- **PageSpeed Insights API / Lighthouse:** auditar desempenho, SEO técnico e acessibilidade básica de sites.
- **HubSpot CRM API (opcional):** sincronizar contatos, empresas e negócios se o CRM interno deixar de ser suficiente.

### Vendas, e-mail e comunicação
- **WhatsApp Business Cloud API (Meta):** adaptador de lembretes implementado, condicionado a `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_BILLING` e template aprovado. O template esperado tem cinco parâmetros de corpo: nome do cliente, valor, vencimento, link (ou Pix), e Pix copia e cola. Prospecção e vendas via WhatsApp ainda não foram implementadas. Mensagens fora da janela de atendimento exigem templates aprovados.
- **Baileys:** pode continuar útil para desenvolvimento/testes com o WhatsApp pessoal, mas é uma integração comunitária não oficial. Não deve ser a única base de uma operação comercial que precise de disponibilidade e conformidade previsíveis.
- **Resend:** adaptador implementado para o envio do lembrete por e-mail, usando `RESEND_API_KEY` e `NEXCODE_EMAIL_FROM`. Verifique o domínio remetente e SPF/DKIM/DMARC; o código envia chave de idempotência por fatura.
- **Gmail API:** alternativa para enviar e-mail por uma conta Google autorizada; usa `messages.send` e OAuth.
- **Google Workspace Admin SDK — Directory API:** criar/gerenciar usuários e grupos do domínio. A propriedade do domínio precisa estar verificada e caixas de e-mail dependem das licenças/edição contratadas.
- **cPanel UAPI:** opção para provedores que hospedam o domínio/e-mail em cPanel. A disponibilidade depende do host e das permissões da conta.

### Cobranças e pagamentos
- **Asaas API:** integração inicial implementada para criação de clientes, cobrança Pix, consulta do QR/copia e cola e conferência por webhook no servidor. O endpoint público é `/webhooks/asaas`; configure `ASAAS_WEBHOOK_TOKEN` (segredo próprio do webhook, distinto da API key) e selecione eventos `PAYMENT_RECEIVED`. O backend consulta a cobrança no Asaas e só renova contrato se a API confirmar status `RECEIVED`, valor exato e referência da fatura. A documentação oferece também boleto, cartão, assinaturas e Pix Automático, mas esses produtos adicionais ainda não estão implementados neste adaptador. Comece no Sandbox.
- **Hodle API:** manter como integração opcional para o fluxo Pix que resulta em aquisição/entrega de cripto. Não tratar automaticamente esse fluxo como assinatura recorrente tradicional. Validar KYC, habilitação para depósitos de terceiros e declarações de carteira aplicáveis; a API deve ser conciliada por webhooks autenticados.
- **Stripe Billing:** alternativa se o produto passar a atender clientes internacionais ou precisar de um ecossistema global de assinaturas. Não é requisito para o primeiro lançamento no Brasil.
- **Regra do produto:** nenhuma cobrança pode ser considerada paga por texto, screenshot ou mensagem do cliente. Somente status vindo de API/webhook autenticado e idempotente altera o estado financeiro.

### Domínio, DNS e hospedagem
- **Cloudflare DNS API:** criar/editar registros de zona com token de escopo mínimo. O cliente permanece proprietário do domínio; o NexCode recebe apenas acesso delegado à zona e às operações necessárias.
- **Cloudflare Pages/Workers API:** publicar sites e aplicações, com preview antes da produção.
- **GitHub API/Actions:** alternativa para fluxo de build e deploy ligado ao repositório do cliente.
- **Registro.br:** domínios .br devem continuar em nome do cliente. A automação EPP do Registro.br não é uma API pública irrestrita: o acesso é reservado a provedores aprovados após homologação técnica. Para o primeiro produto, orientar o cliente a registrar/renovar o domínio e automatizar apenas o DNS delegado.
- **VPS + Docker/Coolify:** alternativa de menor custo fixo quando o volume justificar self-hosting. É preciso monitorar recursos, backups, TLS, atualizações e disponibilidade.

### Design, imagem, 3D e vídeo
- **Canva Connect REST APIs / Canva MCP:** criação, edição, pesquisa e exportação de designs. Autofill usa templates com campos definidos e requer planos compatíveis; autenticação de usuário é OAuth.
- **Meshy API v2:** geração de modelos a partir de texto ou imagem, texturização, tarefas assíncronas e recuperação do resultado por ID. Usar a v2; não iniciar uma integração nova na API v1, cujo encerramento está previsto para 15/03/2027. Conferir modelos atuais e datas de descontinuação antes de cada release.
- **Blender Python API (`bpy`):** alternativa local para renderizar, converter, editar e automatizar cenas 3D. Requer CPU/RAM/armazenamento suficientes; não é uma API hospedada e não substitui um gerador 3D generativo.
- **Replicate API:** criação e consulta de tarefas assíncronas para vídeo ou modelos especializados; selecionar modelos por custo, licença e qualidade.
- **Armazenamento de mídia:** Cloudflare R2 ou S3 compatível para guardar os resultados; usar URLs assinadas e políticas de retenção por cliente.

## 3. MCPs recomendados para o agente

MCP é a camada de ferramentas/contexto do agente. Não substitui o banco, o scheduler, webhooks autenticados ou a fila durável: pagamentos e jobs críticos devem continuar com execução determinística no backend.

| MCP | Uso no NexCode | Observações |
|---|---|---|
| GitHub MCP | Repositórios, issues, PRs, commits e CI | Já há conexão GitHub disponível nesta sessão; a instância do NexCode precisará da própria autorização/token |
| Cloudflare API MCP | DNS, Workers, Pages, R2, segurança e documentação | MCP remoto oficial: `https://mcp.cloudflare.com/mcp`; autorizar por OAuth e escopos mínimos |
| Canva MCP | Criar, editar, buscar, organizar e exportar designs | App no Canva Developer Portal, habilitar Canva MCP e autenticar cada usuário via OAuth |
| Meshy Remote MCP | Ferramentas de geração/edição 3D | Conferir a documentação atual do Meshy e configurar sua API key/conta |
| Playwright MCP | Navegar e testar websites em browser real | Pacote `@playwright/mcp`; usar apenas em sites próprios ou explicitamente autorizados |
| Neon MCP (opcional) | Administrar PostgreSQL e consultar dados | Útil se migrarmos do SQLite local para PostgreSQL hospedado |
| MCP interno NexCode Auto | Leads, CRM, contratos, aprovações, jobs, faturamento e auditoria | Deve ser desenvolvido pelo NexCode com permissões por função e aprovação obrigatória para ações sensíveis |
| Google Workspace MCP (opcional) | Gmail, Drive e Calendar | Alternativamente integrar diretamente as APIs Google via OAuth, com os escopos mínimos necessários |
| HubSpot MCP (opcional) | CRM externo, contatos e negócios | Usar apenas se optar por manter o CRM fora do NexCode |

**Importante:** não é necessário criar um MCP separado para toda API. Para ações financeiras, envio de mensagens, DNS e provisionamento de contas, um adaptador REST interno com validação de entrada, idempotência, autorização e trilha de auditoria costuma ser mais seguro e previsível.

## 4. Variáveis de ambiente previstas

Copie o modelo `.env.auto.example` para o ambiente privado de execução. Não coloque valores reais no GitHub, em issues, em mensagens do WhatsApp ou em logs.

- `NEXCODE_AUTO_MODE_DB`, `NEXCODE_AUTO_MODE_INTERVAL_MS`: arquivo SQLite persistente e intervalo do worker.
- `ASAAS_API_KEY`, `ASAAS_BASE_URL`, `ASAAS_WEBHOOK_TOKEN`: cobrança Brasil e autenticação do webhook (já usados pelo adaptador de cobrança).
- `RESEND_API_KEY`, `NEXCODE_EMAIL_FROM`: envio transacional de lembretes (já usados pelo adaptador).
- `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_GRAPH_API_VERSION`, `WHATSAPP_TEMPLATE_BILLING`, `WHATSAPP_TEMPLATE_LANGUAGE`: WhatsApp oficial; o adapter de lembretes usa as credenciais e o template.
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`: DNS, Pages, Workers e R2.
- `GOOGLE_MAPS_API_KEY`, `NEXCODE_AUTO_PROSPECT_QUERIES`, `PAGESPEED_API_KEY`, `NEXCODE_AUTO_PROSPECT_AUDIT_LIMIT`, `TAVILY_API_KEY` ou `BRAVE_SEARCH_API_KEY`: descoberta e pesquisa. Places e PageSpeed estão ligados ao worker de qualificação; Tavily/Brave ainda não.
- `CANVA_CLIENT_ID`, `CANVA_CLIENT_SECRET`, `CANVA_REDIRECT_URI`: OAuth Canva.
- `MESHY_API_KEY`, `REPLICATE_API_TOKEN`: geração 3D e tarefas multimídia.
- `GOOGLE_WORKSPACE_ADMIN_EMAIL`, credenciais OAuth/service account e delegação de domínio: provisionamento de e-mail corporativo.
- `HUBSPOT_PRIVATE_APP_TOKEN`: CRM externo opcional.
- `NEXCODE_AUTO_DAILY_LEAD_LIMIT`, `NEXCODE_AUTO_DAILY_MESSAGE_LIMIT`, `NEXCODE_AUTO_MONTHLY_SPEND_LIMIT_BRL`: limites comerciais e orçamentários.

O processo já usa `NEXCODE_AUTO_MODE_DB` e `NEXCODE_AUTO_MODE_INTERVAL_MS`. `GOOGLE_MAPS_API_KEY` com `NEXCODE_AUTO_PROSPECT_QUERIES` registra o worker de descoberta e inicia uma busca diária somente quando `/auto` estiver ligado; `PAGESPEED_API_KEY` habilita auditoria adicional. `ASAAS_API_KEY`, `ASAAS_BASE_URL`, `ASAAS_WEBHOOK_TOKEN`, `RESEND_API_KEY`, `NEXCODE_EMAIL_FROM`, `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_BILLING` e `WHATSAPP_TEMPLATE_LANGUAGE` já são lidos pelo adaptador de cobrança. As demais variáveis são requisitos de configuração para adaptadores ainda não conectados.

## 5. Ordem para conectar os provedores

1. **Ambiente persistente:** manter o volume `~/.nexcode` em disco confiável, backups e monitoramento; SQLite serve para a primeira instância. Migrar para Postgres se houver múltiplos hosts/workers.
2. **Cobrança em Sandbox:** manter Hodle como provedor prioritário; Asaas é opcional. Configurar webhooks e validar eventos duplicados, atrasados e fora de ordem.
3. **E-mail transacional:** conectar Resend e verificar o domínio remetente. Testar primeiro para seu próprio endereço.
4. **WhatsApp comercial:** criar os ativos Business da Meta, aprovar templates e validar opt-in/opt-out. O número pessoal Baileys não deve ser o canal de disparo comercial.
5. **DNS e publicação:** token Cloudflare com DNS Edit apenas para zona de um cliente, preview, aprovação sensível e rollback.
6. **Prospeção:** configurar Google Places ou outro provedor permitido, definir região/categorias/limites e testar apenas criação de leads; envio permanece desligado até revisão de compliance.
7. **Design e mídia:** Canva OAuth/MCP, Meshy v2, Blender e Replicate; aplicar limites por job e aprovação para gasto.
8. **Provisionamento e CRM externo:** Google Workspace/cPanel e HubSpot somente quando a demanda justificar o custo e as licenças.

## 6. Barreiras que não podem ser removidas

- `/auto off` para novos leads e novos contatos, mas não suspende cobrança de contratos ativos.
- Cada lead guarda sua fonte e data de coleta. Não enviar marketing indiscriminado, nem contornar limites de plataforma.
- Opt-out bloqueia novos contatos pelo canal indicado.
- Cliente controla domínio e credenciais; tokens DNS são delegados, limitados e revogáveis.
- Compras, pagamentos, assinatura/aceitação de contratos, alterações de escopo/preço e operações irreversíveis exigem aprovação específica.
- Sem limite orçamentário e configuração mínima, não iniciar gastos.
- Segredos ficam em vault/variáveis de ambiente, nunca em arquivos commitados.
- Falha de API ou webhook deve criar pendência e alerta, nunca registrar pagamento ou entrega como concluída sem confirmação.

## 7. Referências oficiais

- NVIDIA: https://build.nvidia.com/
- Asaas: https://docs.asaas.com/ (assinaturas: https://docs.asaas.com/docs/subscription; Pix Automático: https://docs.asaas.com/docs/pix-automatico)
- Hodle: https://docs.hodle.com.br/docs/overview
- Meta WhatsApp Business Platform: https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/
- Resend: https://resend.com/docs
- Gmail API: https://developers.google.com/workspace/gmail/api/guides/sending
- Google Workspace Directory API: https://developers.google.com/workspace/admin/directory/v1/guides/manage-users
- Google Places API (New): https://developers.google.com/maps/documentation/places/web-service/text-search
- Cloudflare DNS API: https://developers.cloudflare.com/api/dns/records/methods/create/
- Cloudflare MCP: https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/
- Canva APIs: https://www.canva.dev/docs/apps/rest-apis/reference/
- Canva MCP: https://www.canva.dev/docs/apps/mcp/
- Meshy API v2: https://docs.meshy.ai/en/api/v2
- Replicate: https://replicate.com/docs/topics/predictions/create-a-prediction
- Blender Python API: https://docs.blender.org/api/current/
- HubSpot CRM: https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
- Registro.br EPP: https://registro.br/tecnologia/provedores-de-hospedagem/epp
- MCP specification: https://modelcontextprotocol.io/specification/
- Playwright MCP: https://github.com/microsoft/playwright-mcp


## 7. Estado da entrega comercial

Consulte [BUSINESS_FULFILLMENT.md](../operations/BUSINESS_FULFILLMENT.md) para configuração exata de Vercel, Cloudflare, cPanel, Resend e Meshy, e para as limitações e verificações de produção. Os adaptadores exigem credenciais e consentimentos do proprietário/cliente; CI não valida contas externas.


## 7. Implementado na branch de entrega comercial

- `apps/agent/business-fulfillment.js`: geração de site estático, deploy Vercel, DNS Cloudflare e provisionamento cPanel.
- `apps/agent/meshy.js`: geração text-to-3D e consulta de tarefas Meshy.
- `apps/agent/server.js`: endpoints autenticados e registro de serviços pelo painel.
- `apps/web/auto-mode.html` e `apps/web/auto-mode.js`: interface de site, DNS, e-mail e aprovações.
- `apps/web/workspace.html` e `apps/web/creative.js`: ferramenta de geração 3D.
- Testes: `apps/agent/business-fulfillment.test.js`, `apps/agent/meshy.test.js` e `apps/agent/auto-mode.test.js`.

Não foram adicionadas dependências npm específicas para esses adaptadores: eles usam `fetch`, `node:crypto`, `node:fs` e `node:path` nativos do Node.js. O lockfile pnpm não precisa mudar enquanto os manifests não receberem novas dependências.

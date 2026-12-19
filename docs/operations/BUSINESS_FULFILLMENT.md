# NexCode — entrega comercial e integrações

Status: branch `feat/auto-business-fulfillment`, PR #25.

Este documento descreve os adaptadores implementados nesta branch e os requisitos externos que o proprietário precisa fornecer. Código integrado não significa que uma conta de provedor já esteja contratada, autorizada ou autenticada.

## Fluxo comercial
1. /auto on habilita a descoberta de leads; /auto off interrompe a prospecção. O atendimento manual continua disponível por comandos quando o modo está desligado.
2. Leads encontrados pelo Google Places começam sem permissão de contato. O NexCode não dispara mensagem para telefone/e-mail público sem evidência documentada de base legal e permissão apropriada.
3. Primeiro contato comercial exige aprovação individual. O painel mostra destinatário e mensagem para revisão. Opt-out impede novos contatos conforme o canal ou globalmente.
4. Geração de site cria uma prévia local no diretório generated-sites/. A publicação na Vercel é uma tarefa sensível e exige aprovação.
5. Registros DNS Cloudflare são limitados à zona configurada e exigem aprovação. O domínio continua pertencendo ao cliente.
6. Criação de caixa cPanel exige integração cPanel e Resend, além de aprovação individual. A senha inicial é gerada no worker e enviada ao endereço indicado; o cliente deve alterá-la imediatamente.
7. Cobranças de contratos ativos são independentes do interruptor de prospecção. Hodle permanece o provedor prioritário configurado no painel, sujeito a KYC e habilitação de depósitos de terceiros pelo próprio provedor.

## Configuração pelo painel — APIs e serviços

Crie uma integração em APIs e serviços. O campo Provedor precisa usar um dos identificadores abaixo. Tokens vão no campo Segredo; nunca os coloque na URL ou no campo de observações.

| Provedor | Tipo | Campo Conta | Campo Endpoint | Segredo |
|---|---|---|---|---|
| vercel-deploy | API | Project ID Vercel | opcional | Vercel Access Token |
| cloudflare-dns | API | ZONE_ID\\|dominio.com.br | opcional | API Token com Zone DNS Edit |
| cpanel-email | E-mail | usuário cPanel | https://cpanel.dominio.com | cPanel API Token |
| resend | E-mail | remetente verificado, ex. NexCode <noreply@dominio.com> | opcional | Resend API Key |
| meshy | Mídia | opcional | opcional | Meshy API Key |
| google-places | API | opcional | opcional | Google Maps Platform API Key |
| pagespeed | API | opcional | opcional | PageSpeed API Key |

### Vercel
- Crie um projeto Vercel e gere um token com acesso somente ao projeto necessário.
- Copie o Project ID em Project Settings.
- Cadastre vercel-deploy, Project ID em Conta e token em Segredo.
- O NexCode envia os arquivos estáticos do site gerado para uma implantação de produção. Domínio personalizado é adicionado ao projeto após a implantação, mas a ativação ainda depende da validação DNS e da propriedade do cliente.

### Cloudflare DNS
- O cliente deve autorizar explicitamente o NexCode a administrar a zona.
- Crie API Token com escopo mínimo: Zone / DNS / Edit e restrito à zona do cliente.
- Conta usa exatamente ZONE_ID|dominio-da-zona, por exemplo abc123|cliente.com.br.
- O código rejeita registros fora da zona, tipos não permitidos e CNAME na raiz. A criação exige aprovação na fila.
- Para CNAME de www apontando para Vercel, use o destino DNS indicado no painel Vercel para aquele projeto. Não copie um destino genérico sem conferir as instruções atuais da conta.

### cPanel e Resend
- O cPanel deve permitir UAPI pela porta 2083 e o token deve ter permissões de gerenciamento de e-mail.
- Endpoint é o host HTTPS do cPanel; Conta é o usuário cPanel.
- Resend deve ter domínio remetente verificado e permissão para enviar. Conta é o campo From completo.
- A criação de caixa e o envio da senha inicial só ocorrem após aprovação individual. Não use esse fluxo para enviar senhas de contas antigas ou já existentes. Oriente o cliente a alterar a senha imediatamente.
- Se a entrega por Resend falhar após a criação da caixa, confira o cPanel antes de tentar novamente para evitar confusão com uma conta já criada.

### Meshy 3D
- Cadastre meshy como tipo Mídia e cole a API key.
- O Creative Studio cria tarefas text-to-3D e consulta o progresso; quando concluídas, apresenta os links de GLB/FBX/OBJ retornados pelo Meshy.
- A geração é cobrada/consome créditos na conta Meshy. Confirme custo e saldo no provedor antes de gerar.

### Imagens e vídeo
- Imagens usam o provedor configurado no painel de integrações (NVIDIA FLUX ou provedor de imagem compatível).
- Vídeos usam Replicate e o identificador de modelo configurado no Creative Studio.
- Confirme preços, limites, licenças e direitos de uso de cada modelo.

## Limitações explícitas
- O construtor atual cria sites estáticos responsivos a partir de um brief, serviços e contatos. Ele não substitui ainda um editor visual completo, CMS, loja virtual, área autenticada ou construtor multi-página.
- Publicação Vercel e DNS Cloudflare dependem de contas, tokens e projeto/zona do cliente.
- A integração DNS é Cloudflare; outros registradores/DNS ainda não têm adaptador.
- Criação de caixa postal automática cobre cPanel UAPI + Resend. Google Workspace Admin SDK ainda não está implementado.
- Meshy oferece geração text-to-3D e consulta de tarefas; edição 3D avançada, rigging, Blender render farm e entrega de cenas editáveis não estão implementados.
- Canva Connect/Canva MCP ainda precisa de OAuth, aprovação de escopos e configuração da aplicação Canva. A integração genérica de serviços não significa que Canva já esteja operacional.
- Não houve teste real de contas Vercel, Cloudflare, cPanel, Resend, Meshy ou Hodle nesta branch. Use credenciais sandbox/teste primeiro.
- QR de WhatsApp, recebimento de mensagens, SMTP, domínio público, TLS, DNS, webhook e transações precisam de validação no host final. CI não substitui esse teste.

## Segurança e produção
- Mantenha o painel atrás de HTTPS, senha forte e acesso restrito.
- Use tokens de privilégio mínimo e separados por cliente quando possível.
- Faça backup conjunto de ~/.nexcode/config.json, secrets.key e auto-mode.sqlite; mantenha os backups criptografados.
- Revise a fila de aprovações e a auditoria diariamente.
- Não habilite o modo produção da Hodle sem confirmação de KYC, permissões e webhook com segredo forte.
- Não publique credenciais em issues, commits, logs ou capturas de tela.

## Pacotes e instalação

Os adaptadores de site, DNS e Meshy usam APIs HTTP com `fetch` e módulos nativos do Node.js. Não foi adicionada dependência npm para Vercel, Cloudflare, cPanel, Resend ou Meshy; por isso `pnpm-lock.yaml` permanece inalterado.

- Raiz do monorepo: `pnpm install --frozen-lockfile`.
- WhatsApp Edition: `npm install --prefix apps/whatsapp` (pacote mantido fora do workspace pnpm).
- Web: `pnpm start:web`.
- WhatsApp + QR: `pnpm start:whatsapp`.
- Validação dos conectores: `pnpm check:fulfillment`.

Requisitos documentados: Node.js 26.4+, pnpm 10.20.0 e, para a CLI/TUI, Bun 1.3.14+. Não instale pacotes globalmente para executar os adaptadores.

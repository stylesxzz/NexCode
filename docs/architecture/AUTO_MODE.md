# NexCode Auto Mode — arquitetura e plano de implementação

Status: proposta técnica aprovada para orientar a implementação. Este documento não afirma que os módulos descritos já estejam operacionais.

## 1. Decisões de produto

- O comando `/auto` controla somente a operação comercial autônoma (prospecção e aquisição de clientes).
- Sem `/auto`, o agente permanece no modo assistido: só executa tarefas iniciadas pelo proprietário, respeitando as políticas de aprovação.
- A cobrança e a manutenção de contratos já ativos são um serviço independente do Auto Mode. Desligar a prospecção não pausa obrigações financeiras ou notificações previamente autorizadas.
- Domínios pertencem ao cliente. O NexCode pode orientar a configuração ou aplicar DNS por integração autorizada e de escopo mínimo. Nunca solicitar a senha principal do registrador.
- E-mail corporativo: provisionamento automático quando o provedor e as licenças permitirem; caso contrário, fluxo assistido/manual com instruções claras.
- Aprovação `sensitive`: tarefas rotineiras e reversíveis dentro dos limites configurados podem prosseguir; pagamentos, compras, contratação/renovação de serviços, compromissos contratuais, publicação que implique obrigação financeira e ações irreversíveis exigem aprovação explícita do proprietário.

## 2. Modos e comandos

### Modo assistido (padrão)

- `/auto status`: informa se a prospecção está ligada, fila e última execução.
- `/auto on`: ativa a prospecção autônoma após validar configuração, limites, canais e consentimentos.
- `/auto off`: interrompe novas prospecções e novos contatos; não interrompe cobrança, suporte ou tarefas já contratadas.
- `/auto pause`: pausa workers comerciais e mantém dados/fila.
- `/auto resume`: retoma após validação.
- `/auto stop`: kill switch; cancela tarefas comerciais não iniciadas e sinaliza workers em execução para parar com segurança.
- `/auto report`: resumo de leads, propostas, conversões, receita e tarefas pendentes.
- `/approve <id>` e `/reject <id>`: decisões sobre ações sensíveis pendentes.

Mensagens naturais no WhatsApp continuam sendo tarefas manuais quando o Auto Mode está desligado. A palavra-chave `/auto` deve ser interpretada apenas como comando de controle, não como autorização genérica para gastar, contratar ou assumir obrigações.

## 3. Serviços independentes

1. **AutoControl** — estado persistente do modo comercial, permissões, limites, pausa e kill switch.
2. **AutoProspecting** — descoberta de empresas a partir de fontes públicas permitidas, deduplicação e avaliação de oportunidade.
3. **AutoOutreach** — elaboração e envio individualizado de contato por canal permitido, com limites, registro de origem e opt-out.
4. **AutoWeb** — geração de protótipo/site em workspace isolado, preview privado e checklist de qualidade. Publicação só após autorização necessária.
5. **AutoCRM** — leads, contatos, histórico, etapas do funil, consentimento, propostas e contratos.
6. **AutoDomains** — domínio do cliente; instruções DNS por padrão e integração com token de DNS autorizado como opção. Registrar e titularidade permanecem com o cliente.
7. **AutoEmail** — integração com provedores de e-mail. Criar caixas/usuários apenas quando domínio, plano, licença e autorização estiverem confirmados; caso contrário gerar checklist assistido.
8. **AutoBilling** — cobranças, lembretes, confirmação por webhook autenticado, conciliação e renovação. Executa independentemente de `/auto`.
9. **AutoSupport** — tickets, manutenção, monitoramento e escalonamento; limitado ao escopo do contrato.
10. **AutoSupervisor** — políticas, orçamento, quotas, retries, auditoria e encaminhamento de aprovações.

## 4. Fluxos

### Aquisição comercial (somente com Auto Mode ligado)

1. Coletar empresas de fontes públicas permitidas e guardar URL/fonte, data e justificativa da oportunidade.
2. Avaliar presença digital e classificar: sem site, site quebrado/desatualizado ou oportunidade não qualificada.
3. Deduplicar empresa, domínio e contato; respeitar lista de bloqueio e opt-out.
4. Criar rascunho de abordagem individualizada. Aplicar limites diários e por canal.
5. Enviar apenas por canal permitido e conforme as regras aplicáveis. Não fazer disparos em massa nem contornar limites de plataforma.
6. Registrar respostas e mover o lead no CRM. Negociação automatizada fica limitada a preços, escopo e condições previamente definidos.
7. Solicitar aprovação antes de aceitar exceções, assinar/assumir compromissos, conceder descontos fora da política ou iniciar gasto.
8. Após aceite e cadastro completo, criar projeto do cliente e checklist de domínio/e-mail/entrega.

### Entrega de site e domínio

1. Gerar site em ambiente isolado e validar build, links, acessibilidade básica, responsividade e segurança.
2. Entregar preview privado para revisão.
3. Após aceite e autorização de publicação, provisionar hospedagem dentro do orçamento permitido.
4. Se o cliente controla o domínio, fornecer registros A/CNAME/TXT/MX e instruções; se ele autorizar integração DNS, usar token limitado à zona e às operações necessárias.
5. Verificar propagação e TLS; nunca transferir titularidade do domínio para o NexCode.
6. Provisionar e-mail automaticamente somente com provedor compatível, domínio verificado e licença autorizada. Caso contrário, orientar o cliente ou encaminhar tarefa manual.

### Cobrança recorrente (sempre ativa para contratos válidos)

1. Scheduler persistente verifica contratos ativos e vencimentos.
2. Três dias antes do vencimento, cria uma cobrança idempotente e envia pelo canal que o cliente autorizou.
3. Confirmar pagamento somente por webhook/consulta autenticada do provedor; mensagem ou comprovante enviado pelo cliente não altera sozinho o estado financeiro.
4. Após confirmação, registrar transação e avançar o próximo vencimento conforme o contrato.
5. Em falha, retry com backoff, sem criar cobrança duplicada; após limite, abrir pendência para o proprietário.
6. `/auto off` não desativa esse serviço. Suspensão de cobrança requer comando administrativo específico e registro de auditoria.

## 5. Modelo de dados mínimo

- `automation_control`: mode, enabled, paused, kill_switch, changed_by, changed_at.
- `automation_limits`: daily_lead_limit, daily_message_limit, spend_limit, allowed_channels, allowed_regions, working_hours.
- `leads`: id, company_name, website, source_url, source_checked_at, opportunity_reason, status, dedupe_key.
- `contacts`: lead_id, name, email/phone, source, channel_permission, consent_at, opt_out_at.
- `outreach_events`: contact_id, channel, content_hash, sent_at, provider_id, delivery_status, reply_status.
- `clients`: legal/display name, contact details, consent, contract_id, status.
- `contracts`: scope, price, currency, billing_period, start/end, renewal policy, accepted_at, status.
- `invoices/payments`: contract_id, provider_reference, amount, due_at, status, paid_at, idempotency_key.
- `domains`: client_id, registrar, zone_provider, ownership_verified, dns_access_mode, credential_reference.
- `email_provisioning`: client_id, provider, domain_verified, license_confirmed, status, manual_steps.
- `approval_requests`: action, risk, summary, amount, expires_at, status, decided_by, decided_at.
- `jobs/job_runs`: durable schedule, status, attempts, next_attempt_at, lease, heartbeat, last_error.
- `audit_events`: actor, action, target, timestamp, decision, correlation_id.

Dados pessoais devem ser minimizados, protegidos e retidos apenas pelo tempo necessário. Segredos ficam em armazenamento cifrado/vault, nunca em Git, logs ou mensagens.

## 6. Requisitos de execução 24/7

- Banco persistente para estado, CRM, contratos, cobranças e auditoria.
- Fila durável e scheduler persistente; jobs sobrevivem a reinícios e usam leases/heartbeats.
- Workers separados para prospecção, comunicação, entrega e billing.
- Idempotência em envio, criação de cobrança, pagamento e renovação.
- Retry com backoff, dead-letter queue, limites de concorrência e timeout.
- Webhooks autenticados, validação de assinatura e proteção contra replay.
- Métricas, logs estruturados, health checks, alertas e relatórios.
- Segredos fora do repositório; permissões mínimas por integração.
- Kill switch acessível pelo WhatsApp e painel.
- Serviço de billing isolado do estado do Auto Mode.

## 7. Política de aprovações

A configuração escolhida é `sensitive`.

**Pode executar sem aprovação individual**, dentro de limites predefinidos: pesquisar fontes públicas permitidas, classificar leads, deduplicar, preparar rascunhos, gerar previews privados, atualizar CRM, responder dúvidas padronizadas e executar manutenção incluída em contrato.

**Exige aprovação explícita:** pagamentos e compras; contratar ou renovar domínio, hospedagem, licenças ou e-mail; publicar site quando isso criar custo ou compromisso; aceitar contrato ou alterar preço/escopo; conceder desconto fora da política; acessar ou alterar DNS com credencial delegada; enviar comunicação fora dos canais/limites consentidos; apagar dados ou executar ação irreversível.

Aprovação deve ser vinculada a uma ação específica, com resumo, valor, destinatário e prazo. Uma aprovação nunca autoriza ações futuras diferentes.

## 8. Segurança, privacidade e conformidade

- Prospecção não pode virar spam: usar contatos empresariais publicados para essa finalidade, identificação clara, relevância, limites e opt-out imediato.
- Respeitar regras de WhatsApp/Meta, e-mail, LGPD e legislação aplicável. Para operação comercial escalada, preferir API oficial do WhatsApp Business em vez de depender exclusivamente de automação não oficial.
- Não inferir consentimento de marketing a partir de um número público; registrar base legal, origem e oposição.
- Não usar scraping que viole termos, autenticação, paywalls ou controles de acesso.
- Não armazenar senhas de registrador ou de e-mail. Usar OAuth/tokens de escopo mínimo e revogáveis.
- O agente não pode inventar pagamento recebido, contrato aceito ou consentimento.
- Limites de orçamento e volume são obrigatórios; se não estiverem configurados, o Auto Mode não inicia envios nem gastos.

## 9. Plano de implementação incremental

### Fase 0 — fundação operacional
- Escolher e integrar banco persistente e fila/scheduler.
- Criar migrations para controle, jobs, auditoria e aprovações.
- Implementar worker lifecycle, retries, idempotência e health checks.
- Adicionar configuração e segredos fora do Git.

### Fase 1 — comandos e controle
- Implementar `/auto status|on|off|pause|resume|stop|report` no gateway WhatsApp e painel.
- Estado persistente, validação de pré-requisitos, kill switch e trilha de auditoria.
- Garantir que modo normal não inicia prospecção.

### Fase 2 — billing independente
- Consolidar contratos/clientes e scheduler independente do Auto Mode.
- Implementar lembrete D-3, cobrança idempotente, webhook verificado, conciliação e renovação.
- Testes de reinício, atraso, duplicidade, falha do provedor e `/auto off`.

### Fase 3 — CRM e prospecção segura
- Fontes públicas permitidas, origem dos dados, deduplicação, scoring, opt-out e limites.
- Primeiro apenas gerar listas e rascunhos; envio automatizado fica atrás de limites e validação de canal.

### Fase 4 — entrega web, domínio e e-mail
- Preview isolado, testes automatizados, publicação aprovada.
- DNS por instrução ao cliente como padrão; integração delegada opcional.
- Adaptadores de e-mail com verificação de domínio/licença e fallback manual.

### Fase 5 — negociação e suporte
- Pipeline de propostas e contratos com limites claros.
- Atendimento dentro do escopo contratado, tickets e relatórios.
- Aprovação obrigatória para exceções financeiras/contratuais.

## 10. Critérios de aceite essenciais

- Desligar `/auto` impede novos leads e contatos, mas não interrompe jobs de billing de contratos ativos.
- Reiniciar o servidor não perde agenda, fila, estado, aprovações ou histórico.
- Uma mesma execução não envia a mesma mensagem nem cria a mesma cobrança duas vezes.
- Opt-out bloqueia novos contatos comerciais naquele canal.
- Nenhuma compra, contratação, compromisso contratual ou ação irreversível ocorre sem aprovação específica.
- O cliente permanece titular do domínio e pode revogar acesso DNS.
- Falha de provisionamento de e-mail resulta em fluxo assistido, nunca em falsa confirmação.
- Sem limites e configuração mínima, `/auto on` é recusado com instruções do que falta.

## 11. Estado atual do repositório

O monorepo já contém um pacote de workflows e um serviço experimental de automações, mas o serviço atual mantém workflows em memória e não fornece, por si só, scheduler/fila duráveis nem execução comercial contínua. A implementação deste plano deve integrar-se ao runtime existente sem presumir que o catálogo de integrações equivale a conectores funcionais. O gateway WhatsApp documenta cadastro e cobrança, mas esses fluxos precisam ser verificados e cobertos por testes antes de serem tratados como produção.

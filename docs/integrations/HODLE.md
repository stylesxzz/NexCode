# Hodle — integração de cobrança e reconciliação

A Hodle é o provedor prioritário de pagamentos do NexCode. O Asaas não é usado por padrão; permanece apenas como adaptador alternativo explícito.

## Configuração pelo painel

Abra **Integrações → Hodle** e configure:

- Ambiente sandbox ou produção.
- API key.
- Ativo, rede e endereço da carteira de destino.
- Titular, país e motivo da declaração de carteira externa.
- Confirmação de KYC aprovado.
- Confirmação de que a Hodle habilitou Pix de terceiros na conta.
- Segredos de webhook por evento.

**Não marque KYC ou Pix de terceiros como habilitados sem confirmação real da Hodle.** A documentação informa que o Pix de um depósito normalmente só pode ser pago pelo CPF/CNPJ titular da conta; pagamentos de clientes exigem a liberação de operações de terceiros. A conta também precisa estar aprovada no KYC.

## API usada

- Criar depósito: `POST /api/deposit/asset`.
- Consultar depósito: `GET /api/deposit/asset/{externalId}`.
- Produção: `https://api.hodle.com.br`.
- Sandbox: `https://sandbox-api.hodle.com.br`.
- Autenticação: `Authorization: Bearer <API_KEY>`.
- `value` é inteiro em centavos de BRL.
- O NexCode usa um `externalId` determinístico por fatura para aproveitar a idempotência da Hodle em novas tentativas.

O primeiro depósito para uma carteira externa ainda não declarada pode exigir `walletDeclaration` (titular, país e motivo). O sistema não armazena PIN de carteira nem chave privada.

## Webhooks

Cadastre um webhook por evento no painel Hodle, apontando para:

```text
https://SEU-DOMINIO/webhooks/hodle
```

Eventos usados:

- `DEPOSIT_ASSET_SUCCESS`
- `DEPOSIT_ASSET_FAILED`
- `DEPOSIT_ASSET_REFUNDED`
- `DEPOSIT_ON_HOLD`

Cada webhook tem seu próprio segredo. Salve o segredo no campo do evento correspondente no painel NexCode. O NexCode verifica `X-Hodle-Signature` como HMAC-SHA256 de `<timestamp>.<rawBody>`, compara em tempo constante e rejeita timestamps fora da janela de cinco minutos. O evento de teste `WEBHOOK_TEST` recebe apenas confirmação HTTP e nunca altera uma fatura.

Os eventos reais são colocados em uma fila durável e reconciliados em segundo plano. O NexCode consulta a API Hodle antes de marcar uma fatura como paga; `DEPOSIT_PIX_CONFIRMED` sozinho não marca pagamento como concluído, pois a entrega do ativo ainda pode estar pendente. O evento é deduplicado por `data.eventId`.

## Primeiro contato comercial com aprovação

Leads descobertos começam com permissão `unknown` e não podem ser contatados. O proprietário deve registrar `consented` ou `documented_legitimate_interest` e uma evidência verificável, revisar o canal, assunto e mensagem e solicitar aprovação. Somente depois de aprovar a solicitação o job pode enviar um único primeiro contato por SMTP/Resend ou WhatsApp pessoal pela bridge local. O envio é deduplicado por lead, canal e hash do conteúdo. Follow-ups automáticos, negociação e fechamento continuam fora do escopo desta etapa. O botão **Bloquear contato** no painel aplica opt-out global ao lead. `SAIR` no WhatsApp bloqueia apenas o canal WhatsApp e preserva o consentimento de e-mail separado. A aprovação de um primeiro contato comercial só pode ser feita no painel, após revisar o destinatário e o texto completos; o comando `/approve` no WhatsApp não aprova esse tipo de envio.

## Cobranças recorrentes

A criação de fatura exige contrato aceito, cliente ativo e consentimento explícito para pelo menos um canal de cobrança. O worker de cobrança não depende de `/auto on`: desligar a prospecção não interrompe contratos ativos.

Para cobrança automática via Auto Mode, são necessários:
1. API key Hodle válida.
2. KYC aprovado.
3. Pix de terceiros habilitado pela Hodle.
4. Canal de notificação configurado (Resend ou WhatsApp Cloud nesta etapa).
5. Consentimento do cliente para o canal selecionado.

O gateway pessoal Baileys tem um scheduler legado separado para os clientes cadastrados no módulo WhatsApp. A integração de notificações do CRM Auto Mode com esse gateway ainda é uma etapa posterior.

## Segurança e operação

- Não envie API keys ou segredos de webhook por WhatsApp.
- Use HTTPS no domínio público.
- Configure os webhooks no painel Hodle e teste primeiro no sandbox.
- Não marque pagamentos manualmente como concluídos sem reconciliação.
- Revise faturas em estado `on_hold`, falha ou reembolso antes de emitir nova cobrança.
- Não compartilhe `~/.nexcode/config.json` nem `~/.nexcode/secrets.key`.

Referências oficiais:
- [Deposit Asset](https://docs.hodle.com.br/docs/deposit-asset)
- [Webhooks](https://docs.hodle.com.br/docs/webhooks)
- [FAQ — sandbox e liquidação](https://hodle.com.br/faq)

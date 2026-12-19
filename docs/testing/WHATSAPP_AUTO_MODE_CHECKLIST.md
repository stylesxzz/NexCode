# Checklist de validação — WhatsApp Edition e Auto Mode

Esta lista é para a primeira execução em um computador ou celular servidor. Nenhuma transação real foi executada pelo desenvolvimento desta branch.

## 1. Instalação e pareamento

- [ ] Usar Node.js 26.4 ou superior.
- [ ] Executar `pnpm install --frozen-lockfile` na raiz.
- [ ] Executar `npm install --prefix apps/whatsapp`.
- [ ] Iniciar com `pnpm start:whatsapp`.
- [ ] Abrir `http://127.0.0.1:4173` no próprio host.
- [ ] Escanear o QR Code pelo WhatsApp do proprietário.
- [ ] Confirmar que o painel reconhece o número correto.
- [ ] Criar a senha privada do painel após o pareamento.
- [ ] Sair e entrar novamente com a senha; confirmar que o token interno não aparece no armazenamento do navegador.

## 2. Segurança e domínio

- [ ] Confirmar que `~/.nexcode` tem permissões restritas.
- [ ] Confirmar que `config.json` e `secrets.key` existem e têm permissões 0600.
- [ ] Fazer backup seguro dos dois arquivos juntos.
- [ ] Configurar o domínio HTTPS na tela Integrações.
- [ ] Criar os registros DNS no provedor do domínio ou usar túnel/proxy.
- [ ] Configurar TLS e encaminhamento para a porta NexCode.
- [ ] Reiniciar o processo e validar o acesso remoto.
- [ ] Confirmar que a bridge de notificações está em loopback e não acessível pelo domínio.

## 3. Hodle — sandbox primeiro

- [ ] Configurar a API key sandbox, ativo, rede e carteira de destino.
- [ ] Declarar a carteira externa, se a Hodle solicitar.
- [ ] Confirmar KYC aprovado diretamente com a Hodle antes de marcar o campo no painel.
- [ ] Confirmar Pix de terceiros habilitado diretamente com a Hodle antes de marcar o campo.
- [ ] Cadastrar webhook HTTPS por evento, com segredo diferente para cada evento.
- [ ] Validar o evento `WEBHOOK_TEST` e confirmar que ele não altera faturas.
- [ ] Criar um depósito de teste e conferir o QR/Pix copia e cola.
- [ ] Confirmar que o NexCode só marca a fatura paga após consultar o depósito e encontrar status final `COMPLETED`.
- [ ] Simular evento repetido e confirmar deduplicação por `eventId`.

## 4. Canais de cobrança

- [ ] Configurar SMTP no painel e enviar um e-mail de teste pelo fluxo de cobrança.
- [ ] Parear o WhatsApp pessoal e enviar uma cobrança de teste para um número controlado pelo proprietário.
- [ ] Confirmar que a mensagem contém valor, vencimento, QR/Pix copia e cola e link seguro.
- [ ] Criar um cliente de teste com consentimento explícito e canal WhatsApp.
- [ ] Criar outro cliente de teste com consentimento explícito e canal e-mail.
- [ ] Enviar `SAIR` do número de teste WhatsApp e confirmar que apenas o canal WhatsApp foi removido.
- [ ] Confirmar que o consentimento de e-mail permanece independente.
- [ ] Testar falha temporária de canal e confirmar que o job pode tentar novamente sem duplicar mensagens.

## 5. Separação entre prospecção e cobrança

- [ ] Deixar `/auto off` e confirmar que não há novas prospecções.
- [ ] Manter um contrato ativo com vencimento de teste e confirmar que o lembrete de cobrança continua agendado.
- [ ] Ligar `/auto on` e confirmar que a descoberta de leads funciona apenas com Google Places configurado.
- [ ] Confirmar que leads descobertos começam com permissão desconhecida e não recebem mensagens.
- [ ] Registrar evidência de permissão em um lead de teste e solicitar aprovação do primeiro contato.
- [ ] Confirmar que nenhuma mensagem sai antes da aprovação e que a fila mostra destinatário, canal, assunto e texto completos.
- [ ] Confirmar que `/approve` no WhatsApp não aprova primeiro contato comercial; a revisão deve ocorrer no painel.
- [ ] Responder `SAIR` pelo WhatsApp e confirmar opt-out tanto em lead quanto em cliente.
- [ ] Confirmar que o botão Bloquear contato impede novos envios para um lead.
- [ ] Confirmar que ações sensíveis permanecem na fila de aprovações.

## Critério para produção

Não habilite cobrança real até que pareamento, backup de chave, HTTPS, KYC, Pix de terceiros, webhook, reconciliação, SMTP/Baileys e opt-out tenham sido validados no sandbox. A liberação de Pix de terceiros depende da Hodle; o código não consegue habilitá-la por conta própria.

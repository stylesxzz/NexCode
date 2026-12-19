# Segurança do NexCode

## Autenticação do painel

- O primeiro acesso é feito no computador/host local.
- O gateway WhatsApp deve ser pareado por QR Code.
- O número conectado deve corresponder ao telefone do proprietário configurado.
- Só depois da validação do WhatsApp o proprietário cria a senha privada do painel (mínimo de 12 caracteres).
- A senha é armazenada como hash scrypt; o navegador usa cookie de sessão HttpOnly com expiração.
- O token interno usado pelo gateway Baileys não é armazenado no navegador.
- O painel e suas APIs administrativas exigem sessão autenticada. O endpoint de webhook Hodle é público, mas só processa eventos com assinatura válida.

## Segredos em repouso

As credenciais de provedores, tokens OAuth/MCP, API keys, senhas SMTP e segredos de webhook são criptografados com AES-256-GCM antes de gravar `~/.nexcode/config.json`.

A chave de criptografia fica em `~/.nexcode/secrets.key`. O diretório é limitado a permissões do proprietário (0700); a chave e os arquivos de configuração usam permissões restritas (0600).

**Backup obrigatório:** preserve `config.json` e `secrets.key` juntos em um local seguro. Se a chave for perdida, os segredos criptografados não poderão ser recuperados. Não envie nenhum dos dois ao GitHub, não os inclua em imagens ou logs e não os compartilhe com clientes.

## Domínio público

O domínio não é criado nem publicado automaticamente pelo NexCode. O proprietário deve:
1. Manter a titularidade do domínio.
2. Criar os registros DNS no provedor escolhido ou delegar acesso mínimo e revogável.
3. Configurar proxy reverso/túnel HTTPS (por exemplo, Caddy, Nginx ou Cloudflare Tunnel).
4. Encaminhar apenas para a porta local do NexCode.
5. Habilitar confiança em cabeçalhos de proxy somente quando o proxy confiável os sobrescrever.

Não exponha o servidor diretamente na internet nem use HTTP sem TLS para acesso público.

## Limites atuais

- O agente executa ferramentas com os privilégios do usuário do processo; isso não é um sandbox.
- O painel genérico de APIs registra credenciais e metadados. Uma credencial só executa operações quando existe adaptador específico.
- Contatos comerciais automáticos ainda não estão habilitados. A prospecção pode descobrir leads, mas não deve contatá-los automaticamente.
- O Auto Mode mantém contratos e fila de cobrança independentes do interruptor de prospecção, mas canais de notificação e aprovação do provedor continuam obrigatórios.
- O WhatsApp Baileys é uma biblioteca comunitária não oficial e pode quebrar com mudanças do WhatsApp.

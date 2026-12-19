# Domínios e DNS — política de propriedade do cliente

O domínio pertence ao cliente. O NexCode não deve registrar, transferir ou assumir a titularidade do domínio do cliente.

## Fluxo manual recomendado

1. O cliente mantém o domínio no registrador de sua preferência.
2. O NexCode entrega o hostname de destino e as instruções DNS do provedor de hospedagem escolhido.
3. O cliente cria ou aprova os registros A/AAAA/CNAME no próprio painel DNS.
4. O serviço de hospedagem/proxy termina TLS e encaminha ao serviço NexCode correto.
5. O NexCode valida o hostname e HTTPS antes de usar o domínio em links públicos.

O endereço IP, hostname de túnel e destino CNAME dependem do host/proxy realmente contratado. O NexCode não deve inventar valores DNS; eles precisam vir do provedor em uso.

## Acesso delegado

Se o cliente quiser automação, use uma integração com escopo mínimo:
- Preferir token de API limitado à zona/domínio do cliente.
- Permitir somente edição dos registros DNS necessários.
- Não solicitar acesso ao registrador nem permissão de transferência de domínio.
- Guardar o token criptografado no cofre local do NexCode.
- Registrar quem autorizou, quais registros foram alterados e quando.
- Revogar a delegação ao fim do contrato.

A integração automática de DNS (por exemplo, Cloudflare) ainda não está implementada nesta etapa. O cadastro de um token na tela genérica de serviços não executa mudanças DNS.

## Domínio público do painel NexCode

Para publicar o próprio painel:
- Defina o hostname HTTPS no assistente/configurações do painel.
- Configure DNS no provedor do proprietário.
- Configure Caddy, Nginx ou Cloudflare Tunnel para encaminhar para a porta local do NexCode.
- Reinicie o processo depois de alterar o endereço de bind.
- Habilite confiança em cabeçalhos de proxy apenas quando o proxy confiável sobrescrever os cabeçalhos.

Não exponha a porta do agente diretamente à internet. Consulte [Segurança](../security/SECURITY.md).

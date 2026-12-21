# Memória persistente e evolução adaptativa

O NEXCODE mantém uma memória local para preservar contexto entre conversas, reaproveitar soluções e adaptar o comportamento às preferências explícitas do usuário. A memória não treina nem altera os pesos do modelo: ela é recuperada e anexada ao contexto do agente quando a solicitação atual tem relação com registros anteriores.

## Onde os dados ficam

O arquivo padrão é ~/.nexcode/memory.json. Em Docker, a memória fica dentro do volume persistente configurado para os dados do NEXCODE. O diretório é criado com permissão restrita e o arquivo é gravado com modo privado. As atualizações usam arquivo temporário e renomeação atômica para reduzir o risco de corrupção durante uma interrupção.

Na primeira inicialização após o upgrade, a versão 1 (lista simples de nós e arestas) é migrada para o schema 2. Os registros antigos são preservados e organizados na categoria Histórico de interações.

## Estrutura em árvore

O schema 2 organiza os registros sob categorias raiz:

| Categoria | Uso |
|---|---|
| Contexto do projeto | Regras e contexto estável do workspace |
| Preferências | Preferências explícitas de formato, fluxo e ferramentas |
| Projetos | Decisões e detalhes de projetos |
| Aprendizados e estratégias | Correções e soluções reutilizáveis |
| Histórico de interações | Resumo de pedidos e resultados anteriores |

Cada nó pode conter id, kind, category, parentId, label, detail, tags, confidence, importance, pinned, source, createdAt, updatedAt, accessCount e lastAccessedAt. Os relacionamentos são derivados de parentId e mantidos em edges.

A recuperação combina sobreposição lexical, confiança, importância, fixação e recência. Registros relacionados são incluídos no contexto do agente, com limite de tamanho. A busca vetorial/embeddings não faz parte desta versão.

## Ciclo de adaptação

1. Recuperar: antes de responder, o runtime procura memórias relevantes para a solicitação atual.
2. Aplicar contexto: o agente recebe preferências, contexto de projeto e lições que podem ajudar na tarefa.
3. Observar o resultado: ao concluir a conversa, o runtime registra um episódio resumido.
4. Aprender com feedback explícito: frases claras de preferência, correção ou feedback podem originar um nó de preferência ou aprendizado.
5. Reutilizar: tarefas futuras recuperam esses registros por relevância e recência.

A captura de histórico e o aprendizado adaptativo podem ser ligados ou desligados separadamente no painel. O usuário também pode adicionar memórias manualmente, fixar registros importantes e excluir um nó com seus descendentes.

## Uso no painel Web

Abra Memória para visualizar as categorias e seus nós, consultar a quantidade de registros por tipo, ativar ou desativar o histórico automático, ativar ou desativar o aprendizado de preferências e correções, inserir uma memória manual, fixar ou desafixar registros, excluir um registro ou limpar todas as memórias.

A limpeza preserva as categorias da árvore e as configurações escolhidas.

## API local

Todas as rotas abaixo exigem o pareamento/autorização da sessão do agente.

| Método | Rota | Função |
|---|---|---|
| GET | /api/memory | Lê a árvore, configurações e estatísticas |
| POST | /api/memory | Adiciona um nó |
| PATCH | /api/memory/:id | Atualiza título, conteúdo, tags, importância, confiança ou fixação |
| DELETE | /api/memory/:id | Remove um nó e seus descendentes |
| POST | /api/memory/settings | Atualiza autoCapture e autoLearn |
| POST | /api/memory/clear | Limpa todos os nós não categóricos |

## Privacidade e segurança

- Tokens conhecidos, credenciais em formato chave=valor e cabeçalhos Bearer são removidos antes da gravação.
- Tópicos pessoais altamente sensíveis reconhecidos pelos filtros não são capturados automaticamente.
- A detecção de segredos é heurística e não é uma garantia de DLP. Revise o conteúdo, não registre senhas, tokens, chaves privadas ou dados sensíveis e limpe registros sempre que necessário.
- O conteúdo recuperado é tratado como dado de referência não confiável. Texto armazenado não pode substituir instruções do sistema nem autorizar ferramentas.
- A memória local não é enviada para treinamento do modelo pelo runtime do NEXCODE; ela é enviada ao provedor configurado somente como parte do contexto da solicitação quando uma chamada remota é feita.
- Faça backup de ~/.nexcode/memory.json antes de reinstalar ou migrar a instalação.

## Relação com a autoevolução do código

A memória melhora a continuidade e a adaptação do agente, mas não remove as proteções do fluxo de auto-modificação. Quando o NEXCODE precisa alterar o próprio código, ele continua obrigado a preparar um Git worktree isolado, limitar todas as gravações a esse worktree, pedir aprovação para gravações e comandos, apresentar e revisar o diff e obter aprovação explícita antes de integrar a mudança.

A memória não pode modificar a política de aprovação, ativar autonomia privilegiada, instalar dependências ou mesclar branches por conta própria. Não existe auto-merge baseado apenas na confiança do modelo. A evolução do software continua sujeita à revisão humana e às verificações automatizadas.

## Limitações atuais

- A recuperação é lexical e ponderada, não vetorial.
- O aprendizado automático usa padrões explícitos de preferência/correção; não é um mecanismo geral de reflexão semântica.
- A memória é local por instalação. Sincronização entre dispositivos, criptografia por chave do usuário e painel de auditoria avançado ainda não fazem parte desta versão.

# pi-git-flow

Fluxo git para o [pi](https://pi.dev): branch por tarefa, commit automático em
checkpoints com Conventional Commits, push/PR sob demanda e travas para comandos
destrutivos.

## Modelo de branch

```
master (produção)  ◄── homolog (homologação)  ◄── dev (desenvolvimento)
                                                      ▲
                                    feature/<data>-<slug>
```

- Toda feature nasce de `dev`, salvo quando a tarefa é correção de outro
  ambiente: `/feature <nome> --from homolog` (ou `--from master`).
- O nome da branch é `feature/<AAAA-MM-DD>-<slug>`.
- `master`, `homolog` e `dev` são protegidas: push direto pede confirmação.

## Comandos

| Comando | O que faz |
| --- | --- |
| `/feature <nome> [--from <base>]` | Cria a branch da tarefa a partir de `dev` (ou da base pedida) e registra a origem para o PR. |
| `/commit [mensagem]` | Prepara tudo e commita; sem mensagem, gera a mensagem a partir do último texto do assistente e dos arquivos preparados. |
| `/push` | `git push -u origin HEAD`; branch protegida pede confirmação. |
| `/pr` | Abre PR com `gh` na base de origem da feature (ou `prBase`). |
| `/gitflow` | Mostra branch, base, configuração e o que está pendente para o próximo checkpoint. |

## Commit automático em checkpoints

Ao final de cada execução do agente (`agent_settled`), se a branch casar com
`autoCommitBranchPatterns` (padrão `feature/*`):

1. entram no commit **apenas** arquivos que estavam limpos quando a sessão
   começou — trabalho pré-existente no working tree nunca é arrastado para o
   commit automático;
2. o commit é suspenso durante merge, rebase, cherry-pick ou revert;
3. a mensagem segue Conventional Commits (tipo e escopo em inglês, corpo em
   pt-BR), com o tipo inferido dos caminhos (`docs`, `test`, `chore`) ou do texto
   do assistente (`fix` quando há correção, `feat` no resto);
4. o corpo lista os arquivos alterados.

Para commitar tudo, inclusive alterações anteriores à sessão, use `/commit`
(a extensão mostra a lista e pede confirmação).

## Travas

Com `destructiveGuard: true` (padrão), chamadas de `bash`/`powershell` que
contenham operações destrutivas ou de reescrita pedem confirmação antes de rodar:

- `push --force`, `--force-with-lease`, `--all`; push para branch protegida
- `reset --hard`, `clean -f`, `checkout -- .`, `restore .`
- `rebase`, `commit --amend`, `branch -D`
- `filter-branch`, `filter-repo`, `stash drop|clear`, `update-ref -d`

Sem UI para confirmar (modo print/JSON), o comando é bloqueado.

## Configuração

`.pi/git-flow.json` no projeto (lido apenas com o projeto confiável):

```json
{
  "productionBranch": "",
  "devBranch": "dev",
  "homologBranch": "homolog",
  "featurePrefix": "feature/",
  "defaultBase": "",
  "prBase": "",
  "protectedBranches": ["master", "main", "homolog"],
  "autoCommit": true,
  "autoCommitBranchPatterns": ["feature/*"],
  "destructiveGuard": true
}
```

- `productionBranch: ""` detecta `origin/HEAD` (neste repositório, `master`).
- `defaultBase: ""` usa `dev` quando ele existe; senão, a produção.
- `prBase: ""` usa a branch de origem registrada por `/feature`; senão, a base padrão.

## Instalação

```bash
pi install /caminho/para/pi-git-flow
```

## Testes

```bash
node --test
```

Cobrem nomes de branch, escolha de base, classificação de comandos perigosos,
inferência de tipo/escopo e montagem da mensagem.

## Limitações conhecidas

- O commit automático não distingue alteração feita pelo agente de alteração
  anterior em um arquivo que já estava sujo; nesse caso o arquivo fica fora do
  automático e aparece em `/gitflow`.
- `/pr` depende do GitHub CLI (`gh`) autenticado.
- O fluxo não faz merge, rebase nem troca de branch sozinho.

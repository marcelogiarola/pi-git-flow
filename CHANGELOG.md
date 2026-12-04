# Changelog

## [0.2.1] - 2026-12-04

- Corrige `/merge`: `gh pr view` não aceita `--head`, então um PR aberto era
  tratado como inexistente. A busca passou a usar `gh pr list --head`.
- `/pr` usa o assunto do primeiro commit como título e lista os commits no corpo,
  em vez de herdar o nome da branch no título.

## [0.2.0] - 2026-12-04

- Novo `/merge`: mergeia o PR da branch atual (squash por padrão), confirma antes,
  volta para a base, sincroniza e apaga a branch local.

## [0.1.0] - 2026-12-04

- Primeira versão: `/feature`, `/commit`, `/push`, `/pr` e `/gitflow`.
- Commit automático em checkpoints (`agent_settled`) restrito a padrões de branch,
  com baseline de arquivos sujos por sessão e suspensão durante merge/rebase.
- Mensagens em Conventional Commits (tipo/escopo em inglês, corpo em pt-BR).
- Travas para comandos destrutivos em `bash`/`powershell`.
- Configuração por `.pi/git-flow.json`, com detecção do default do remote.

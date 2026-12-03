# HOSPEDA — Roteiro

## Passo 1 — Acertos da Fundação (concluído)
- [x] Editar dados do estabelecimento (nome, telefone, cidade, endereço) — só Proprietário/Administrador
- [x] Fuso horário + início do dia operacional (Africa/Luanda, 00:00)
- [x] Utilizador sem estabelecimento vai para /onboarding
- [x] Tipos Supabase e server functions atualizados
- [x] Auditoria automática nas alterações do estabelecimento
- [x] Teste de fluxo + typecheck

## Passo 0 — Verificar base (concluído)
- [x] Migrações versionadas = estado real da base

## Passo 2 — Equipa (concluído, a validar pelo cliente)
- [x] Ecrã Equipa nas Configurações + proteção do Proprietário na base
- [x] Validar fluxo, recepcionista e isolamento

## Passos 3+ — Operação real
- [x] Base de dados: tipos de quarto, quartos, hóspedes, estadias, pagamentos
- [ ] Quartos, Entrada, Pagamentos, Saída/Limpeza, Dashboard vivo, ensaio completo

## Controlo Operacional Remoto (concluído e validado)
- [x] Cronómetro persistido, extensão, expiração, saída por horas liberta o quarto, auditoria, tempo real
- [ ] Dashboard vivo, ensaio completo
- [x] Dashboard com dados reais da Hospedagem (correção mínima)

## Open — 2026-12-03
- [x] Invitation flaw follow-up reported. No further production database changes made.
- [ ] Final profile protection ("0010") and real-database tests of accept invite / create establishment / remove member — wait for authorisation to change or write to the production database.
- [x] Risk summary on each pending invitation in Equipa, written with AI Gateway, visible to Proprietário/Administrador (AI call checked with made-up invitations; not seen on screen — no pending invitations exist).
- [x] Owner/administrator must confirm the AI risk summary before an invitation is created (no database change; checked in the app up to the confirm button, without sending).

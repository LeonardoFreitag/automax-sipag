# AutoMax Sipag POS — instruções para agentes

- App RN 0.73.11 (TypeScript) que roda na maquineta Sipag e consome a fila `/sipagPayment` da automax-api. Leia `README.md` e `openspec/config.yaml` antes de mudar comportamento.
- **Spec-driven com OpenSpec**: mudança de comportamento começa por uma proposta (`/openspec-propose`), não por código. Specs vigentes em `openspec/specs/` (após archive) e mudanças em `openspec/changes/`. Rode `npx openspec validate --strict` antes de concluir.
- Contrato da API: não inventar campos; usar os nomes do contrato `sipagPayment`.
- Regra de ouro: o desfecho de uma cobrança nunca pode se perder (pedido ativo persistido antes da lib, apagado só após `/result` aceito).
- Regra de negócio fica em TS testável (`src/providers/*` puros, `src/state/paymentEngine.ts` com deps injetáveis). Kotlin (`android/.../bridge/`) só converte e repassa.
- Antes de concluir: `npm run typecheck && npm test && npx eslint src App.tsx __tests__ --ext .ts,.tsx`.
- Não versionar `.aar` da Sipag nem keystores.

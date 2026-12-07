# Bibliotecas da Sipag (não versionadas)

Copie para esta pasta, do pacote de integração v.9
(`C:\Projetos\pacoteIntegracao-SIPAG---SICOOB\pacote_integracao_sipag_v.9.zip`):

| Arquivo | Terminais |
|---|---|
| `api-sipag-release_0.0.11.aar` | Gertec X990 Plus/Pro, Ingenico DX8000, PAX A960 |
| `pos7api-release-v1090005.aar` | Sunmi P2 |

Onde ficam no pacote v.9:

- `integrações(X990(Plus e Pro), DX8000, A960)/BIBLIOTECA_DE_INTEGRACAO/api-sipag-release_0.0.11.aar`
- `pacote_integracao_P2/BIBLIOTECA DE INTEGRACAO.zip` → `RELEASE/pos7api-release-v1090005.aar`

Não use o `apix990-release.aar` que vem dentro do app de exemplo: é uma versão antiga.

O `build.gradle` inclui qualquer `.aar`/`.jar` desta pasta. Sem eles o app
compila e roda com o provider **Simulado**; com eles, use "Diagnóstico SDK"
na Configuração para conferir as classes encontradas.

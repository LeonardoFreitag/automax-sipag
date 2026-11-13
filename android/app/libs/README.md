# Bibliotecas da Sipag (não versionadas)

Copie para esta pasta, do pacote de integração v.9
(`C:\Projetos\pacoteIntegracao-SIPAG---SICOOB\pacote_integracao_sipag_v.9.zip`):

| Arquivo | Terminais |
|---|---|
| `api-sipag-release_0.0.11.aar` | Gertec X990 Plus/Pro, Ingenico DX8000, PAX A960 |
| `pos7api-release-v1090005.aar` | Sunmi P2 |

O `build.gradle` inclui qualquer `.aar`/`.jar` desta pasta. Sem eles o app
compila e roda com o provider **Simulado**; com eles, use "Diagnóstico SDK"
na Configuração para conferir as classes encontradas.

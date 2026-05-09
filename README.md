# bofip-mcp — Serveur MCP pour le BOFIP

Serveur MCP exposant le Bulletin Officiel des Finances Publiques à Claude.
Développé pour **ADALTA** — Perpignan.

## Outils exposés

| Outil | Description |
|-------|-------------|
| `fetch_bofip_par_url` | Lit le contenu d'une fiche BOI à partir de son URL |
| `recherche_bofip` | Recherche textuelle dans le moteur BOFIP |

## Déploiement Render

1. Pousser ce dossier sur GitHub (`bofip-mcp`)
2. Render → New Web Service → connecter le repo
   - Build : `npm install`
   - Start : `npm start`
   - Instance : Free
3. **Aucune variable d'environnement requise** (pas de clé API)
4. Connecter dans Claude.ai → Settings → Connectors :
   - Name : `BOFIP`
   - URL : `https://bofip-mcp.onrender.com/sse`

## Exemples d'utilisation dans Claude

```
Recherche dans le BOFIP : "dividendes PFU"
```
```
Fetch BOFIP : https://bofip.impots.gouv.fr/bofip/is/BOFIP/RPPM/RCM/20/10
```

/**
 * Serveur MCP – BOFIP (Bulletin Officiel des Finances Publiques)
 * ADALTA – Perpignan
 *
 * Transport : SSE (Server-Sent Events) pour Claude.ai Connectors
 * Déployé sur : Render
 *
 * Pas d'API officielle : le serveur fait du fetch sur bofip.impots.gouv.fr
 * et extrait le texte utile depuis le HTML.
 *
 * Outils exposés :
 *   1. fetch_bofip_par_url    → contenu complet d'une fiche BOFIP
 *   2. recherche_bofip        → recherche textuelle dans le moteur BOFIP
 */

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

// ─────────────────────────────────────────────
// 1. CONFIGURATION
// ─────────────────────────────────────────────

const PORT       = process.env.PORT || 3000;
const BOFIP_BASE = "https://bofip.impots.gouv.fr";

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; ADALTA-MCP/1.0)",
  "Accept":     "text/html,application/xhtml+xml",
  "Accept-Language": "fr-FR,fr;q=0.9",
};

// ─────────────────────────────────────────────
// 2. UTILITAIRES D'EXTRACTION HTML
// ─────────────────────────────────────────────

/**
 * Supprime toutes les balises HTML et normalise les espaces.
 */
function stripHtml(html) {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Extrait le contenu principal d'une page BOFIP.
 * Le contenu éditorial est dans <div id="content"> ou <div class="bofip-content">.
 * On tronque à 8 000 caractères pour rester dans les limites de contexte.
 */
function extractBofipContent(html, url) {
  // Titre de la page
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : "Sans titre";

  // Identifiant BOI (ex: BOI-IR-PAS-20-10)
  const boiMatch = url.match(/BOI-[A-Z0-9-]+/);
  const boiId = boiMatch ? boiMatch[0] : "";

  // Extraction du bloc de contenu principal
  let content = "";

  // Tentative 1 : div id="content"
  const contentMatch = html.match(/<div[^>]+id=["']content["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i);
  if (contentMatch) content = contentMatch[1];

  // Tentative 2 : div class contenant "article"
  if (!content) {
    const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    if (articleMatch) content = articleMatch[1];
  }

  // Tentative 3 : corps complet
  if (!content) {
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) content = bodyMatch[1];
  }

  const text = stripHtml(content || html);

  // Tronquer à 8 000 caractères
  const truncated = text.length > 8000
    ? text.slice(0, 8000) + "\n\n[... contenu tronqué — consultez l'URL pour la suite]"
    : text;

  return [
    `**Source BOFIP officielle**`,
    boiId ? `**Référence :** ${boiId}` : "",
    `**Titre :** ${title}`,
    `**URL :** ${url}`,
    `\n---\n`,
    truncated,
  ].filter(Boolean).join("\n");
}

/**
 * Extrait les résultats de recherche depuis la page HTML du moteur BOFIP.
 */
function extractBofipResults(html) {
  const results = [];

  // Le moteur BOFIP retourne des liens de type /bofip/is/BOFIP-xxxx.html
  const linkPattern = /<a[^>]+href=["']([^"']*BOI-[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = linkPattern.exec(html)) !== null && results.length < 10) {
    const href  = match[1].startsWith("http") ? match[1] : BOFIP_BASE + match[1];
    const label = stripHtml(match[2]).trim();

    // Filtrer les liens de navigation vides ou trop courts
    if (label.length < 10) continue;
    // Éviter les doublons
    if (results.some(r => r.url === href)) continue;

    // Extrait l'identifiant BOI depuis l'URL
    const boiMatch = href.match(/BOI-[A-Z0-9-]+/);
    results.push({
      id:    boiMatch ? boiMatch[0] : "—",
      titre: label,
      url:   href,
    });
  }

  return results;
}

// ─────────────────────────────────────────────
// 3. CRÉATION DU SERVEUR MCP
// ─────────────────────────────────────────────

function buildMcpServer() {
  const server = new McpServer({
    name:    "bofip-mcp",
    version: "1.0.0",
  });

  // ── Outil 1 : fetch_bofip_par_url ─────────────────────────────────────

  server.tool(
    "fetch_bofip_par_url",
    `Récupère et extrait le contenu officiel d'une fiche BOFIP à partir de son URL complète.
Utiliser pour lire le texte d'un BOI précis, par exemple :
- https://bofip.impots.gouv.fr/bofip/is/BOFIP/RPM/10/20/10-20231220
- https://bofip.impots.gouv.fr/bofip/is/BOFIP/IR/PAS/20/10
Retourne le texte extrait de la page officielle, avec la référence BOI et l'URL source.`,
    {
      url: z.string().url("URL BOFIP complète requise (https://bofip.impots.gouv.fr/...)"),
    },
    async ({ url }) => {
      if (!url.includes("bofip.impots.gouv.fr")) {
        return {
          content: [{ type: "text", text: "L'URL doit pointer vers bofip.impots.gouv.fr" }],
        };
      }

      const resp = await fetch(url, { headers: HEADERS });
      if (!resp.ok) {
        return {
          content: [{ type: "text", text: `Erreur HTTP ${resp.status} pour l'URL : ${url}` }],
        };
      }

      const html = await resp.text();
      const text = extractBofipContent(html, url);
      return { content: [{ type: "text", text }] };
    }
  );

  // ── Outil 2 : recherche_bofip ──────────────────────────────────────────

  server.tool(
    "recherche_bofip",
    `Recherche des fiches dans le BOFIP (Bulletin Officiel des Finances Publiques) à partir d'un terme ou d'une expression.
Retourne jusqu'à 10 résultats avec leur référence BOI, leur titre et leur URL directe.
Exemples de requêtes utiles : "PFU prélèvement forfaitaire unique", "dividendes", "IS taux réduit PME", "TVA immobilier".`,
    {
      query:  z.string().min(2, "Requête trop courte"),
      nombre: z.number().int().min(1).max(10).default(5),
    },
    async ({ query, nombre }) => {
      const searchUrl = `${BOFIP_BASE}/bofip/is/search?query=${encodeURIComponent(query)}&pageSize=${nombre}`;

      const resp = await fetch(searchUrl, { headers: HEADERS });
      if (!resp.ok) {
        return {
          content: [{
            type: "text",
            text: `Erreur HTTP ${resp.status} lors de la recherche BOFIP pour "${query}".`,
          }],
        };
      }

      const html    = await resp.text();
      const results = extractBofipResults(html);

      if (!results.length) {
        return {
          content: [{
            type: "text",
            text: `Aucun résultat BOFIP pour "${query}". Essayez des termes plus généraux.`,
          }],
        };
      }

      const lines = results.slice(0, nombre).map((r, i) =>
        `${i + 1}. **${r.id}** — ${r.titre}\n   🔗 ${r.url}`
      );

      return {
        content: [{
          type: "text",
          text: `**Résultats BOFIP pour "${query}" :**\n\n` + lines.join("\n\n"),
        }],
      };
    }
  );

  return server;
}

// ─────────────────────────────────────────────
// 4. SERVEUR EXPRESS AVEC TRANSPORT SSE
// ─────────────────────────────────────────────

const app = express();
app.use(express.json());

const transports = new Map();

app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  const sessionId = transport.sessionId;
  transports.set(sessionId, transport);
  res.on("close", () => transports.delete(sessionId));
  const mcpServer = buildMcpServer();
  await mcpServer.connect(transport);
  console.log(`Session ${sessionId} ouverte.`);
});

app.post("/messages", async (req, res) => {
  const transport = transports.get(req.query.sessionId);
  if (!transport) return res.status(404).json({ error: "Session introuvable." });
  await transport.handlePostMessage(req, res, req.body);
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "bofip-mcp", timestamp: new Date().toISOString() });
});

// ─────────────────────────────────────────────
// 5. DÉMARRAGE
// ─────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`✅ Serveur MCP BOFIP démarré sur le port ${PORT}`);
  console.log(`   SSE   → http://localhost:${PORT}/sse`);
  console.log(`   Santé → http://localhost:${PORT}/health`);
});

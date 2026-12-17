/**
 * 🍷 MA CAVE À VIN — Backend Google Apps Script
 * Même architecture que « Chats Bligny » :
 *   HTML (GitHub Pages) → fetch POST text/plain → ce script → Google Sheet + Drive + Gemini
 *
 * DÉPLOIEMENT :
 *  1. script.google.com → Nouveau projet → coller ce code (fichier Code.gs)
 *  2. ⚙️ Paramètres du projet → Propriétés du script → ajouter :
 *       GEMINI_API_KEY = votre clé (https://aistudio.google.com/apikey)
 *       PIN            = un code à 4-6 chiffres (protège votre cave)
 *  3. Exécuter une fois la fonction « testConfiguration » (autoriser l'accès)
 *  4. Déployer → Nouveau déploiement → Application Web
 *       - Exécuter en tant que : Moi
 *       - Qui a accès : Tout le monde
 *  5. Copier l'URL /exec et la coller dans WEBHOOK_URL en haut de index.html
 */

const SPREADSHEET_NAME = "Ma Cave à vin";
const FOLDER_NAME = "Ma Cave à vin — Étiquettes";
const SHEET_CAVE = "Cave";
const SHEET_HISTO = "Historique";
const COLS = ["ID", "Nom", "Type", "Année", "Bouteilles", "Photo",
  "Apogée début", "Apogée fin", "Résumé", "Accords", "Service",
  "Analysé le", "Créé le", "Modifié le"];
const KEYS = ["id", "nom", "type", "annee", "bouteilles", "photo",
  "apDebut", "apFin", "resume", "accords", "service",
  "analyseLe", "creeLe", "modifLe"];
// Modèles essayés dans l'ordre : si l'un est saturé (503), sans quota (429) ou retiré (404), on passe au suivant.
// La propriété GEMINI_MODEL, si elle existe, est essayée en premier.
// gemini-3.8-flash est exclu par défaut : en offre gratuite il reste souvent bloqué plusieurs minutes.
// Avec la facturation activée, vous pouvez l'imposer via la propriété GEMINI_MODEL = gemini-3.8-flash.
const MODELES = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash"];

function props() { return PropertiesService.getScriptProperties(); }

// ─────────────────────────────────────────────────────────────
// SPREADSHEET & DOSSIER DRIVE
// ─────────────────────────────────────────────────────────────
function getSS() {
  const p = props();
  const id = p.getProperty("SS_ID");
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  const ss = SpreadsheetApp.create(SPREADSHEET_NAME);
  p.setProperty("SS_ID", ss.getId());
  initSheets(ss);
  return ss;
}

function initSheets(ss) {
  let sh = ss.getSheetByName(SHEET_CAVE);
  if (!sh) {
    sh = ss.insertSheet(SHEET_CAVE);
    sh.appendRow(COLS);
    sh.getRange(1, 1, 1, COLS.length).setFontWeight("bold")
      .setBackground("#5b1a2a").setFontColor("#f3e3bf");
    sh.setFrozenRows(1);
    sh.setColumnWidth(2, 220); sh.setColumnWidth(3, 150);
    sh.setColumnWidth(9, 300); sh.setColumnWidth(10, 300);
  }
  let h = ss.getSheetByName(SHEET_HISTO);
  if (!h) {
    h = ss.insertSheet(SHEET_HISTO);
    h.appendRow(["Date", "Action", "ID", "Nom", "Année", "Variation", "Bouteilles après"]);
    h.getRange("A1:G1").setFontWeight("bold").setBackground("#b8913a").setFontColor("#ffffff");
    h.setFrozenRows(1);
  }
  try {
    const def = ss.getSheetByName("Feuille 1") || ss.getSheetByName("Sheet1");
    if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  } catch (e) {}
}

function getFolder() {
  const p = props();
  const id = p.getProperty("FOLDER_ID");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder(FOLDER_NAME);
  p.setProperty("FOLDER_ID", f.getId());
  return f;
}

function sheets() {
  const ss = getSS();
  return { cave: ss.getSheetByName(SHEET_CAVE), histo: ss.getSheetByName(SHEET_HISTO) };
}

// ─────────────────────────────────────────────────────────────
// ENTRÉES WEB
// ─────────────────────────────────────────────────────────────
function doGet() {
  return ContentService.createTextOutput("✅ Webhook opérationnel — Ma Cave à vin")
    .setMimeType(ContentService.MimeType.TEXT);
}

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const pin = props().getProperty("PIN");
    if (pin && String(d.pin || "") !== String(pin)) return jsonError("PIN incorrect", "PIN");

    switch (d.action) {
      case "ping":       return jsonOk({});
      case "lire":       return jsonOk({ vins: lireVins() });
      case "historique": return jsonOk({ histo: lireHisto(Number(d.limite) || 150) });
      case "ajouter":    return withLock(function () { return ajouter(d); });
      case "modifier":   return withLock(function () { return modifier(d); });
      case "bouteilles": return withLock(function () { return bouteilles(d); });
      case "supprimer":  return withLock(function () { return supprimer(d); });
      case "etiquette":  return jsonOk({ fiche: lireEtiquette(d.photo) });
      case "analyser":   return jsonOk({ vin: analyser(d.id) });
      case "conseil":    return jsonOk({ texte: conseilDuSoir(d.plat) });
    }
    return jsonError("Action inconnue : " + d.action);
  } catch (err) {
    return jsonError(err.message || String(err));
  }
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return jsonOk(fn()); } finally { lock.releaseLock(); }
}

// ─────────────────────────────────────────────────────────────
// LECTURE
// ─────────────────────────────────────────────────────────────
function iso(v) { return v instanceof Date ? v.toISOString() : v; }

function rowToVin(r) {
  const o = {};
  KEYS.forEach(function (k, i) { o[k] = iso(r[i]); });
  o.bouteilles = Number(o.bouteilles) || 0;
  return o;
}

function lireVins() {
  const data = sheets().cave.getDataRange().getValues();
  return data.slice(1).filter(function (r) { return r[0]; }).map(rowToVin);
}

function lireHisto(limite) {
  const data = sheets().histo.getDataRange().getValues().slice(1);
  return data.slice(-limite).reverse().map(function (r) {
    return { date: iso(r[0]), action: r[1], id: r[2], nom: r[3], annee: r[4], variation: r[5], apres: r[6] };
  });
}

function trouverLigne(sh, id) {
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) if (ids[i][0] === id) return i + 1;
  throw new Error("Vin introuvable : " + id);
}

function lireLigne(sh, ligne) {
  return rowToVin(sh.getRange(ligne, 1, 1, COLS.length).getValues()[0]);
}

// ─────────────────────────────────────────────────────────────
// ÉCRITURE
// ─────────────────────────────────────────────────────────────
function enregistrerPhoto(b64, nom) {
  const bytes = Utilities.base64Decode(String(b64).replace(/^data:image\/\w+;base64,/, ""));
  const blob = Utilities.newBlob(bytes, "image/jpeg", (nom || "etiquette") + " — " + Date.now() + ".jpg");
  const f = getFolder().createFile(blob);
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return f.getId();
}

function supprimerPhoto(id) {
  if (!id) return;
  try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {}
}

function ajouter(d) {
  const s = sheets(), now = new Date(), id = "VIN-" + now.getTime();
  const photo = d.photo ? enregistrerPhoto(d.photo, d.nom) : "";
  const n = Math.max(0, Number(d.bouteilles) || 0);
  s.cave.appendRow([id, d.nom || "", d.type || "", d.annee || "", n, photo,
    "", "", "", "", "", "", now, now]);
  s.histo.appendRow([now, "AJOUT", id, d.nom, d.annee, "+" + n, n]);
  return { vin: lireLigne(s.cave, s.cave.getLastRow()) };
}

function modifier(d) {
  const s = sheets(), now = new Date(), ligne = trouverLigne(s.cave, d.id);
  const avant = lireLigne(s.cave, ligne);
  const r = s.cave.getRange(ligne, 1, 1, COLS.length).getValues()[0];
  r[1] = d.nom; r[2] = d.type; r[3] = d.annee;
  r[4] = Math.max(0, Number(d.bouteilles) || 0);
  if (d.photo) { supprimerPhoto(avant.photo); r[5] = enregistrerPhoto(d.photo, d.nom); }
  // Si l'identité du vin change, l'analyse n'est plus valable
  if (String(avant.nom) !== String(d.nom) || String(avant.type) !== String(d.type) || String(avant.annee) !== String(d.annee)) {
    for (let i = 6; i <= 11; i++) r[i] = "";
  }
  r[13] = now;
  s.cave.getRange(ligne, 1, 1, COLS.length).setValues([r]);
  const diff = r[4] - avant.bouteilles;
  s.histo.appendRow([now, "MODIFICATION", d.id, d.nom, d.annee, diff ? (diff > 0 ? "+" : "") + diff : "", r[4]]);
  return { vin: lireLigne(s.cave, ligne) };
}

function bouteilles(d) {
  const s = sheets(), now = new Date(), ligne = trouverLigne(s.cave, d.id);
  const v = lireLigne(s.cave, ligne), varia = Number(d.variation) || 0;
  const n = Math.max(0, v.bouteilles + varia);
  s.cave.getRange(ligne, 5).setValue(n);
  s.cave.getRange(ligne, 14).setValue(now);
  s.histo.appendRow([now, varia < 0 ? "DÉBOUCHÉE" : "ENTRÉE", d.id, v.nom, v.annee, (varia > 0 ? "+" : "") + varia, n]);
  return { vin: lireLigne(s.cave, ligne) };
}

function supprimer(d) {
  const s = sheets(), ligne = trouverLigne(s.cave, d.id), v = lireLigne(s.cave, ligne);
  supprimerPhoto(v.photo);
  s.cave.deleteRow(ligne);
  s.histo.appendRow([new Date(), "SUPPRESSION", v.id, v.nom, v.annee, "-" + v.bouteilles, 0]);
  return { supprime: d.id };
}

// ─────────────────────────────────────────────────────────────
// GEMINI — le sommelier
// ─────────────────────────────────────────────────────────────
function lireEtiquette(b64) {
  if (!b64) throw new Error("Aucune photo reçue");
  const data = String(b64).replace(/^data:image\/\w+;base64,/, "");
  const txt = gemini([
    { text: "Tu es sommelier. Lis cette étiquette de vin et réponds UNIQUEMENT en JSON : " +
      '{"nom": "nom du vin / château / domaine et cuvée", "type": "appellation ou cépage court, ex. Bordeaux rouge, Saint-Émilion Grand Cru, Gewurztraminer, Champagne brut", ' +
      '"annee": millésime en nombre ou null}. Si un champ est illisible, mets une chaîne vide.' },
    { inline_data: { mime_type: "image/jpeg", data: data } }
  ], { json: true, temperature: 0.1 });
  return parseJSON(txt);
}

function analyser(id) {
  const s = sheets(), ligne = trouverLigne(s.cave, id), v = lireLigne(s.cave, ligne);
  const annee = new Date().getFullYear();
  const txt = gemini([{ text:
    "Tu es un œnologue et sommelier expert. Nous sommes en " + annee + ". " +
    "En t'appuyant sur les connaissances disponibles (guides, critiques, avis des domaines, données de garde du millésime), " +
    "évalue ce vin :\n- Nom : " + v.nom + "\n- Type / appellation : " + v.type + "\n- Millésime : " + (v.annee || "inconnu") + "\n\n" +
    "Réponds UNIQUEMENT avec un objet JSON, sans texte autour :\n" +
    '{"apogee_debut": année (nombre), "apogee_fin": année (nombre), ' +
    '"resume": "2 phrases max : style du vin, potentiel de garde, pourquoi le boire maintenant ou attendre", ' +
    '"accords": ["5 plats précis qui s\'accordent", "..."], ' +
    '"service": "température de service, carafage éventuel, type de verre"}'
  }], { search: true, temperature: 0.3 });
  const a = parseJSON(txt);
  const accords = Array.isArray(a.accords) ? a.accords.join(" • ") : String(a.accords || "");
  s.cave.getRange(ligne, 7, 1, 6).setValues([[
    Number(a.apogee_debut) || "", Number(a.apogee_fin) || "",
    a.resume || "", accords, a.service || "", new Date()
  ]]);
  return lireLigne(s.cave, ligne);
}

function conseilDuSoir(plat) {
  if (!plat) throw new Error("Indiquez le plat prévu");
  const vins = lireVins().filter(function (v) { return v.bouteilles > 0; });
  if (!vins.length) return "Votre cave est vide pour l'instant.";
  const liste = vins.map(function (v) {
    return "- " + v.nom + " (" + v.type + ", " + (v.annee || "s.a.") + "), " + v.bouteilles + " bouteille(s)" +
      (v.apFin ? ", apogée " + v.apDebut + "–" + v.apFin : "");
  }).join("\n");
  return gemini([{ text:
    "Tu es sommelier. Nous sommes en " + new Date().getFullYear() + ". Ce soir au menu : « " + plat + " ».\n" +
    "Voici les vins disponibles dans ma cave :\n" + liste + "\n\n" +
    "Choisis 1 à 3 vins DE CETTE LISTE uniquement, du meilleur accord au moins bon. " +
    "À accord égal, privilégie ceux qu'il faut boire rapidement. Pour chacun : nom en gras (**…**), " +
    "une phrase sur l'accord, la température de service. Si aucun ne convient vraiment, dis-le et propose le moins mauvais. " +
    "Réponse courte, en français, sans titre."
  }], { temperature: 0.5 });
}

function gemini(parts, opts) {
  opts = opts || {};
  const key = props().getProperty("GEMINI_API_KEY");
  if (!key) throw new Error("Clé GEMINI_API_KEY absente des propriétés du script");
  const body = {
    contents: [{ role: "user", parts: parts }],
    generationConfig: { temperature: opts.temperature == null ? 0.4 : opts.temperature }
  };
  if (opts.json) body.generationConfig.responseMimeType = "application/json";
  if (opts.search) body.tools = [{ google_search: {} }];

  const prefere = props().getProperty("GEMINI_MODEL");
  const liste = (prefere ? [prefere] : []).concat(MODELES.filter(function (m) { return m !== prefere; }));
  const cache = CacheService.getScriptCache();
  let res = null, modele = "";
  for (let i = 0; i < liste.length; i++) {
    modele = liste[i];
    // Modèle saturé il y a peu → on le saute (sauf s'il est le dernier recours)
    if (i < liste.length - 1 && cache.get("sature_" + modele)) continue;
    res = appelGemini(modele, body, key);
    if (res.code === 503 || res.code === 429) cache.put("sature_" + modele, "1", 900);
    // Recherche Google non incluse (offre gratuite) → même modèle, sans recherche, et plus de recherche ensuite
    if (res.code !== 200 && body.tools && [429, 500, 503].indexOf(res.code) < 0) {
      delete body.tools;
      res = appelGemini(modele, body, key);
    }
    if (res.code === 200) break;
    if ([404, 429, 500, 503].indexOf(res.code) < 0) break; // autre erreur : inutile d'essayer ailleurs
    if (body.tools) delete body.tools;                      // modèles suivants : sans recherche, plus sûr
  }
  if (res.code !== 200) {
    let msg = res.text;
    try { msg = JSON.parse(res.text).error.message; } catch (e) {}
    if (res.code === 503 || res.code === 429) msg = "tous les modèles Gemini sont saturés ou hors quota pour le moment. Réessayez dans quelques minutes. (" + String(msg).split("\n")[0] + ")";
    throw new Error("Gemini (" + res.code + ") : " + String(msg).slice(0, 300));
  }
  const j = JSON.parse(res.text);
  const c = j.candidates && j.candidates[0];
  const txt = c && c.content && c.content.parts ? c.content.parts.map(function (p) { return p.text || ""; }).join("") : "";
  if (!txt) throw new Error("Réponse vide de Gemini");
  props().setProperty("DERNIER_MODELE", modele);
  return txt.trim();
}

function appelGemini(modele, body, key) {
  const r = UrlFetchApp.fetch("https://generativelanguage.googleapis.com/v1beta/models/" + modele + ":generateContent", {
    method: "post", contentType: "application/json", payload: JSON.stringify(body),
    headers: { "x-goog-api-key": key }, muteHttpExceptions: true
  });
  return { code: r.getResponseCode(), text: r.getContentText() };
}

function parseJSON(txt) {
  let t = String(txt).replace(/```json|```/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch (e) { throw new Error("Réponse IA illisible, réessayez."); }
}

// ─────────────────────────────────────────────────────────────
// UTILITAIRES
// ─────────────────────────────────────────────────────────────
function jsonOk(extra) {
  return ContentService.createTextOutput(JSON.stringify(Object.assign({ status: "ok" }, extra || {})))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonError(msg, code) {
  return ContentService.createTextOutput(JSON.stringify({ status: "error", message: msg, code: code || "" }))
    .setMimeType(ContentService.MimeType.JSON);
}

/** À exécuter une fois depuis l'éditeur : crée le Sheet, le dossier, et teste Gemini. */
function testConfiguration() {
  const ss = getSS();
  Logger.log("📗 Google Sheet : " + ss.getUrl());
  Logger.log("📁 Dossier étiquettes : " + getFolder().getUrl());
  Logger.log("🔐 PIN défini : " + (props().getProperty("PIN") ? "oui" : "NON (cave non protégée)"));
  Logger.log("🍷 Gemini : " + gemini([{ text: "Réponds juste : « Le sommelier est prêt. »" }]));
  Logger.log("🤖 Modèle utilisé : " + props().getProperty("DERNIER_MODELE"));
}

/** Diagnostic Gemini : teste chaque modèle et chronomètre (n'affiche jamais la clé). */
function diagnosticGemini() {
  const key = props().getProperty("GEMINI_API_KEY");
  Logger.log("Clé présente : " + (key ? "oui" : "NON"));
  MODELES.forEach(function (mod) {
    const t = Date.now();
    const res = appelGemini(mod, { contents: [{ role: "user", parts: [{ text: "Réponds : OK" }] }] }, key);
    Logger.log(mod + " : HTTP " + res.code + " en " + (Date.now() - t) + " ms → " + res.text.slice(0, 160).replace(/\s+/g, " "));
  });
}

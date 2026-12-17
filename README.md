# 🍷 Ma Cave à vin

Livre de cave personnel avec un **sommelier IA**.
Même architecture que l'appli *Chats Bligny* :

```
index.html (GitHub Pages)  →  Apps Script (Code.gs)  →  Google Sheet « Ma Cave à vin »
                                     ├→ Drive : dossier « Ma Cave à vin — Étiquettes »
                                     └→ Gemini : lecture d'étiquette, apogée, accords
```

## Fonctions
- **Ajout par photo** : on photographie l'étiquette, Gemini remplit le nom, le type et l'année, il ne reste qu'à toucher « Enregistrer ».
- **Fiches modifiables** : nom, type, année, photo et nombre de bouteilles ; les boutons − / + servent à déboucher ou à ajouter une bouteille.
- **Sommelier** : pour chaque vin, la fenêtre de dégustation, les accords mets-vins et le service. Les vins sont classés par urgence : à boire vite, à leur apogée, peuvent attendre.
- **Que boire ce soir ?** : on indique le plat, et le sommelier choisit dans **votre** cave.
- **Journal** : l'historique de chaque mouvement, comme des commits.

---

## Mise en route (≈ 15 min, une seule fois)

### 1. La clé Gemini (gratuite)
1. Ouvrir https://aistudio.google.com/apikey avec votre compte Google.
2. Cliquer sur **Create API key** et copier la clé.

### 2. L'Apps Script
1. Aller sur https://script.google.com et créer un **Nouveau projet** nommé « Cave à vin ».
2. Remplacer tout le contenu de `Code.gs` par le fichier **Code.gs** de ce dossier, puis enregistrer.
3. Dans ⚙️ **Paramètres du projet**, section **Propriétés du script**, ajouter :
   | Propriété | Valeur |
   |---|---|
   | `GEMINI_API_KEY` | votre clé |
   | `PIN` | un code à 4–6 chiffres, au choix |
4. Choisir la fonction **testConfiguration**, cliquer sur **Exécuter** et accepter les autorisations (Sheets, Drive, accès externe).
   Le journal doit afficher le lien du Sheet et « Le sommelier est prêt ».
5. Cliquer sur **Déployer**, puis **Nouveau déploiement**, type **Application Web** :
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**
6. Copier l'URL qui se termine par `/exec`.

### 3. La page sur GitHub
1. Dans `index.html`, en haut du script, coller l'URL :
   `const WEBHOOK_URL = "https://script.google.com/macros/s/…/exec";`
2. Sur GitHub, créer un dépôt **cave-a-vin** et y déposer `index.html` (et ce README).
3. Aller dans **Settings → Pages**, choisir Source : *Deploy from a branch*, puis `main` / `root`.
4. Après une minute, l'appli est en ligne sur `https://<votre-compte>.github.io/cave-a-vin/`.

### 4. Sur l'iPhone
Ouvrir l'adresse dans Safari, toucher **Partager**, puis **Sur l'écran d'accueil**. L'appli s'ouvre alors comme une vraie app et demande le PIN la première fois.

---

## Bon à savoir
- **Mode démo** : tant que `WEBHOOK_URL` est vide, l'appli fonctionne localement, sans IA, pour essayer.
- **Photos** : elles sont rangées dans votre Drive et partagées « avec le lien » pour pouvoir s'afficher. Seule une personne qui connaît l'identifiant exact du fichier peut les voir.
- **Quota gratuit Gemini** : aux heures chargées, Google peut refuser un modèle (« high demand »). Le script utilise d'abord 3.5 Flash-Lite (rapide en gratuit), puis 3.6 Flash et 3.5 Flash. Le 3.8 Flash est exclu en gratuit, car il bloque souvent. La recherche Google intégrée n'est active qu'avec la facturation.
- **Modèle IA** : pour imposer un modèle, ajoutez la propriété `GEMINI_MODEL`. La fonction `diagnosticGemini` teste chaque modèle.
- **Modifier le script** : après un changement de `Code.gs`, faire *Déployer → Gérer les déploiements → ✏️ → Nouvelle version*, pour garder la même URL.

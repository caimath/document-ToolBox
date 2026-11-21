# Document ToolBox

Document ToolBox rassemble sept outils pour travailler sur des PDF et des photos. Les fichiers sont lus et transformés dans le navigateur : le site ne contient ni serveur de traitement ni fonction d’envoi de documents.

## Fonctionnalités

### Fusionner des PDF

Ajoutez plusieurs fichiers, changez leur ordre ou retirez ceux qui ne doivent pas être inclus. Les pages sont assemblées dans un seul PDF. Une option permet de supprimer les métadonnées du fichier créé.

**Code :** interface dans `index.html` (`panel-merge`), logique dans `src/main.js` (`updateMergeList` et le traitement `merge-action`), styles dans `src/style.css`.

### Extraire des pages

Indiquez les pages ou plages à conserver, par exemple `1-3, 5, 8-10`. Une option permet de supprimer les métadonnées à l’export.

**Code :** interface dans `index.html` (`panel-split`), validation et extraction dans `src/main.js` (`parsePages` et `split-action`), styles dans `src/style.css`.

### Compresser un PDF

qpdf recompresse certains flux et optimise la structure du fichier, sans convertir les pages en images. Le texte et les éléments vectoriels restent sélectionnables et les images ne sont pas rééchantillonnées. Le résultat dépend du PDF : les images déjà compressées peuvent limiter le gain, qui peut être nul. Une option permet aussi de nettoyer les métadonnées.

**Code :** interface et lancement dans `index.html` (`panel-compress`) et `src/main.js`; qpdf WebAssembly tourne dans `src/compress-worker.js`. `scripts/build.js` copie le fichier `qpdf.wasm` requis.

### Organiser les pages

Un aperçu miniature permet de réordonner les pages par glisser-déposer ou avec les flèches, de supprimer des pages et de les pivoter. L’export produit un nouveau PDF, avec une option de suppression des métadonnées.

**Code :** interface dans `index.html` (`panel-organize`), miniatures, commandes et export dans `src/main.js` (`arrangePages`, `movePage`, `drawPagePreview`), styles dans `src/style.css`.

### Ajouter un filigrane

Ajoutez un texte sur les pages du PDF. Réglez sa taille (jusqu’à 128 pt), sa couleur, sa transparence, son inclinaison et sa position. L’aperçu peut montrer une page blanche ou une page du PDF. Une option permet de supprimer les métadonnées du PDF créé.

**Code :** réglages et canvas dans `index.html` (`panel-watermark`), rendu de l’aperçu et application au PDF dans `src/main.js` (`drawWatermarkPreview` et `drawWatermarkOverlay`), styles dans `src/style.css`.

### Convertir des photos en PDF

Assemblez plusieurs images JPG ou PNG en un PDF. Chaque image a un aperçu, vous pouvez changer l’ordre, la pivoter par quart de tour ou la retirer avant l’export. Les pages s’adaptent à l’orientation des images. La case de nettoyage retire les métadonnées PDF et les métadonnées EXIF, IPTC et commentaires JPEG des photos JPG. Les métadonnées internes aux images PNG ne sont pas supprimées.

**Code :** interface dans `index.html` (`panel-photos`), liste et aperçus dans `src/main.js` (`renderPhotoList`, `addPhotos` et `photo-action`), styles dans `src/style.css`.

### Nettoyer les métadonnées

L’outil dédié supprime les champs PDF courants (auteur, titre, dates, producteur), les paquets XMP, les informations de langue et `PieceInfo`, ainsi que les métadonnées EXIF, IPTC et commentaires des images JPEG intégrées. Il ne réencode pas les pixels des images. Les métadonnées intégrées aux images PNG ne sont pas supprimées.

**Code :** interface dans `index.html` (`panel-metadata`), suppression des métadonnées PDF et JPEG dans `src/main.js` (`stripPdfMetadata` et `stripJpegMetadata`).

Les autres outils d’export PDF proposent aussi une case **Supprimer les métadonnées**. Elle n’est pas présente sur l’outil dédié, qui effectue ce nettoyage par définition.

Les opérations longues affichent leur état et une progression lorsque le moteur peut la fournir. Chaque outil permet de retirer les fichiers choisis avant de lancer le traitement.

## Stack et choix techniques

| Technologie | Utilisation | Pourquoi |
| --- | --- | --- |
| GitHub Pages | Hébergement statique | Sert les fichiers du site sans exécuter de backend. Les documents restent dans le navigateur. |
| esbuild | Compilation et regroupement des modules | Produit rapidement les fichiers JavaScript et CSS nécessaires à GitHub Pages. |
| `pdf-lib` | Création et modification des PDF | Fusion, extraction, organisation des pages, filigranes et retrait des métadonnées PDF. |
| `pdfjs-dist` | Lecture et prévisualisation des pages | Affiche les miniatures d’organisation et l’aperçu du filigrane. |
| `@neslinesli93/qpdf-wasm` | Compression | Exécute qpdf en WebAssembly dans un Web Worker, sans envoyer le PDF à un service distant et sans bloquer l’interface pendant le traitement. |
| npm et Node.js | Dépendances, compilation et serveur local de développement | Node.js sert aux outils de développement et de build ; le site publié n’a pas besoin d’un serveur Node. |

Les bibliothèques et le WebAssembly sont inclus dans les fichiers construits du site. Il n’y a pas d’appel à une API de traitement externe ni de stockage de fichiers côté serveur.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| [`index.html`](index.html) | Structure de la page, cartes des outils, formulaires, zones de dépôt et libellés. |
| [`src/main.js`](src/main.js) | Interactions de la page, sélection et retrait des fichiers, progression, aperçu et traitements PDF. Les fonctions de nettoyage des métadonnées et de conversion photo sont aussi ici. |
| [`src/compress-worker.js`](src/compress-worker.js) | Lance qpdf WebAssembly dans un Worker, transmet la progression et renvoie le PDF optimisé. |
| [`src/style.css`](src/style.css) | Palette Nuit électrique, cartes, formulaires, états, accessibilité et règles d’affichage mobile. |
| [`scripts/build.js`](scripts/build.js) | Construit le site dans `dist/`, regroupe le code et copie les fichiers WebAssembly et le worker PDF.js. Il ajoute également le chemin de base `/document-ToolBox/` utilisé sur GitHub Pages. |
| [`scripts/dev-server.js`](scripts/dev-server.js) | Construit puis sert `dist/` en local. Si le port 4173 est pris, il essaie les ports suivants. |
| [`package.json`](package.json) et [`package-lock.json`](package-lock.json) | Déclarent les scripts et versions de dépendances du projet. |
| [`.github/workflows/pages.yml`](.github/workflows/pages.yml) | Automatise le build et la publication GitHub Pages depuis `main`, ou à la demande. |
| [`DESIGN-SYSTEM.md`](DESIGN-SYSTEM.md) | Documente la direction visuelle et les règles d’interface. |

## Lancer le site en local

Installer les dépendances puis démarrer le serveur de développement :

```sh
npm install
npm run dev
```

Le serveur construit le site dans `dist/` avant de le lancer. Il affiche l’adresse locale choisie, normalement [http://localhost:4173/](http://localhost:4173/). Si le port est occupé, il en choisit un autre.

Pour générer uniquement la version de production :

```sh
npm run build
```

Les fichiers prêts à publier se trouvent dans `dist/`. La commande `npm run preview` utilise aussi le serveur local du projet et reconstruit le site avant de le servir.

## Confidentialité et limites

- La sélection, les aperçus, les traitements et la création des fichiers de sortie se font dans le navigateur. Le site n’envoie pas les documents à GitHub Pages.
- Les fichiers sélectionnés restent en mémoire pendant qu’ils sont chargés dans la page. Le site n’ajoute pas de stockage persistant ; recharger ou fermer la page les retire.
- Les PDF protégés par mot de passe ne sont pas pris en charge.
- La compression est sans perte et ne rasterise pas le document. Elle peut réduire peu ou pas du tout un PDF dont le poids vient surtout de photos déjà compressées.
- Le nettoyage des métadonnées intégrées aux images porte sur les JPEG. Les métadonnées des images PNG ne sont pas encore retirées.

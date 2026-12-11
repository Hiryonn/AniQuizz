# AniQuizz

Devine l'animé à son opening ou son ending, seul ou en salon avec tes amis Ednid, sur les animés que vous avez vus. Un jeu de la boutique **Ednid Factory** (rayon Jeux).

## Lancer

- `lancer.bat` : installe les dépendances la première fois puis ouvre l'appli (Node.js requis).
- `construire-exe.bat` : construit l'installateur et la version portable dans `dist`.
- `npm test` : tests (sans réseau).

## Comment ça marche

- **Partie solo** : réglages (manches, durée d'un extrait, openings / endings, difficulté, part de « découverte »), puis une manche = un extrait ; on tape le titre de l'animé (autocomplétion en français, romaji et anglais). Bonne réponse : 100 points, plus jusqu'à 50 selon la vitesse.
- **Salons** : avec le compte Ednid du launcher, « Créer un salon » donne un code de 6 caractères ; les amis le tapent dans « Rejoindre un salon » ou cliquent sur « Rejoindre » sur ton activité dans le launcher. L'hôte règle la partie et la lance ; il tire les morceaux, envoie les manches et compte les points. Tout passe par Supabase Realtime (diffusion et présence, projet commun au launcher et à Midcord).
- **Une réponse par licence** : saisons, parties, films, OAV et spéciaux d'une même œuvre (reliés par les relations AniList : suite, préquelle, histoire annexe, version alternative, récap) forment une licence. N'importe quel titre de la licence est juste, dans tous les modes, et l'autocomplétion ne propose qu'une entrée par licence. Les spin-offs (Railgun pour Index, Prisma Illya pour Fate) restent des licences à part. La révélation montre la saison ou le film exact.
- **Le générique du jour** : le même opening pour tout le monde chaque jour (il change à minuit, heure de Paris), six essais. L'extrait part du début du générique et s'allonge à chaque essai raté ou passé (1, 2, 4, 7, 11 puis 16 s) ; des indices se débloquent (année, format, numéro de l'opening, artiste, initiale). Série de jours, stats, résultat à copier en carrés de couleur (sans la réponse) et classement du jour entre amis (table `aniquizz_daily`). Le tirage est le même sur tous les PC : parmi les animés connus (plus de 100 000 membres AniList), celui dont l'empreinte du jour est la plus petite.
- **Expédition** : aventure en trois étages (Les Coulisses, Le Studio, La Grande Scène), calquée sur le donjon du Nexus d'AnimeMusicQuiz. Chaque étage a la carte d'un étage du Nexus, tirée au hasard : 15 rangées de 5 colonnes de cases en losange, de l'entrée au boss, avec les cases d'AMQ (rencontre ennemie, événement inconnu, atelier, salle du boss ; icônes dans `assets/nexus/cases/`) et quatre zones de genre où les extraits viennent de préférence du genre de la zone. Les événements reprennent ceux du Nexus : Territoire ennemi, Objet buggé, Conteneur mystère, Boîte à offrandes, Chasseuse de raretés, La Déesse, Le Piédestal, Le Ring, Cercle de transmutation et le Jeu-cadeau des genres. Une équipe de 1 à 4 personnages de ta garde-robe (en room, les joueurs se partagent les 4 places) ; chaque tenue a les stats, les genres et la capacité qu'elle a dans le Nexus (`src/stats-personnages.js`, généré par `node scripts/amq/stats-amq.js` à partir des relevés de `scripts/amq/`). En combat, une bonne réponse fait attaquer le héros dont c'est le tour, avec la formule de dégâts d'AMQ (Attaque ÷ Défense, +20 % par genre fort, esquive et critique) ; chaque ennemi attaque quand son compte à rebours, qui baisse à chaque extrait raté, tombe à zéro. Bonus et malus, objets (artefacts du Nexus) et capacités avec leur recharge, icônes d'AMQ dans `assets/nexus/`. Comme dans le Nexus, les victoires rapportent des fragments, à dépenser dans les ateliers de la carte (objets, soins) et dans la boutique de Fuwagi ; l'équipe est en file (les tours suivent les places) et chaque héros peut échanger sa place avec un voisin. La partie est sauvegardée : on reprend où on s'était arrêté.

La tour, comme le donjon du Nexus : on choisit le mode (Standard : un étage, sa carte et son boss ; Infini : on enchaîne les étages jusqu'à la défaite, avec la taxe d'étage de 50 % sur les fragments et, pour chaque héros, un soin de 20 % ou un seul objet gardé), la difficulté (Facile, Moyen, Difficile : la difficulté des extraits) et l'étage. Finir un étage débloque le suivant dans cette difficulté et les plus faciles. Chaque étage au-dessus du 1er ajoute une règle d'AMQ (ennemis plus résistants, plus forts, moins de temps pour répondre, ateliers moins fournis, équipe blessée au départ…). En room, les autres joueurs peuvent proposer une case, un objet à donner ou un choix : l'icône de leur premier héros s'affiche dessus, et l'hôte décide.
- **Succès** : 18 succès (bronze, argent, or) et un platine, « Maestro d'AniQuizz », déclarés dans `ednid-game.json` : première partie, 25 parties, 100 et 1 000 génériques trouvés, partie sans faute, victoire en salon, générique du jour trouvé (au premier essai, 7 et 30 jours de suite), boss, 3e étage et fin de l'Expédition, Expédition finie avec les trois héros, premier achat et garde-robe complète d'un personnage. Ils se déduisent des parties déjà jouées, s'affichent dans le jeu et sont lus par le launcher (`succes.json` dans le dossier qu'il donne au jeu, `EDNID_DATA_DIR`) ; `ednid-game.json` est copié à côté d'`AniQuizz.exe` à la construction.
- **Garde-robe** : des personnages à habiller (le premier : Hibiki), chacun avec ses tenues (Standard, Street) et leurs coloris. La tenue Standard de base est offerte ; le reste s'achète avec des **notes** gagnées à chaque partie, sans limite par jour (solo et salon : 5 + 2 par bonne réponse, +10 pour une victoire en salon ; générique du jour : 15 à 30 si trouvé, 5 sinon ; Expédition : 5 + 1 par tranche de 20 points). Le personnage choisi accompagne l'Expédition. Illustrations : `assets/personnages/<personnage>/<tenue>/<coloris>.png` (ou `.webp`) ; sans fichier, le jeu dessine une silhouette aux couleurs du coloris. Tenues, coloris et prix : `src/wardrobe.js`.
- **Animés vus** : ta liste AniRate (Terminé, En cours, Revisionnage, sur ce PC et en ligne) et ton historique AniWatch. En salon, on tire tour à tour dans les listes de chaque joueur présent, comme les listes des quiz musicaux ; la « découverte » ajoute des animés que personne n'a vus. Ta liste est envoyée à l'hôte pour le tirage, sans être affichée.
- **Difficulté** : la part des joueurs AniRate qui ont vu l'animé (fonction `aniquizz_seen`, fichier `ednid-factory/supabase/aniquizz.sql`) : vu par beaucoup = facile, par peu = difficile. Tant qu'il y a moins de 20 joueurs AniRate, la popularité de l'animé compte aussi ; sans compte ou sans la fonction, seule la popularité compte. Les endings et les openings suivants sont un peu plus durs.

## D'où viennent les données

| Quoi | Source | Conditions |
| --- | --- | --- |
| Titres, affiches, popularité | API GraphQL d'AniList | usage non commercial, 90 requêtes / min |
| Titres français | Wikidata (propriété P8729) | données libres (CC0) |
| Openings et endings (morceau, artiste, OP/ED) | API d'AnimeThemes (`rs.animethemes.moe/graphql`) | usage non commercial, 90 requêtes / min |
| Extraits | AnimeThemes : le générique tel qu'il passe dans l'animé, lu en ligne (fichier audio sur a.animethemes.moe) | usage non commercial ; requêtes à l'API espacées de 0,8 s (limite : 90 / min) |

Aucun fichier audio ou vidéo n'est téléchargé ni gardé : seulement les liens. Un générique sans fichier audio est sauté ; « Mauvais extrait ? » l'écarte des parties suivantes.

Données sur le PC : `%APPDATA%\AniQuizz\data` (catalogue, extraits signalés, réglages, parties jouées, générique du jour, expédition en cours et records). En ligne, seulement pour le classement entre amis : le nombre d'essais du générique du jour et s'il est trouvé.

## Publier une version

`publier-logiciel.bat` (script `ednid-factory/scripts/publier-logiciel.js`) : version, tag, Release GitHub construite par `.github/workflows/release.yml`, puis mise à jour du catalogue du launcher.

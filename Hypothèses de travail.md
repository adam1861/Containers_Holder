# Hypothèses de travail — porteur de conteneurs

**Statut :** hypothèses initiales à confirmer par les mesures de la maquette et les essais du robot.

## 1. Espace de travail

- Longueur selon X : **1 m (100 cm)**.
- Largeur selon Y : **50 cm**.
- Origine de la carte : coin inférieur gauche de la zone; X suit la longueur et Y suit la largeur.
- Hauteur libre de la zone : **non précisée**; elle reste à mesurer.

## 2. Dimensions et orientation des conteneurs

- Chaque conteneur mesure **10 cm × 5 cm × 5 cm**.
- Pour le calcul de la grille, on suppose que le côté de **10 cm est orienté selon X** et celui de **5 cm selon Y**.
- L’orientation des conteneurs reste identique sur toute la grille.
- Un empilement peut comporter au maximum **5 conteneurs**. Sans espace vertical entre eux, cela correspond à une hauteur de pile de **25 cm**. Le jeu vertical nécessaire au robot n’est pas inclus dans cette estimation.

## 3. Grille de rangement

- La zone contient **7 positions selon X et 7 selon Y**, soit **49 positions de pile au sol**.
- Chaque position de pile a jusqu’à **5 niveaux**; la capacité théorique est donc de **49 × 5 = 245 conteneurs**.
- Le nombre prévu pour le projet est de **60 conteneurs**, chacun avec un identifiant unique.
- Hypothèse de répartition initiale : **38 piles d’un conteneur et 11 piles de deux conteneurs**, soit 60 conteneurs répartis sur 49 positions au sol.

## 4. Espacement horizontal retenu pour cette hypothèse

On répartit le jeu disponible entre les **six intervalles intérieurs** de chaque axe. Les conteneurs extérieurs arrivent donc au bord de la zone; aucune marge de sécurité au bord n’est incluse.

- Selon X : (100 cm − 7 × 10 cm) ÷ 6 = **5 cm entre deux conteneurs**.
- Selon Y : (50 cm − 7 × 5 cm) ÷ 6 = **2,5 cm entre deux conteneurs**.
- Pas de la grille selon X : **15 cm** (10 cm de conteneur + 5 cm de jeu).
- Pas de la grille selon Y : **7,5 cm** (5 cm de conteneur + 2,5 cm de jeu).
- L’emprise totale des conteneurs est **70 cm × 35 cm**; les espaces intérieurs occupent les **30 cm restants selon X** et les **15 cm restants selon Y**.

Les coordonnées ci-dessus décrivent une hypothèse géométrique, pas encore une validation mécanique. Si une marge aux bords est nécessaire, une autre convention possible consiste à répartir le jeu également entre les conteneurs **et les deux bords** : 3,75 cm selon X et 1,875 cm selon Y. Ce choix modifierait les coordonnées de la grille et doit être arrêté avant la fabrication ou le calibrage final.

## 5. Modèle de coordonnées proposé

- La carte comporte **49 colonnes de pile (X, Y)**.
- Chaque colonne comporte des niveaux numérotés de **1 à 5**, du bas vers le haut.
- Le centre de la position est obtenu depuis le premier centre en ajoutant le pas de grille : 15 cm selon X et 7,5 cm selon Y.
- Le niveau 1 a une hauteur de référence de **0 cm**; avec des conteneurs de 5 cm de haut, les niveaux suivants commencent théoriquement à 5, 10, 15 et 20 cm.
- Un emplacement de niveau supérieur n’est valide que si les niveaux inférieurs de la même pile sont occupés. La position accessible pour un dépôt est le premier niveau libre au-dessus d’une pile continue.

## 6. Points à confirmer sur la maquette

1. Les dimensions utiles exactes de la zone, après retrait des marges, rails et obstacles.
2. La présence ou non de marges de sécurité sur les quatre bords; les calculs principaux ci-dessus supposent qu’il n’y en a pas.
3. Le jeu réel nécessaire entre conteneurs, selon le préhenseur, les tolérances de fabrication et les erreurs de positionnement.
4. La hauteur libre et le jeu vertical nécessaires pour lever ou déposer un conteneur.
5. L’orientation fixe des conteneurs et la façon de référencer leurs coordonnées : centre, coin ou point de prise.
6. La confirmation par capteur ou caméra d’un déplacement avant de valider la nouvelle position dans la base de données.

# Hypothèses de travail — portique à conteneurs

**Statut :** hypothèses initiales à confirmer par les mesures de la maquette et les essais du robot. Les dimensions et positions du fichier JSON sont exprimées en millimètres.

## 1. Espace de travail et zones

- Dimensions hors tout : **100 cm selon X × 50 cm selon Y**.
- Origine de la carte : coin inférieur gauche; X suit la longueur et Y suit la largeur.
- La zone de stockage occupe **80 × 50 cm**, de X = 0 à 800 mm.
- La zone de transport occupe **20 × 50 cm**, de X = 800 à 1 000 mm.
- Les zones se touchent sans recouvrement et couvrent toute la surface de travail.
- La hauteur libre au-dessus de la carte reste à mesurer.

## 2. Conteneurs

- Chaque conteneur mesure **100 × 50 × 50 mm**.
- Il est orienté avec son côté de 100 mm selon X et celui de 50 mm selon Y.
- Une pile de stockage comporte au maximum **5 conteneurs**. Avec des niveaux espacés de 50 mm, son sommet théorique est à 250 mm, hors jeu de prise.
- Le fichier de départ prévoit **60 conteneurs**; leurs identifiants sont uniques.
- Un conteneur est soit sur une position de stockage, soit chargé dans un camion. Un conteneur ne peut être affecté qu'à un seul emplacement à la fois.

## 3. Positions de stockage

- La grille comporte **7 colonnes × 7 rangées**, soit **49 positions au sol** et une capacité théorique de 245 conteneurs.
- Le centre d'une position de colonne `c` et de rangée `r` est : X = 50 + (c − 1) × 116,6667 mm; Y = 25 + (r − 1) × 75 mm, avec `c` et `r` de 1 à 7.
- Selon X, les six intervalles mesurent environ **16,67 mm** : (800 − 7 × 100) ÷ 6.
- Selon Y, les six intervalles mesurent **25 mm** : (500 − 7 × 50) ÷ 6.
- Aucune marge de sécurité n'est réservée aux bords; les empreintes des conteneurs atteignent donc les limites de la zone.
- Les niveaux commencent à 1 au sol. Un niveau supérieur n'est valide que si tous les niveaux inférieurs sont occupés.
- La graine et la répartition aléatoire des piles sont inscrites dans le JSON. L'exemple couvre plusieurs hauteurs de pile, y compris des positions vides.

## 4. Zone de transport et camions

- La zone de transport offre **7 baies fixes**, alignées selon Y.
- L'empreinte hypothétique d'un camion est de **150 × 50 mm** : 150 mm selon X et 50 mm selon Y.
- Le centre en X des baies est à 900 mm. Leurs centres en Y sont répartis régulièrement, avec un jeu et une marge latérale de 18,75 mm.
- Une baie contient au maximum **un camion**; une baie sans camion reste sélectionnable et apparaît comme vide.
- Un camion présent peut transporter **un seul conteneur**. Le conteneur garde son orientation de stockage et repose centré sur le plateau arrière.
- La hauteur de la surface du plateau est provisoirement fixée à **25 mm** pour l'affichage et la simulation. Cette valeur est configurable dans le JSON et doit être mesurée sur le vrai camion.
- L'exemple JSON place quatre camions dans les baies 1, 2, 4 et 6; les baies 3, 5 et 7 sont libres. Les quatre camions démarrent sans chargement.

## 5. Simulation des mouvements

- Le robot ne saisit jamais directement un conteneur masqué. Pour atteindre un conteneur choisi sous d'autres conteneurs, il les déplace du haut vers le bas vers les piles de stockage valides les plus proches, puis prend le conteneur choisi.
- Une destination de stockage doit être une position connue et avoir un niveau disponible sous la limite de cinq.
- Une destination de transport doit être un camion présent et encore vide. Une baie libre ne peut pas recevoir directement un conteneur tant qu'aucun camion n'y est placé.
- La simulation lève chaque conteneur au-dessus des piles puis le déplace vers son niveau de stockage ou le plateau du camion. Le mouvement complet et ses étapes sont enregistrés dans PostgreSQL comme une opération atomique; une erreur de sauvegarde restaure l'état initial de la simulation.
- Les collisions et limites de hauteur restent à valider avec la mécanique réelle.

## 6. Points à confirmer sur la maquette

1. Les dimensions utiles après retrait des marges, rails et obstacles.
2. Les marges et jeux minimaux autour des conteneurs et des camions.
3. Les dimensions réelles du camion, sa cabine, la surface et la hauteur du plateau, ainsi que son orientation d'entrée.
4. La hauteur libre et le dégagement vertical nécessaires à la prise et au transport.
5. Le point de référence robot pour chaque position : centre, coin ou point de prise.
6. La confirmation par capteur ou caméra d'un déplacement avant de valider la nouvelle position dans la base de données.

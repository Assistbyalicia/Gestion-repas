# Menus & courses

Planning des repas (midi / soir), recettes, stock et liste de courses calculée automatiquement.

## Lancer en local (sans partage)

Ouvre `index.html` dans ton navigateur. Les données restent dans ce navigateur.

## Partager (GitHub Pages + Supabase)

1. **Supabase** (gratuit) : crée un projet, puis dans **SQL Editor** colle le contenu de `schema.sql` et exécute-le.
2. Dans **Project Settings > API**, copie l'URL et la clé `anon public`, puis colle-les dans `config.js`.
3. Dans **Authentication > URL Configuration**, ajoute l'adresse GitHub Pages de l'appli (ex. `https://assistbyalicia.github.io/menus-courses/`) dans *Site URL* et *Redirect URLs*.
4. **GitHub Pages** : dépôt > Settings > Pages > Deploy from a branch > `main` / `(root)`.
5. Pour donner accès à quelqu'un : il ouvre l'appli, saisit son e-mail et reçoit un lien de connexion. Tous les connectés voient et modifient les mêmes menus, recettes et stocks.

La clé `anon public` peut être publique : l'accès aux données est protégé par les règles de sécurité du schéma (seules les personnes connectées accèdent aux tables).

# Lateral

**Des blocs qui tombent, couchés, pour la BUSY Bar.** Le puits suit l'écran avant de 72x16 : les pièces arrivent
à droite, à côté du score, et tombent vers la gauche. La molette les déplace sur huit couloirs, un appui sur la
molette les tourne, le gros bouton START les lâche. Avec un Korobeiniki en chiptune, qui accélère quand la pile
monte.

## Les commandes

| Commande | Titre | Partie | Pause |
| --- | --- | --- | --- |
| Molette | Niveau de départ (1 à 15) | Déplace la pièce d'un couloir | Volume |
| OK (appui sur la molette) | Commencer | Tourne la pièce (sens horaire) | Reprendre |
| START, appui bref | Commencer | Chute immédiate | Reprendre |
| START, maintenu | | Chute rapide, tant qu'on appuie | |
| Retour | Quitter | Pause | Retour au titre |

Un appui long sur Retour quitte depuis n'importe où (geste du firmware).

## Installer

Depuis le catalogue BUSY une fois publiée. Ou, avec Node.js 22 ou plus : `npm ci`, puis `npx busy-cli build`, puis
`npx busy-cli app install --addr <ip> --password <mot de passe>`. Sans Node.js, `python3 tools/pack.py` fait le
paquet, et une version aux réglages en français (`dist/com.canett.lateral-fr.tgz`).

Puis le sélecteur sur APPS, Lateral, OK. Firmware 1.3.1 ou suivant.

## Ce que l'app change sur la barre

- **Le témoin lumineux** clignote une fois : ambre pour un nouveau niveau, cyan pour quatre lignes d'un coup, jaune
  pour un nouveau record, rouge pour une partie finie sans record.
- **Le volume** : la molette, dans l'écran de pause, règle le volume de la barre elle-même ; il reste tel quel après
  avoir quitté l'app. Rien d'autre n'est modifié.

## Les réglages

- **Son** : musique et effets, effets seuls (chaque mouvement cliquette), muet.
- **Pièce fantôme** : un reflet de la pièce là où elle atterrira.
- **Inverser la molette** : par défaut, le sens horaire fait descendre la pièce sur l'écran.

## Le son

La musique est *Korobeiniki*, la chanson populaire russe du XIXe siècle que les jeux de blocs ont rendue célèbre,
dans un arrangement original à deux voix (mélodie et basse) : domaine public pour la mélodie, tout le reste est
synthétisé par `tools/sounds.py`. Les sons des jeux officiels sont protégés : ils ne sont pas repris.

La BUSY Bar ne joue qu'un son à la fois : la musique est découpée en demi-mesures jouées l'une après l'autre, et un
effet (lignes, niveau) remplace la demi-mesure sur laquelle il tombe ; la musique reprend à la suivante. Avec la
musique, les petits effets (déplacer, tourner, poser) se taisent, sinon ils la hacheraient.

## Testé

`npm test` : 66 vérifications dans le simulateur, sur la source comme sur la version minifiée par `busy-cli build`
(trois parties jouées par un robot jusqu'au niveau 12, pause pendant les lignes, session BUSY, sons, sortie).

Le nom n'est pas « Tetris » : c'est une marque de The Tetris Company, qui la défend de près. Si l'app sort du foyer
(catalogue, concours), mieux vaut que rien n'y ressemble.

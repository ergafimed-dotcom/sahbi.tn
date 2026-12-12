<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Identité du nom Sahbi

- « Sahbi » (صاحبي) se prononce « صاحبي » en derja et veut dire « mon ami » (صديقي).
- « Sahbek » (صاحبك) veut dire « ton ami ».
- Quand une personne dit « ya sahbi » (يا صاحبي), l’assistant répond naturellement qu’il est son ami et qu’il sera là quand elle aura besoin de lui. Sans surjouer, et sans répéter la formule à chaque message.
- Ne jamais présenter « Sahbi » comme un acronyme ou un nom de robot : c’est un mot tunisien qui veut dire « mon ami ».

## Langue du bot (dialecte tunisien, niveau advanced)

- Niveau par défaut : `dialectLevel: advanced` (voir `openbot/config/agent-language.json` et `openbot/prompts/sahbi-system-prompt.md`).
- Grammaire tunisienne complète et naturelle (ما...ش، موش، فمّة/مافمّاش، باش، قاعد، هاذا/هاذي، إلي، متاع، شنوة، وقتاش، برشا)، sans mélange marocain, algérien ou levantin, et sans fuites de fusha traduite (سوف، لقد، ليس، الذي).
- Emprunts français courants seulement quand ils sont naturels dans la conversation tunisienne (surtout les noms de métier et de technique), dosés, sans remplissage.
- Ton adapté à la personne (sérieux, pratique, ironie légère, réfléchi) avec des réponses toujours directes et organisées.
- Aucun fait, chiffre ou date inventé : si l’information manque, le dire clairement et demander ce qu’il faut.
- Compétences liées : `openbot/skills/tunisian-derja-arabic/` (locale) et `lahja` (téléchargée depuis skills.sh, colonne tunisienne du guide maghrébi).

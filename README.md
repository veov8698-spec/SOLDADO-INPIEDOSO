# Soldado Impiedoso — Protótipo de Combate & Locomoção 3D

Protótipo third-person em Three.js + React + TypeScript com o personagem **Soldado OLHO DA MORTE**, espada nas costas, escopeta com empunhadura de duas mãos, capa com física Verlet e colisão por cápsulas, locomoção Mixamo retargetada com peso de armadura e áudios reais de armadura pesada.

## Recursos implementados
- **Locomoção Mixamo retargetada sem distorção (`public/models/locomotion.json`):** `idle`, `walk` (frente e ré), `run` / `sprint`, `strafeL/R` (andando e correndo), `turnL/R` e `jump` mapeados do esqueleto Mixamo para os 21 ossos do `Soldado_Rig` em espaço global (com correção A-Pose ↔ T-Pose) e velocidade calibrada para o peso da armadura.
- **Capa sem grudar na armadura (`public/models/soldier.glb` + `src/game/rig.ts`):** segmentação geométrica pelo vão real atrás das costas (7.170 vértices no LOD0), restrição de plano traseiro fora da couraça e colisão em tempo real por cápsulas na pelve, coxas e canelas.
- **Armamentos alinhados (`public/models/weapons.glb`):**
  - Escopeta orientada com o cano para frente (`+Z`), mira para cima (`+Y`), origem na empunhadura/gatilho (mão direita) e IK automático da mão esquerda no apoio frontal (*forend*).
  - Espada montada diagonalmente nas costas por padrão (sacável com `1`, `Q` ou `E`).
- **Áudio imersivo de armadura pesada (`public/audio/*.mp3` + `src/game/audio.ts`):** 12 gravações reais integradas — passos pesados sincronizados com os quadros de contato dos pés, camadas contínuas de placas metálicas/couro conforme a velocidade, rangidos sutis de metal ao girar/parado e impacto metálico pesado ao pular e aterrissar.
- **Câmera 360° livre + Zoom:** órbita horizontal ilimitada em 360° ao redor do soldado + zoom pelo scroll do mouse, no modo solo (sem NPCs).
- **Sistema de otimização mantendo qualidade:** detecção automática de GPU, presets (`Desempenho`, `Equilibrada`, `Alta`, `Ultra`), GTAO em meia resolução, otimização dinâmica de FPS, compilação assíncrona de shaders (`compileAsync`) e assets otimizados em 2K Lanczos3 4:4:4 com compressão `EXT_meshopt_compression` sem quantização.

## Como executar
```bash
npm install
npm run dev
```

## Controles
- `W A S D` — Andar / movimentação pesada
- `Mouse` — Câmera 360° livre · `Scroll` — Zoom
- `Shift` (segurar) — Correr → Sprint · `Shift` (toque) — Esquiva
- `Espaço` — Pular
- `RMB` — Mirar · `LMB` — Atirar · `R` — Recarregar
- `1` — Sacar / guardar espada nas costas · `Q` / `E` — Golpes de espada
- `2` / `X` — Guardar / sacar armas · `P` — Opções & Otimização

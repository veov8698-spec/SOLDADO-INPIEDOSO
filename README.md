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

## Refinamento cinematográfico (v2)
- **Locomoção semi-robótica:** sobreposição aditiva de quadril/tronco/coxas com ondas "quase quadradas" suavizadas (permanências mecânicas com transições orgânicas), contra-rotação do tronco, balanço de peso e pulso hidráulico a cada passo.
- **Poeira e faíscas nos passos** (`fx.footDust`, `fx.metalSparks`), discretas e ocasionais.
- **Escopeta presa ao quadril:** suporte soldado ao frame do osso `Hips` (`src/game/armorparts.ts`), com cápsula de colisão para a capa passar por cima da arma.
- **Criatura:** cabeça → tronco → corpo giram em cadeia (molas amortecidas com limites anatômicos); braços com repouso, contrações, alerta gradual e alcance limitado (rotação em cone + extensão máxima de 0,30 m, corpo rígido que preserva o volume); pele com camada úmida localizada (poças, escorridos, rugosidade variável, clearcoat modulado).
- **Áudio da escopeta:** corpo grave abafado, saturação, reverberação de caverna por convolução (IR procedural ~4 s), ecos de paredes e retumbo longo.
- **Cenário:** caverna-templo com tochas (luzes vermelhas animadas), spot vermelho com sombras carmesim, feixe de luz fria, névoa volumétrica em camadas, rio vermelho, oclusão por blobs de contato + GTAO reforçado.
- **Disparo:** clarão com formas/duração aleatórias, jato de chamas em gradiente, brasas, resíduos, fumaça, luz dinâmica e distorção térmica em pós-processamento.
- **Armadura:** ombreiras em camadas, joelheiras, braçadeiras, parafusos, pistões hidráulicos funcionais e shader de desgaste (riscos, sujeira, amassados, desgaste de bordas).
- **Câmera** mais próxima (2,0 m) e mais suave.

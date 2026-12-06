import { useEffect, useRef, useState } from 'react';
import { Game, hud } from './game/game';
import { QUALITY_PRESETS, QualityPreset, SETTINGS } from './game/config';

const keyCls = 'inline-flex min-w-9 justify-center rounded-sm border border-amber-900/50 bg-black/55 px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-amber-200/90';

function Bar({ v, max, color, h = 10, glow }: { v: number; max: number; color: string; h?: number; glow?: string }) {
  return (
    <div className="relative overflow-hidden border border-black/80 bg-black/70" style={{ height: h, clipPath: 'polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%)' }}>
      <div className="h-full transition-[width] duration-100" style={{ width: `${Math.max(0, (v / max) * 100)}%`, background: color, boxShadow: glow }} />
    </div>
  );
}

function Slider({ label, k, min, max, step = 0.05 }: { label: string; k: keyof typeof SETTINGS; min: number; max: number; step?: number }) {
  const [v, setV] = useState(SETTINGS[k] as number);
  return (
    <label className="flex items-center justify-between gap-4 text-xs text-stone-300">
      <span className="w-40 uppercase tracking-wider">{label}</span>
      <input type="range" min={min} max={max} step={step} value={v} className="h-1 flex-1 accent-amber-500"
        onChange={(e) => { const n = parseFloat(e.target.value); setV(n); (SETTINGS as any)[k] = n; }} />
      <span className="w-10 text-right tabular-nums text-amber-300">{v.toFixed(2)}</span>
    </label>
  );
}
function Toggle({ label, k, tick }: { label: string; k: keyof typeof SETTINGS; tick?: number }) {
  const [v, setV] = useState(SETTINGS[k] as boolean);
  useEffect(() => { setV(SETTINGS[k] as boolean); }, [k, tick]);
  return (
    <label className="flex cursor-pointer items-center justify-between text-xs uppercase tracking-wider text-stone-300">
      <span>{label}</span>
      <input type="checkbox" checked={v} className="h-4 w-4 accent-amber-500" onChange={(e) => { setV(e.target.checked); (SETTINGS as any)[k] = e.target.checked; }} />
    </label>
  );
}

function Minimap({ s }: { s: typeof hud }) {
  const R = 78;
  return (
    <div className="relative rounded-full border border-stone-500/50 bg-black/55" style={{ width: R * 2, height: R * 2, boxShadow: '0 0 0 3px rgba(20,18,16,.8), inset 0 0 30px rgba(0,0,0,.8)' }}>
      <div className="absolute inset-0 rounded-full opacity-30" style={{ background: 'repeating-radial-gradient(circle at 50% 50%, transparent 0 25px, rgba(180,150,110,.5) 26px 27px)' }} />
      {s.enemies.map((e, i) => {
        const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
        // rotate world offset into camera-up frame; forward(sin,cos), left(cos,-sin)
        const fwd = e.x * Math.sin(s.yaw) + e.z * Math.cos(s.yaw), left = e.x * cy - e.z * sy;
        const sc = R / 34; let x = -left * sc, y = -fwd * sc; const l = Math.hypot(x, y); if (l > R - 6) { x *= (R - 6) / l; y *= (R - 6) / l; }
        return <div key={i} className="absolute h-2 w-2 rounded-full" style={{ left: R + x - 4, top: R + y - 4, background: e.alive ? '#ef3b2d' : '#4a2a26', boxShadow: e.alive ? '0 0 8px #ff2a1a' : 'none' }} />;
      })}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: 0, height: 0, borderLeft: '6px solid transparent', borderRight: '6px solid transparent', borderBottom: '14px solid #e9e2d4' }} />
    </div>
  );
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [load, setLoad] = useState({ p: 0, label: 'Inicializando' });
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [err, setErr] = useState('');
  const [, force] = useState(0);
  const [showCfg, setShowCfg] = useState(false);
  const [quality, setQuality] = useState<QualityPreset>(SETTINGS.quality);
  const [cfgTick, setCfgTick] = useState(0);
  const dbg = typeof location !== 'undefined' && location.search.includes('dbg');

  useEffect(() => {
    let cancelled = false;
    let g: Game | null = null;
    // Defer 1 microtask so React StrictMode's synthetic mount/unmount never spawns 2 WebGLRenderers or 2x downloads
    Promise.resolve().then(() => {
      if (cancelled || !canvasRef.current) return;
      g = new Game(canvasRef.current);
      g.input.onUnlockByUser = () => { if (!cancelled) { g?.pause(); setPaused(true); } };
      gameRef.current = g; (window as any).__game = g;
      g.init((p, label) => { if (!cancelled) setLoad({ p, label }); })
        .then(() => {
          if (cancelled || !g) return;
          setQuality(SETTINGS.quality);
          setCfgTick((t) => t + 1);
          setReady(true);
          if (dbg) { setStarted(true); setPaused(false); g.start(); }
        })
        .catch((e) => {
          if (cancelled || e?.name === 'AbortError') return;
          console.error(e); setErr(String(e?.message || e));
        });
    });
    const id = setInterval(() => force((x) => x + 1), 100);
    return () => {
      cancelled = true;
      clearInterval(id);
      if (g) { g.dispose(); if (gameRef.current === g) gameRef.current = null; }
    };
  }, []);

  const pickQuality = (q: QualityPreset) => {
    setQuality(q);
    gameRef.current?.applyQuality(q, true);
    setCfgTick((t) => t + 1);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code === 'KeyP' || e.code === 'Tab') {
        e.preventDefault();
        setShowCfg((prev) => {
          const next = !prev;
          if (next) gameRef.current?.pause();
          else if (started) { setPaused(false); gameRef.current?.start(); }
          return next;
        });
      } else if (e.code === 'Escape' && started) {
        setPaused((prev) => {
          const next = !prev;
          if (next) gameRef.current?.pause();
          else { setShowCfg(false); gameRef.current?.start(); }
          return next;
        });
      }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [started]);

  const s = hud;
  const enter = () => { setStarted(true); setPaused(false); setShowCfg(false); gameRef.current?.start(); };
  const spreadR = Math.round((27 - s.aimK * 12) + s.recoil * 18 + (s.sprinting ? 14 : s.running ? 6 : 0));
  const sightCol = s.onTarget ? '#ff4b3a' : s.recoil > 0.25 ? '#ffb048' : 'rgba(242,232,212,0.92)';
  const ringCirc = 2 * Math.PI * spreadR;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black text-stone-200 select-none" style={{ cursor: started && !paused && !showCfg && s.locked ? 'none' : 'default', fontFamily: '"Cinzel", "Trajan Pro", Georgia, serif' }}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" onClick={() => { if (started && paused) enter(); }} />

      {ready && started && !paused && !showCfg && (
        <>
          {/* top-left vitals */}
          <div className="pointer-events-none absolute left-8 top-6 flex items-start gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-stone-500/70 bg-gradient-to-b from-stone-800 to-black text-2xl text-amber-500/80" style={{ boxShadow: '0 0 14px rgba(0,0,0,.9), inset 0 0 12px rgba(255,160,40,.15)' }}>☠</div>
            <div className="mt-1 w-[430px] space-y-1.5">
              <Bar v={s.hp} max={s.hpMax} h={13} color="linear-gradient(#e0392b,#8c1710)" glow="0 0 10px rgba(255,40,20,.45)" />
              <Bar v={s.reloading ? 0 : 100} max={100} h={4} color="#2d4d63" />
              <div className="w-[330px]"><Bar v={s.stam} max={100} h={9} color="linear-gradient(#e0a233,#a8661a)" /></div>
            </div>
          </div>
          {/* controls legend */}
          <div className="pointer-events-none absolute left-8 top-40 space-y-1.5 text-[12px] text-stone-300/90">
            {[['Mouse', 'Câmera 360°'], ['Scroll', 'Zoom'], ['RMB', 'Mirar'], ['LMB', 'Atirar'], ['1 / Q / E', 'Espada (costas) / Golpes'], ['Space', 'Pular'], ['Shift', 'Correr / (toque) Esquivar'], ['R', 'Recarregar'], ['2 / X', 'Guardar/sacar armas'], ['P', 'Opções']].map(([k, v]) => (
              <div key={k} className="flex items-center gap-2"><span className={keyCls}>{k}</span><span className="tracking-wide">{v}</span></div>
            ))}
          </div>
          {/* minimap + objective */}
          <div className="pointer-events-none absolute right-10 top-8 flex flex-col items-end gap-4">
            <Minimap s={s} />
            <div className="w-72 border-b border-stone-600/50 pb-1 text-right">
              <div className="text-sm uppercase tracking-[0.18em] text-stone-200">Campo de Testes</div>
              <div className="mt-1 text-xs text-stone-300"><span className="mr-2 text-amber-500">◆</span>Soldado Impiedoso — Modo Solo</div>
            </div>
          </div>
          {/* tactical shotgun reticle */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <svg width="136" height="136" viewBox="-68 -68 136 136" className="overflow-visible" style={{ filter: 'drop-shadow(0 0 3px rgba(0,0,0,0.95))' }}>
              {/* 4 segmented tactical shotgun spread arcs */}
              {[0, 90, 180, 270].map((deg) => (
                <circle key={deg} r={spreadR} cx={0} cy={0} fill="none" stroke={sightCol} strokeWidth={s.aimK > 0.4 ? 2 : 1.6}
                  strokeDasharray={`${ringCirc * 0.14} ${ringCirc}`}
                  strokeDashoffset={0}
                  transform={`rotate(${deg + 20})`}
                  opacity={0.82}
                />
              ))}
              {/* 4 outer tactical range ticks */}
              {[[0, -1], [0, 1], [-1, 0], [1, 0]].map(([x, y], i) => (
                <line key={i}
                  x1={x * (spreadR + 3)} y1={y * (spreadR + 3)}
                  x2={x * (spreadR + (s.aimK > 0.4 ? 11 : 8))} y2={y * (spreadR + (s.aimK > 0.4 ? 11 : 8))}
                  stroke={sightCol} strokeWidth={1.8} strokeLinecap="square"
                />
              ))}
              {/* Tactical ADS tightening brackets [ ] */}
              {s.aimK > 0.08 && (
                <g opacity={s.aimK * 0.85} stroke="#f5a742" strokeWidth={1.5} fill="none">
                  <path d={`M ${-spreadR - 14} -9 L ${-spreadR - 19} -9 L ${-spreadR - 19} 9 L ${-spreadR - 14} 9`} />
                  <path d={`M ${spreadR + 14} -9 L ${spreadR + 19} -9 L ${spreadR + 19} 9 L ${spreadR + 14} 9`} />
                </g>
              )}
              {/* Reload progress ring */}
              {s.reloading && (
                <circle r={spreadR + 7} cx={0} cy={0} fill="none" stroke="#f5a742" strokeWidth={2.2}
                  strokeDasharray={`${2 * Math.PI * (spreadR + 7) * s.reloadPct} ${2 * Math.PI * (spreadR + 7)}`}
                  transform="rotate(-90)"
                />
              )}
              {/* Precision glowing center dot */}
              <circle cx={0} cy={0} r={s.aimK > 0.5 ? 2.4 : 2.0} fill={s.aimK > 0.4 ? '#ffb84d' : sightCol} />
            </svg>
          </div>
          {/* hotbar */}
          <div className="pointer-events-none absolute bottom-8 left-8 flex items-end gap-2">
            {[{ n: 'Espada', i: '🗡', on: s.swordOut, c: '' }, { n: 'Escopeta', i: '🔫', on: s.gunOut, c: String(s.ammo) }, { n: 'Frasco', i: '⚗', on: false, c: '3' }].map((w, i) => (
              <div key={i} className={`relative flex h-20 w-20 items-center justify-center border bg-black/60 text-3xl ${w.on ? 'border-amber-500/80' : 'border-stone-600/60 opacity-70'}`} style={{ boxShadow: w.on ? '0 0 12px rgba(255,170,50,.3)' : 'none' }}>
                <span className="opacity-90">{w.i}</span><span className="absolute bottom-0.5 right-1.5 text-sm text-stone-100">{w.c}</span>
              </div>
            ))}
          </div>
          {/* ammo */}
          <div className="pointer-events-none absolute bottom-8 right-10 flex items-center gap-4 border border-stone-600/50 bg-black/55 px-5 py-3">
            <div className="flex gap-1">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-7 w-2 rounded-sm" style={{ background: i < s.ammo ? 'linear-gradient(#e9b24b,#a8501a)' : '#2a2522' }} />)}</div>
            <div className="text-4xl tabular-nums tracking-wide text-stone-100">{s.ammo}<span className="ml-1 text-xl text-stone-400">/ {s.reserve}</span></div>
          </div>
          {s.attack && <div className="pointer-events-none absolute bottom-40 left-1/2 -translate-x-1/2 text-sm uppercase tracking-[0.3em] text-amber-300/80">{s.attack}</div>}
          {s.msg && <div className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 text-lg uppercase tracking-[0.25em] text-amber-200/90" style={{ textShadow: '0 0 12px rgba(255,150,40,.5)' }}>{s.msg}</div>}
          {s.dead && <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/55 text-6xl uppercase tracking-[0.4em] text-red-700" style={{ textShadow: '0 0 30px rgba(180,0,0,.7)' }}>Você Morreu</div>}
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] tracking-widest text-stone-500">{s.fps} FPS · {(s.tris / 1000).toFixed(0)}K tris · {s.drawCalls} draw calls · LOD{s.lod} · {s.qualityLabel} ({s.renderPct}%)</div>
        </>
      )}

      {/* loading / start / pause */}
      {(!ready || !started || paused || showCfg) && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 backdrop-blur-[2px]">
          <div className="w-[min(640px,92vw)] border border-stone-600/50 bg-gradient-to-b from-stone-900/95 to-black/95 p-8" style={{ boxShadow: '0 0 60px rgba(0,0,0,.9)' }}>
            <div className="text-center">
              <div className="text-xs uppercase tracking-[0.5em] text-amber-600/80">Protótipo de combate</div>
              <h1 className="mt-2 text-3xl font-bold uppercase tracking-[0.2em] text-stone-100 md:text-4xl">Destruidor de Aberrações</h1>
              <div className="mx-auto mt-3 h-px w-40 bg-gradient-to-r from-transparent via-amber-600 to-transparent" />
            </div>
            {err ? <div className="mt-6 text-center text-sm text-red-400">{err}</div> : !ready ? (
              <div className="mt-8">
                <div className="mb-2 flex items-center justify-between text-xs uppercase tracking-widest text-stone-400">
                  <span>{load.label}…</span>
                  <span className="tabular-nums text-amber-300">{Math.round(load.p * 100)}%</span>
                </div>
                <Bar v={load.p * 100} max={100} h={8} color="linear-gradient(#e0a233,#a8661a)" />
              </div>
            ) : (
              <>
                {!showCfg && (
                  <div className="mt-6 grid grid-cols-2 gap-x-8 gap-y-1.5 text-[12px] text-stone-300">
                    {[['W A S D', 'Andar livre 360° (frente/lados/ré)'], ['Mouse / Arrastar', 'Câmera 360° livre'], ['Scroll / Setas', 'Zoom / Girar câmera'], ['Shift (segurar)', 'Correr → Sprint'], ['Shift (toque)', 'Esquiva'], ['Espaço', 'Pular'], ['RMB / LMB', 'Mirar / Atirar (1 mão)'], ['1', 'Sacar / guardar espada nas costas'], ['Q / E', 'Combo / golpe pesado'], ['R', 'Recarregar escopeta'], ['X · 2', 'Guardar / sacar armas'], ['P / Esc', 'Opções / Pausar']].map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between gap-2 border-b border-stone-800 py-0.5"><span className="text-amber-200/90">{k}</span><span className="text-stone-400">{v}</span></div>
                    ))}
                  </div>
                )}
                <div className="mt-5 space-y-2.5 border-t border-stone-800 pt-4">
                  <div className="text-[11px] uppercase tracking-[0.3em] text-stone-500">Opções &amp; Otimização</div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs uppercase tracking-wider text-stone-300">Qualidade</span>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['low', 'medium', 'high', 'ultra'] as QualityPreset[]).map((q) => (
                        <button key={q} onClick={() => pickQuality(q)} className={`border px-2.5 py-1 text-[11px] uppercase tracking-wider transition ${quality === q ? 'border-amber-500 bg-amber-900/40 text-amber-200' : 'border-stone-700 bg-black/40 text-stone-400 hover:border-stone-500'}`}>
                          {QUALITY_PRESETS[q].label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Slider label="Sensibilidade" k="sensitivity" min={0.2} max={3} />
                  <Slider label="Motion blur" k="motionBlur" min={0} max={1.5} />
                  <Slider label="Efeito de FOV" k="fovEffect" min={0} max={1.5} />
                  <Slider label="Tremor de câmera" k="shake" min={0} max={2} />
                  <Slider label="Volume" k="volume" min={0} max={1} />
                  <div className="grid grid-cols-2 gap-x-8 gap-y-2 pt-1">
                    <Toggle label="Otimização automática" k="autoOptimize" tick={cfgTick} />
                    <Toggle label="Oclusão ambiente (AO)" k="ao" tick={cfgTick} />
                    <Toggle label="Bloom" k="bloom" tick={cfgTick} />
                    <Toggle label="Sombras" k="shadows" tick={cfgTick} />
                    <Toggle label="Inverter Y" k="invertY" tick={cfgTick} />
                  </div>
                </div>
                <button onClick={enter} className="mt-6 w-full border border-amber-700/70 bg-amber-900/20 py-3 text-sm font-semibold uppercase tracking-[0.35em] text-amber-200 transition hover:bg-amber-800/40">
                  {started ? 'Continuar' : 'Clique para entrar'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {/* hurt vignette */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at center, transparent 55%, rgba(120,0,0,.55) 100%)', opacity: s.hurt }} />
    </div>
  );
}

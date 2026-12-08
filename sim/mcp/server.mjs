#!/usr/bin/env node
// MCP stdio server for the CathVision wire-navigation simulator.
// Lets an agent (e.g. Claude) steer the wire from synthetic fluoro frames and readouts.
// Research and education use only. Synthetic anatomy, not patient data.
//
// Claude Desktop / Claude Code config:
//   { "mcpServers": { "wire-lab": { "command": "node", "args": ["/path/to/CathVision-3D-Claude/sim/mcp/server.mjs"] } } }
import readline from 'node:readline';
import { WireEnv, TARGETS, bestView, viewName, replay, SIM_VERSION } from '../core/sim.js';
import { renderFluoro, toPNG } from '../core/fluoro2d.js';

const env = new WireEnv();
env.reset({ target: 'mid LAD' });
let contrastLeft = 0;

const TOOLS = [
  { name: 'list_targets', description: 'List navigation targets (coronary segments and the TAVR LV apex task).', inputSchema: { type: 'object', properties: {} } },
  { name: 'reset', description: 'Start a new episode. Coronary targets start with the wire at the engaged ostium; "LV apex" starts in the descending aorta and must cross the aortic valve.',
    inputSchema: { type: 'object', properties: { target: { type: 'string' }, view: { type: 'string', description: 'C-arm view, e.g. "RAO 30 CRA 25"' }, seed: { type: 'integer' }, hints: { type: 'boolean', description: 'false hides roadmap hints (leads_to_target, orifice offset)' } }, required: ['target'] } },
  { name: 'step', description: 'Act on the wire. insertion in [-1,1] (1 = push one step: 3 mm coronary, 6 mm aorta), twist in [-1,1] (1 = 30 deg clockwise). repeat applies the same action up to 10 times.',
    inputSchema: { type: 'object', properties: { insertion: { type: 'number' }, twist: { type: 'number' }, repeat: { type: 'integer', minimum: 1, maximum: 10 } } } },
  { name: 'observe', description: 'Current readouts: tip location, distance to target, fork ahead, tip clock on screen, valve state.', inputSchema: { type: 'object', properties: {} } },
  { name: 'set_view', description: 'Move the C-arm, e.g. "LAO 45 CAU 30".', inputSchema: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] } },
  { name: 'best_view', description: 'Search C-arm angles for least foreshortening and overlap of the target segment.', inputSchema: { type: 'object', properties: {} } },
  { name: 'fluoro_frame', description: 'Render a synthetic fluoroscopy frame (PNG) at the current C-arm view. inject=true opacifies the engaged vessels for this and the next two frames.',
    inputSchema: { type: 'object', properties: { inject: { type: 'boolean' }, roadmap: { type: 'number', minimum: 0, maximum: 1 }, size: { type: 'integer', minimum: 128, maximum: 512 } } } },
  { name: 'get_run', description: 'The recorded run so far (actions, outcome, fingerprint) for replay.', inputSchema: { type: 'object', properties: {} } },
  { name: 'replay_check', description: 'Re-run a saved run and confirm the fingerprint matches.', inputSchema: { type: 'object', properties: { run: { type: 'object' } }, required: ['run'] } },
];

const text = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 1) }] });

async function call(name, args = {}) {
  switch (name) {
    case 'list_targets': return text(Object.entries(TARGETS).map(([k, v]) => ({ target: k, mode: v.mode })));
    case 'reset': return text(env.reset({ target: args.target, view: args.view, seed: args.seed, hints: args.hints }));
    case 'step': {
      const n = Math.max(1, Math.min(10, args.repeat || 1)); let o;
      for (let i = 0; i < n; i++) { o = env.step([args.insertion || 0, args.twist || 0]); if (contrastLeft) contrastLeft--; if (o.reached || o.blocked) break; }
      return text(o);
    }
    case 'observe': return text(env.observe());
    case 'set_view': return text({ view: env.setView(args.view), observation: env.observe() });
    case 'best_view': {
      if (env.mode === 'tavr') return text({ coplanar: 'AP CAU 10', cusp_overlap: 'RAO 20 CAU 25' });
      const T = env.T; const r = bestView(env.anat, T.seg, env.iso, [Math.max(0, T.frac - 0.35), Math.min(1, T.frac + 0.15)]);
      return text({ best: viewName(r.best), foreshortening_pct: Math.round(r.best.foreshortening * 100), overlap_pct: Math.round(r.best.overlap * 100) });
    }
    case 'fluoro_frame': {
      if (args.inject) contrastLeft = 3;
      const f = renderFluoro(env, { contrast: contrastLeft ? 1 : 0, roadmap: args.roadmap ?? 0, size: args.size || 256 });
      const png = await toPNG(f);
      const o = env.observe();
      return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: `${o.view} · step ${o.step} · ${f.fov} mm field` }] };
    }
    case 'get_run': return text(env.getRun());
    case 'replay_check': { const r = replay(args.run); return text({ ok: r.ok, fingerprint: r.run.fingerprint }); }
    default: throw new Error(`unknown tool ${name}`);
  }
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'cathvision-wire-lab', version: SIM_VERSION } } });
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') return send({ jsonrpc: '2.0', id, result: await call(params.name, params.arguments) });
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } });
  } catch (err) {
    send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(err.message || err) }], isError: true } });
  }
});

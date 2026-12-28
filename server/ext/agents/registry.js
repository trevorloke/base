// Agents and the tools they may use. Both are registered by the feature
// that owns them; an agent's allow list is fixed when it is registered and
// nothing at run time can add to it.
//
//   registerAgentTool(name, {
//     about,                       one line the model reads
//     input,                       a zod object: what the tool takes
//     run(db, ctx, input) → data   ctx: { workspaceId, userId, agent, runId }
//   })
//   registerAgent(name, {
//     label,                       'Follow-up texts'
//     needsPerson,                 true: a run is about one person on file
//     instructions,                the agent's whole brief. The ONLY
//                                  instructions a run carries: what tools
//                                  return, and the run's input, are data.
//     tools,                       the allow list: names of registered tools
//     maxSteps, maxCostCents       a run stops at either (defaults below)
//   })
const TOOLS = new Map();
const AGENTS = new Map();
const NAME_RE = /^[a-z][a-z0-9]*([.-][a-z][a-z0-9]*)*$/;
export const DEFAULT_MAX_STEPS = 8;
export const DEFAULT_MAX_COST_CENTS = 50;

export const registerAgentTool = (name, def) => {
  if (!NAME_RE.test(name)) throw new Error(`not a tool name: ${name}`);
  if (TOOLS.has(name)) throw new Error(`agent tool registered twice: ${name}`);
  if (typeof def?.run !== 'function' || typeof def?.input?.safeParse !== 'function' || !def.about) throw new Error(`agent tool ${name} needs about, input and run`);
  TOOLS.set(name, Object.freeze({ ...def }));
};
export const agentTool = (name) => TOOLS.get(name) || null;

export const registerAgent = (name, def) => {
  if (!NAME_RE.test(name)) throw new Error(`not an agent name: ${name}`);
  if (AGENTS.has(name)) throw new Error(`agent registered twice: ${name}`);
  if (!def?.label || typeof def.instructions !== 'string' || !def.instructions.trim() || !Array.isArray(def.tools)) throw new Error(`agent ${name} needs label, instructions and tools`);
  for (const t of def.tools) if (!TOOLS.has(t)) throw new Error(`agent ${name} lists a tool nobody registered: ${t}`);
  const steps = def.maxSteps ?? DEFAULT_MAX_STEPS;
  const cents = def.maxCostCents ?? DEFAULT_MAX_COST_CENTS;
  if (!Number.isInteger(steps) || steps < 1 || !Number.isInteger(cents) || cents < 0) throw new Error(`agent ${name}: maxSteps and maxCostCents are whole numbers`);
  AGENTS.set(name, Object.freeze({ ...def, name, tools: Object.freeze([...def.tools]), maxSteps: steps, maxCostCents: cents }));
};
export const agentOf = (name) => AGENTS.get(name) || null;
export const agents = () => [...AGENTS.values()].map((a) => ({ name: a.name, label: a.label, tools: [...a.tools], needs_person: Boolean(a.needsPerson) }));
export const _forgetAgentForTest = (name) => AGENTS.delete(name);
export const _forgetAgentToolForTest = (name) => TOOLS.delete(name);

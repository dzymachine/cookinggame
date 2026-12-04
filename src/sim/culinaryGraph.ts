// Pure TypeScript module (zero npm imports) defining the canonical Culinary
// Form & Dish Transform DAG schema, topological cycle validator, and rule helpers.

export type GraphVesselType = 'pan' | 'pot' | 'baking_dish';

export type AbsorbTag =
  | 'aromatic'
  | 'fat'
  | 'seasoning'
  | 'protein'
  | 'base'
  | 'liquid'
  | '*';

export type GraphNodeKind = 'form' | 'composite';

export interface FormNode {
  id: string;
  defId: string;
  form: string;
  label: string;
  kind: GraphNodeKind;
  isInitial?: boolean;
  whiskable?: boolean;
  position?: { x: number; y: number };
}

export type FormEdgeTrigger = 'stir' | 'cook';

export interface FormEdge {
  id: string;
  defId: string;
  fromForm: string;
  toForm: string;
  trigger: FormEdgeTrigger;
  minWhiskProgress?: number;
  maxCookProgress?: number;
  minCookProgress?: number;
  label?: string;
}

export type StirConditionMode = 'recent_stir' | 'undisturbed' | 'any';

export interface StirCondition {
  mode: StirConditionMode;
  maxTimeSinceStirSec?: number;
  minTimeSinceStirSec?: number;
  minStirCount?: number;
}

export interface RequiredIngredientSpec {
  defId: string;
  form?: string;
  minCount?: number;
}

export type DishTransformMode = 'in_place' | 'composite';

export interface DishTransformRule {
  id: string;
  label: string;
  priority: number;
  vesselTypes: GraphVesselType[];
  required: RequiredIngredientSpec[];
  absorbTags: AbsorbTag[];
  excludeIds: string[];
  minCookProgress: number;
  stirCondition: StirCondition;
  resultDefId?: string;
  resultForm: string;
  mode?: DishTransformMode;
  scoreBonus: number;
  chefNote: string;
  edgeLabel?: string;
}

export interface CulinaryGraph {
  version: number;
  nodes: FormNode[];
  formEdges: FormEdge[];
  dishTransformRules: DishTransformRule[];
}

export interface CulinaryGraphValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_VESSEL_TYPES = new Set<string>(['pan', 'pot', 'baking_dish']);
const VALID_NODE_KINDS = new Set<string>(['form', 'composite']);
const VALID_TRIGGERS = new Set<string>(['stir', 'cook']);
const VALID_STIR_MODES = new Set<string>(['recent_stir', 'undisturbed', 'any']);
const VALID_ABSORB_TAGS = new Set<string>([
  'aromatic',
  'fat',
  'seasoning',
  'protein',
  'base',
  'liquid',
  '*',
]);

export function nodeKey(defId: string, form: string): string {
  return `${defId}:${form}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function findAllCycles(
  nodeKeys: string[],
  adjacency: Map<string, Set<string>>
): string[][] {
  // 0 = unvisited, 1 = on current DFS stack, 2 = completely explored
  const color = new Map<string, number>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seenCycleSigs = new Set<string>();

  function dfs(u: string): void {
    color.set(u, 1);
    stack.push(u);

    const neighbors = adjacency.get(u);
    if (neighbors) {
      for (const v of neighbors) {
        const state = color.get(v) ?? 0;
        if (state === 1) {
          const startIdx = stack.indexOf(v);
          if (startIdx >= 0) {
            const cyclePath = [...stack.slice(startIdx), v];
            const minNode = cyclePath
              .slice(0, -1)
              .reduce((a, b) => (a < b ? a : b));
            const minIdx = cyclePath.indexOf(minNode);
            const rotated = [
              ...cyclePath.slice(minIdx, -1),
              ...cyclePath.slice(0, minIdx),
              minNode,
            ];
            const sig = rotated.join('->');
            if (!seenCycleSigs.has(sig)) {
              seenCycleSigs.add(sig);
              cycles.push(cyclePath);
            }
          }
        } else if (state === 0) {
          dfs(v);
        }
      }
    }

    stack.pop();
    color.set(u, 2);
  }

  for (const key of nodeKeys) {
    if ((color.get(key) ?? 0) === 0) {
      dfs(key);
    }
  }

  return cycles;
}

/**
 * Computes a topological ordering of all node keys (`defId:form`) using Kahn's
 * algorithm over both `formEdges` and `dishTransformRules`. Returns `null` if a
 * cycle exists.
 */
export function getTopologicalOrder(graph: CulinaryGraph): string[] | null {
  const keys: string[] = [];
  const keySet = new Set<string>();
  const adjacency = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const node of graph.nodes) {
    const key = nodeKey(node.defId, node.form);
    if (!keySet.has(key)) {
      keySet.add(key);
      keys.push(key);
      adjacency.set(key, new Set());
      inDegree.set(key, 0);
    }
  }

  const addDirectedEdge = (from: string, to: string) => {
    if (!keySet.has(from) || !keySet.has(to)) return;
    const targets = adjacency.get(from)!;
    if (!targets.has(to)) {
      targets.add(to);
      inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
    }
  };

  for (const edge of graph.formEdges) {
    addDirectedEdge(
      nodeKey(edge.defId, edge.fromForm),
      nodeKey(edge.defId, edge.toForm)
    );
  }

  for (const rule of graph.dishTransformRules) {
    const resDefId = rule.resultDefId || rule.required[0]?.defId;
    if (!resDefId || !rule.resultForm) continue;
    const to = nodeKey(resDefId, rule.resultForm);
    for (const req of rule.required) {
      if (req.form) {
        addDirectedEdge(nodeKey(req.defId, req.form), to);
      } else {
        const initialNodes = graph.nodes.filter(
          (n) => n.defId === req.defId && n.isInitial
        );
        for (const n of initialNodes) {
          addDirectedEdge(nodeKey(n.defId, n.form), to);
        }
      }
    }
  }

  const queue: string[] = [];
  for (const key of keys) {
    if ((inDegree.get(key) ?? 0) === 0) {
      queue.push(key);
    }
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const next of adjacency.get(cur) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
      }
    }
  }

  return order.length === keys.length ? order : null;
}

/**
 * Validates structural integrity, references, priorities, and strict
 * irreversibility (zero cycles via topological sort + DFS cycle extraction).
 */
export function validateCulinaryGraph(
  graph: unknown
): CulinaryGraphValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(graph)) {
    return { valid: false, errors: ['Culinary graph must be a JSON object.'] };
  }

  if (!Array.isArray(graph.nodes)) {
    errors.push('Graph must define a "nodes" array.');
  }
  if (!Array.isArray(graph.formEdges)) {
    errors.push('Graph must define a "formEdges" array.');
  }
  if (!Array.isArray(graph.dishTransformRules)) {
    errors.push('Graph must define a "dishTransformRules" array.');
  }
  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const nodes = graph.nodes as unknown[];
  const formEdges = graph.formEdges as unknown[];
  const dishTransformRules = graph.dishTransformRules as unknown[];

  const seenNodeIds = new Set<string>();
  const nodesByKey = new Map<string, FormNode>();
  const orderedKeys: string[] = [];

  nodes.forEach((rawNode, idx) => {
    if (!isPlainObject(rawNode)) {
      errors.push(`Node at index ${idx} must be an object.`);
      return;
    }
    const id = rawNode.id;
    const defId = rawNode.defId;
    const form = rawNode.form;
    const label = rawNode.label;
    const kind = rawNode.kind;

    if (!isNonEmptyString(id)) {
      errors.push(`Node at index ${idx} is missing a non-empty "id".`);
    } else if (seenNodeIds.has(id)) {
      errors.push(`Duplicate node id "${id}".`);
    } else {
      seenNodeIds.add(id);
    }

    if (!isNonEmptyString(defId)) {
      errors.push(`Node "${String(id ?? idx)}" is missing "defId".`);
    }
    if (!isNonEmptyString(form)) {
      errors.push(`Node "${String(id ?? idx)}" is missing "form".`);
    }
    if (!isNonEmptyString(label)) {
      errors.push(`Node "${String(id ?? idx)}" is missing "label".`);
    }
    if (typeof kind !== 'string' || !VALID_NODE_KINDS.has(kind)) {
      errors.push(
        `Node "${String(id ?? idx)}" has invalid kind "${String(kind)}" (expected "form" or "composite").`
      );
    }

    if (isNonEmptyString(defId) && isNonEmptyString(form)) {
      const key = nodeKey(defId, form);
      if (nodesByKey.has(key)) {
        errors.push(`Duplicate form node "${key}".`);
      } else {
        const typedNode: FormNode = {
          id: isNonEmptyString(id) ? id : key,
          defId,
          form,
          label: isNonEmptyString(label) ? label : form,
          kind: kind === 'composite' ? 'composite' : 'form',
          isInitial: Boolean(rawNode.isInitial),
          whiskable:
            rawNode.whiskable === undefined
              ? undefined
              : Boolean(rawNode.whiskable),
        };
        nodesByKey.set(key, typedNode);
        orderedKeys.push(key);
      }
    }
  });

  const adjacency = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();
  for (const key of orderedKeys) {
    adjacency.set(key, new Set());
    inDegree.set(key, 0);
  }

  const addGraphEdge = (from: string, to: string, edgeLabel: string) => {
    if (from === to) {
      errors.push(`Self-loop detected on ${edgeLabel} (${from} -> ${to}).`);
      return;
    }
    if (!nodesByKey.has(from) || !nodesByKey.has(to)) return;
    const neighbors = adjacency.get(from)!;
    if (!neighbors.has(to)) {
      neighbors.add(to);
      inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
    }
  };

  const seenEdgeIds = new Set<string>();
  formEdges.forEach((rawEdge, idx) => {
    if (!isPlainObject(rawEdge)) {
      errors.push(`Form edge at index ${idx} must be an object.`);
      return;
    }
    const id = rawEdge.id;
    const defId = rawEdge.defId;
    const fromForm = rawEdge.fromForm;
    const toForm = rawEdge.toForm;
    const trigger = rawEdge.trigger;

    if (!isNonEmptyString(id)) {
      errors.push(`Form edge at index ${idx} is missing a non-empty "id".`);
    } else if (seenEdgeIds.has(id)) {
      errors.push(`Duplicate form edge id "${id}".`);
    } else {
      seenEdgeIds.add(id);
    }

    const edgeRef = isNonEmptyString(id) ? id : `#${idx}`;

    if (!isNonEmptyString(defId)) {
      errors.push(`Form edge "${edgeRef}" is missing "defId".`);
    }
    if (!isNonEmptyString(fromForm)) {
      errors.push(`Form edge "${edgeRef}" is missing "fromForm".`);
    }
    if (!isNonEmptyString(toForm)) {
      errors.push(`Form edge "${edgeRef}" is missing "toForm".`);
    }
    if (typeof trigger !== 'string' || !VALID_TRIGGERS.has(trigger)) {
      errors.push(
        `Form edge "${edgeRef}" has invalid trigger "${String(trigger)}" (expected "stir" or "cook").`
      );
    }

    if (rawEdge.minWhiskProgress !== undefined) {
      if (
        typeof rawEdge.minWhiskProgress !== 'number' ||
        !Number.isFinite(rawEdge.minWhiskProgress) ||
        rawEdge.minWhiskProgress < 0 ||
        rawEdge.minWhiskProgress > 1
      ) {
        errors.push(
          `Form edge "${edgeRef}" has invalid minWhiskProgress (${String(rawEdge.minWhiskProgress)}); expected 0..1.`
        );
      }
    } else if (trigger === 'stir') {
      errors.push(
        `Form edge "${edgeRef}" with trigger "stir" must specify minWhiskProgress.`
      );
    }

    if (rawEdge.maxCookProgress !== undefined) {
      if (
        typeof rawEdge.maxCookProgress !== 'number' ||
        !Number.isFinite(rawEdge.maxCookProgress) ||
        rawEdge.maxCookProgress <= 0
      ) {
        errors.push(
          `Form edge "${edgeRef}" has invalid maxCookProgress (${String(rawEdge.maxCookProgress)}); expected > 0.`
        );
      }
    }

    if (rawEdge.minCookProgress !== undefined) {
      if (
        typeof rawEdge.minCookProgress !== 'number' ||
        !Number.isFinite(rawEdge.minCookProgress) ||
        rawEdge.minCookProgress < 0
      ) {
        errors.push(
          `Form edge "${edgeRef}" has invalid minCookProgress (${String(rawEdge.minCookProgress)}); expected >= 0.`
        );
      }
    }

    if (
      isNonEmptyString(defId) &&
      isNonEmptyString(fromForm) &&
      isNonEmptyString(toForm)
    ) {
      const fromKey = nodeKey(defId, fromForm);
      const toKey = nodeKey(defId, toForm);
      if (!nodesByKey.has(fromKey)) {
        errors.push(
          `Form edge "${edgeRef}" references unknown source node "${fromKey}".`
        );
      }
      if (!nodesByKey.has(toKey)) {
        errors.push(
          `Form edge "${edgeRef}" references unknown target node "${toKey}".`
        );
      }
      addGraphEdge(fromKey, toKey, `form edge "${edgeRef}"`);
    }
  });

  const seenRuleIds = new Set<string>();
  dishTransformRules.forEach((rawRule, idx) => {
    if (!isPlainObject(rawRule)) {
      errors.push(`Dish transform rule at index ${idx} must be an object.`);
      return;
    }
    const id = rawRule.id;
    const ruleRef = isNonEmptyString(id) ? id : `#${idx}`;

    if (!isNonEmptyString(id)) {
      errors.push(`Dish transform rule at index ${idx} is missing "id".`);
    } else if (seenRuleIds.has(id)) {
      errors.push(`Duplicate dish transform rule id "${id}".`);
    } else {
      seenRuleIds.add(id);
    }

    if (
      typeof rawRule.priority !== 'number' ||
      !Number.isFinite(rawRule.priority) ||
      rawRule.priority < 0
    ) {
      errors.push(
        `Dish transform rule "${ruleRef}" has invalid priority (${String(rawRule.priority)}); expected a finite number >= 0.`
      );
    }

    if (
      typeof rawRule.minCookProgress !== 'number' ||
      !Number.isFinite(rawRule.minCookProgress) ||
      rawRule.minCookProgress < 0
    ) {
      errors.push(
        `Dish transform rule "${ruleRef}" has invalid minCookProgress (${String(rawRule.minCookProgress)}); expected >= 0.`
      );
    }

    if (
      typeof rawRule.scoreBonus !== 'number' ||
      !Number.isFinite(rawRule.scoreBonus)
    ) {
      errors.push(
        `Dish transform rule "${ruleRef}" has invalid scoreBonus (${String(rawRule.scoreBonus)}).`
      );
    }

    if (
      !Array.isArray(rawRule.vesselTypes) ||
      rawRule.vesselTypes.length === 0
    ) {
      errors.push(
        `Dish transform rule "${ruleRef}" must define at least one vesselType.`
      );
    } else {
      for (const v of rawRule.vesselTypes) {
        if (typeof v !== 'string' || !VALID_VESSEL_TYPES.has(v)) {
          errors.push(
            `Dish transform rule "${ruleRef}" references invalid vesselType "${String(v)}".`
          );
        }
      }
    }

    if (!isPlainObject(rawRule.stirCondition)) {
      errors.push(
        `Dish transform rule "${ruleRef}" is missing a valid "stirCondition" object.`
      );
    } else {
      const sc = rawRule.stirCondition;
      if (typeof sc.mode !== 'string' || !VALID_STIR_MODES.has(sc.mode)) {
        errors.push(
          `Dish transform rule "${ruleRef}" has invalid stirCondition mode "${String(sc.mode)}".`
        );
      }
      if (
        sc.maxTimeSinceStirSec !== undefined &&
        (typeof sc.maxTimeSinceStirSec !== 'number' ||
          !Number.isFinite(sc.maxTimeSinceStirSec) ||
          sc.maxTimeSinceStirSec < 0)
      ) {
        errors.push(
          `Dish transform rule "${ruleRef}" has invalid maxTimeSinceStirSec.`
        );
      }
      if (
        sc.minTimeSinceStirSec !== undefined &&
        (typeof sc.minTimeSinceStirSec !== 'number' ||
          !Number.isFinite(sc.minTimeSinceStirSec) ||
          sc.minTimeSinceStirSec < 0)
      ) {
        errors.push(
          `Dish transform rule "${ruleRef}" has invalid minTimeSinceStirSec.`
        );
      }
      if (
        sc.minStirCount !== undefined &&
        (typeof sc.minStirCount !== 'number' ||
          !Number.isFinite(sc.minStirCount) ||
          sc.minStirCount < 0)
      ) {
        errors.push(
          `Dish transform rule "${ruleRef}" has invalid minStirCount.`
        );
      }
    }

    const absorbTags = rawRule.absorbTags;
    if (absorbTags !== undefined) {
      if (!Array.isArray(absorbTags)) {
        errors.push(
          `Dish transform rule "${ruleRef}" absorbTags must be an array.`
        );
      } else {
        for (const tag of absorbTags) {
          if (typeof tag !== 'string' || !VALID_ABSORB_TAGS.has(tag)) {
            errors.push(
              `Dish transform rule "${ruleRef}" references unknown absorbTag "${String(tag)}".`
            );
          }
        }
      }
    }

    const excludeSet = new Set<string>();
    if (rawRule.excludeIds !== undefined) {
      if (!Array.isArray(rawRule.excludeIds)) {
        errors.push(
          `Dish transform rule "${ruleRef}" excludeIds must be an array.`
        );
      } else {
        for (const ex of rawRule.excludeIds) {
          if (!isNonEmptyString(ex)) {
            errors.push(
              `Dish transform rule "${ruleRef}" has empty entry in excludeIds.`
            );
          } else {
            excludeSet.add(ex);
          }
        }
      }
    }

    const requiredDefIds: string[] = [];
    const requiredKeys: string[] = [];

    if (!Array.isArray(rawRule.required) || rawRule.required.length === 0) {
      errors.push(
        `Dish transform rule "${ruleRef}" must specify at least one required ingredient.`
      );
    } else {
      rawRule.required.forEach((req, rIdx) => {
        if (!isPlainObject(req) || !isNonEmptyString(req.defId)) {
          errors.push(
            `Dish transform rule "${ruleRef}" required[${rIdx}] is missing "defId".`
          );
          return;
        }
        requiredDefIds.push(req.defId);
        if (excludeSet.has(req.defId)) {
          errors.push(
            `Dish transform rule "${ruleRef}" both requires and excludes "${req.defId}".`
          );
        }
        if (
          req.minCount !== undefined &&
          (typeof req.minCount !== 'number' ||
            !Number.isFinite(req.minCount) ||
            req.minCount < 1 ||
            !Number.isInteger(req.minCount))
        ) {
          errors.push(
            `Dish transform rule "${ruleRef}" required[${rIdx}] minCount must be an integer >= 1.`
          );
        }
        if (req.form !== undefined) {
          if (!isNonEmptyString(req.form)) {
            errors.push(
              `Dish transform rule "${ruleRef}" required[${rIdx}] has empty "form".`
            );
          } else {
            const reqKey = nodeKey(req.defId, req.form);
            if (!nodesByKey.has(reqKey)) {
              errors.push(
                `Dish transform rule "${ruleRef}" references unknown required node "${reqKey}".`
              );
            } else {
              requiredKeys.push(reqKey);
            }
          }
        } else {
          for (const node of nodesByKey.values()) {
            if (node.defId === req.defId && node.isInitial) {
              requiredKeys.push(nodeKey(node.defId, node.form));
            }
          }
        }
      });
    }

    const resultForm = rawRule.resultForm;
    const resultDefId = isNonEmptyString(rawRule.resultDefId)
      ? rawRule.resultDefId
      : requiredDefIds[0];

    if (!isNonEmptyString(resultForm)) {
      errors.push(
        `Dish transform rule "${ruleRef}" is missing a non-empty "resultForm".`
      );
    } else if (isNonEmptyString(resultDefId)) {
      if (excludeSet.has(resultDefId)) {
        errors.push(
          `Dish transform rule "${ruleRef}" excludes its own resultDefId "${resultDefId}".`
        );
      }
      const toKey = nodeKey(resultDefId, resultForm);
      if (!nodesByKey.has(toKey)) {
        errors.push(
          `Dish transform rule "${ruleRef}" references unknown result node "${toKey}".`
        );
      } else {
        for (const fromKey of requiredKeys) {
          addGraphEdge(fromKey, toKey, `dish rule "${ruleRef}"`);
        }
      }
    }
  });

  // Topological sort (Kahn's algorithm) + DFS cycle path extraction
  if (orderedKeys.length > 0) {
    const queue: string[] = [];
    for (const key of orderedKeys) {
      if ((inDegree.get(key) ?? 0) === 0) {
        queue.push(key);
      }
    }

    let visitedCount = 0;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      visitedCount++;
      for (const next of adjacency.get(cur) ?? []) {
        const nextDeg = (inDegree.get(next) ?? 0) - 1;
        inDegree.set(next, nextDeg);
        if (nextDeg === 0) {
          queue.push(next);
        }
      }
    }

    if (visitedCount < orderedKeys.length) {
      const cycles = findAllCycles(orderedKeys, adjacency);
      if (cycles.length > 0) {
        for (const cycle of cycles) {
          errors.push(
            `Cycle detected (irreversibility violation): ${cycle.join(' -> ')}.`
          );
        }
      } else {
        errors.push(
          'Cycle detected (irreversibility violation): topological sort could not resolve all nodes.'
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function buildFormEdgeLabel(edge: FormEdge): string {
  if (edge.label && edge.label.trim()) return edge.label;
  if (edge.trigger === 'stir') {
    return `stir >= ${edge.minWhiskProgress ?? 0}`;
  }
  return `cook >= ${edge.minCookProgress ?? 0}`;
}

export function buildRuleEdgeLabel(rule: DishTransformRule): string {
  if (rule.edgeLabel && rule.edgeLabel.trim()) return rule.edgeLabel;
  const parts: string[] = [`cook >= ${rule.minCookProgress}`];
  if (rule.stirCondition.mode === 'recent_stir') {
    parts.push(`stirred <= ${rule.stirCondition.maxTimeSinceStirSec ?? 4}s`);
  } else if (rule.stirCondition.mode === 'undisturbed') {
    parts.push(`rest > ${rule.stirCondition.minTimeSinceStirSec ?? 4}s`);
  }
  return parts.join(' + ');
}

export function getInitialFormForIngredient(
  graph: CulinaryGraph,
  defId: string
): string | undefined {
  const matching = graph.nodes.filter((n) => n.defId === defId);
  if (matching.length === 0) return undefined;
  const explicit = matching.find((n) => n.isInitial);
  return explicit ? explicit.form : matching[0].form;
}

export function canStirAdvanceForm(
  graph: CulinaryGraph,
  defId: string,
  currentForm: string | undefined,
  cookProgress: number,
  stage: string
): boolean {
  if (stage === 'burnt') return false;
  const stirEdges = graph.formEdges.filter(
    (e) => e.defId === defId && e.trigger === 'stir'
  );
  if (stirEdges.length === 0) return false;

  const activeForm = currentForm ?? getInitialFormForIngredient(graph, defId);
  if (!activeForm) return false;

  const node = graph.nodes.find(
    (n) => n.defId === defId && n.form === activeForm
  );
  if (node && node.whiskable === false) return false;

  const isRuleResult = graph.dishTransformRules.some(
    (r) =>
      (r.resultDefId ?? r.required[0]?.defId) === defId &&
      r.resultForm === activeForm
  );
  const outgoing = stirEdges.filter((e) => e.fromForm === activeForm);
  const incoming = stirEdges.filter((e) => e.toForm === activeForm);

  if (isRuleResult && outgoing.length === 0 && node?.whiskable !== true) {
    return false;
  }
  if (
    outgoing.length === 0 &&
    incoming.length === 0 &&
    node?.whiskable !== true
  ) {
    return false;
  }

  const relevantEdges = outgoing.length > 0 ? outgoing : incoming;
  for (const edge of relevantEdges) {
    if (edge.maxCookProgress !== undefined && cookProgress >= edge.maxCookProgress) {
      return false;
    }
  }
  return true;
}

export function resolveStirFormTransition(
  graph: CulinaryGraph,
  defId: string,
  currentForm: string | undefined,
  whiskProgress: number,
  cookProgress: number
): string | undefined {
  const stirEdges = graph.formEdges.filter(
    (e) => e.defId === defId && e.trigger === 'stir'
  );
  const initial = getInitialFormForIngredient(graph, defId);
  let curForm = currentForm ?? initial;
  if (!curForm) return currentForm;

  const visited = new Set<string>([curForm]);
  for (let step = 0; step < stirEdges.length; step++) {
    const nextEdge = stirEdges.find(
      (e) =>
        e.fromForm === curForm &&
        !visited.has(e.toForm) &&
        whiskProgress >= (e.minWhiskProgress ?? 0) &&
        (e.maxCookProgress === undefined || cookProgress < e.maxCookProgress) &&
        (e.minCookProgress === undefined || cookProgress >= e.minCookProgress)
    );
    if (!nextEdge) break;
    curForm = nextEdge.toForm;
    visited.add(curForm);
  }
  return curForm;
}

export function resolveCookFormTransition(
  graph: CulinaryGraph,
  defId: string,
  currentForm: string | undefined,
  cookProgress: number,
  stage: string
): string | undefined {
  if (stage === 'burnt') return currentForm;
  const cookEdges = graph.formEdges.filter(
    (e) => e.defId === defId && e.trigger === 'cook'
  );
  if (cookEdges.length === 0) return currentForm;

  const initial = getInitialFormForIngredient(graph, defId);
  let curForm = currentForm ?? initial;
  if (!curForm) return currentForm;

  const visited = new Set<string>([curForm]);
  for (let step = 0; step < cookEdges.length; step++) {
    const nextEdge = cookEdges.find(
      (e) =>
        e.fromForm === curForm &&
        !visited.has(e.toForm) &&
        (e.minCookProgress === undefined || cookProgress >= e.minCookProgress) &&
        (e.maxCookProgress === undefined || cookProgress < e.maxCookProgress)
    );
    if (!nextEdge) break;
    curForm = nextEdge.toForm;
    visited.add(curForm);
  }
  return curForm;
}

export function matchesStirCondition(
  condition: StirCondition,
  timeSinceStir: number,
  stirCount: number
): boolean {
  if (
    condition.minStirCount !== undefined &&
    stirCount < condition.minStirCount
  ) {
    return false;
  }
  if (condition.mode === 'recent_stir') {
    return timeSinceStir <= (condition.maxTimeSinceStirSec ?? 4);
  }
  if (condition.mode === 'undisturbed') {
    return timeSinceStir > (condition.minTimeSinceStirSec ?? 4);
  }
  return true;
}

export function getSortedDishTransformRules(
  graph: CulinaryGraph
): DishTransformRule[] {
  return [...graph.dishTransformRules].sort(
    (a, b) => b.priority - a.priority
  );
}

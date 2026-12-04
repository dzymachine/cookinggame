import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type OnNodeDrag,
  type OnNodesChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildFormEdgeLabel,
  buildRuleEdgeLabel,
  getSortedDishTransformRules,
  getTopologicalOrder,
  nodeKey,
  validateCulinaryGraph,
  type AbsorbTag,
  type CulinaryGraph,
  type DishTransformMode,
  type DishTransformRule,
  type FormEdge,
  type FormEdgeTrigger,
  type FormNode,
  type GraphNodeKind,
  type GraphVesselType,
  type StirConditionMode,
} from '../sim/culinaryGraph';
import { CULINARY_GRAPH } from '../sim/engine';
import { INGREDIENT_LIST, INGREDIENTS } from '../sim/ingredients';

interface DagStudioProps {
  onClose: () => void;
}

type InspectorTab = 'nodes' | 'edges' | 'rules' | 'json';

interface StudioNodeData extends Record<string, unknown> {
  formNode: FormNode;
  ruleSummary?: string;
  scoreBonus?: number;
  hasError?: boolean;
}

type StudioFlowNode = Node<StudioNodeData, 'formNode' | 'compositeNode'>;

const ALL_VESSEL_TYPES: GraphVesselType[] = ['pan', 'pot', 'baking_dish'];
const ALL_ABSORB_TAGS: AbsorbTag[] = [
  'fat',
  'aromatic',
  'seasoning',
  'protein',
  'base',
  'liquid',
  '*',
];

function cloneGraph(graph: CulinaryGraph): CulinaryGraph {
  return JSON.parse(JSON.stringify(graph)) as CulinaryGraph;
}

const FormGraphNode: React.FC<NodeProps<StudioFlowNode>> = ({
  data,
  selected,
}) => {
  const { formNode, hasError } = data;
  const ingName = INGREDIENTS[formNode.defId]?.name ?? formNode.defId;
  return (
    <div
      className={`dag-flow-node kind-form ${selected ? 'selected' : ''} ${hasError ? 'error' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="dag-handle" />
      <div className="dag-node-header">
        <span className="dag-node-key">
          {formNode.defId}: {formNode.form}
        </span>
        <span className="dag-node-kind">FORM</span>
      </div>
      <div className="dag-node-title">{formNode.label}</div>
      <div className="dag-node-meta">
        <span>{ingName}</span>
        {formNode.isInitial && <span className="dag-pill initial">Initial</span>}
        {formNode.whiskable && (
          <span className="dag-pill whiskable">Whiskable</span>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="dag-handle" />
    </div>
  );
};

const CompositeGraphNode: React.FC<NodeProps<StudioFlowNode>> = ({
  data,
  selected,
}) => {
  const { formNode, ruleSummary, scoreBonus, hasError } = data;
  return (
    <div
      className={`dag-flow-node kind-composite ${selected ? 'selected' : ''} ${hasError ? 'error' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="dag-handle" />
      <div className="dag-node-header">
        <span className="dag-node-key">
          {formNode.defId}: {formNode.form}
        </span>
        <span className="dag-node-kind composite">COMPOSITE DISH</span>
      </div>
      <div className="dag-node-title">{formNode.label}</div>
      <div className="dag-node-meta">
        {scoreBonus !== undefined && (
          <span className="dag-pill bonus">+{scoreBonus} pts</span>
        )}
        {ruleSummary && <span className="dag-pill">{ruleSummary}</span>}
      </div>
      <Handle type="source" position={Position.Right} className="dag-handle" />
    </div>
  );
};

const NODE_TYPES: NodeTypes = {
  formNode: FormGraphNode,
  compositeNode: CompositeGraphNode,
};

function buildFlowNodes(
  graph: CulinaryGraph,
  prevNodes: StudioFlowNode[],
  errorKeys: Set<string>,
  selectedNodeId: string | null
): StudioFlowNode[] {
  const prevById = new Map(prevNodes.map((n) => [n.id, n]));
  const ruleByTargetKey = new Map<string, DishTransformRule>();
  for (const rule of getSortedDishTransformRules(graph)) {
    const resDefId = rule.resultDefId || rule.required[0]?.defId;
    if (resDefId) {
      const k = nodeKey(resDefId, rule.resultForm);
      if (!ruleByTargetKey.has(k)) ruleByTargetKey.set(k, rule);
    }
  }

  return graph.nodes.map((node, index) => {
    const key = nodeKey(node.defId, node.form);
    const id = node.id || key;
    const prev = prevById.get(id);
    const targetRule = ruleByTargetKey.get(key);
    const position = node.position ??
      prev?.position ?? {
        x: 80 + (index % 4) * 240,
        y: 80 + Math.floor(index / 4) * 160,
      };
    const absorbSummary =
      targetRule && targetRule.absorbTags.length > 0
        ? `Absorbs ${targetRule.absorbTags.length} tags`
        : targetRule
          ? 'In-place'
          : undefined;

    return {
      id,
      type: node.kind === 'composite' ? 'compositeNode' : 'formNode',
      position,
      selected: selectedNodeId === id,
      measured: prev?.measured,
      data: {
        formNode: node,
        ruleSummary: absorbSummary,
        scoreBonus: targetRule?.scoreBonus,
        hasError: errorKeys.has(key),
      },
    };
  });
}

function buildFlowEdges(
  graph: CulinaryGraph,
  selectedEdgeId: string | null,
  errorKeys: Set<string>
): Edge[] {
  const nodeIdByKey = new Map<string, string>();
  for (const n of graph.nodes) {
    const k = nodeKey(n.defId, n.form);
    nodeIdByKey.set(k, n.id || k);
  }

  const edges: Edge[] = [];

  for (const fe of graph.formEdges) {
    const fromKey = nodeKey(fe.defId, fe.fromForm);
    const toKey = nodeKey(fe.defId, fe.toForm);
    const source = nodeIdByKey.get(fromKey);
    const target = nodeIdByKey.get(toKey);
    if (!source || !target) continue;

    const edgeId = `form:${fe.id}`;
    const isCyclicEdge = errorKeys.has(fromKey) && errorKeys.has(toKey);
    const stroke = isCyclicEdge ? '#b91c1c' : '#d9482a';
    const isSelected = selectedEdgeId === edgeId;

    edges.push({
      id: edgeId,
      source,
      target,
      label: buildFormEdgeLabel(fe),
      selected: isSelected,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 18,
        height: 18,
      },
      style: {
        stroke,
        strokeWidth: isSelected ? 3.2 : 2.2,
      },
      labelStyle: {
        fill: '#3d2c4d',
        fontWeight: 700,
        fontSize: 11,
      },
      labelBgStyle: {
        fill: '#fffaf5',
        fillOpacity: 0.94,
      },
      labelBgPadding: [6, 3],
      labelBgBorderRadius: 6,
      data: { kind: 'formEdge', formEdgeId: fe.id },
    });
  }

  for (const rule of graph.dishTransformRules) {
    const resDefId = rule.resultDefId || rule.required[0]?.defId;
    if (!resDefId) continue;
    const toKey = nodeKey(resDefId, rule.resultForm);
    const target = nodeIdByKey.get(toKey);
    if (!target) continue;

    rule.required.forEach((req, idx) => {
      let fromKey = req.form ? nodeKey(req.defId, req.form) : '';
      if (!fromKey) {
        const initNode = graph.nodes.find(
          (n) => n.defId === req.defId && n.isInitial
        );
        if (initNode) fromKey = nodeKey(initNode.defId, initNode.form);
      }
      const source = nodeIdByKey.get(fromKey);
      if (!source) return;

      const edgeId = `rule:${rule.id}:${idx}`;
      const isCyclicEdge = errorKeys.has(fromKey) && errorKeys.has(toKey);
      const stroke = isCyclicEdge ? '#b91c1c' : '#25684b';
      const isSelected = selectedEdgeId === edgeId;

      edges.push({
        id: edgeId,
        source,
        target,
        label: buildRuleEdgeLabel(rule),
        animated: !isCyclicEdge,
        selected: isSelected,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
          width: 18,
          height: 18,
        },
        style: {
          stroke,
          strokeWidth: isSelected ? 3.4 : 2.4,
        },
        labelStyle: {
          fill: '#1f4d39',
          fontWeight: 800,
          fontSize: 11,
        },
        labelBgStyle: {
          fill: '#f1fbf6',
          fillOpacity: 0.95,
        },
        labelBgPadding: [7, 4],
        labelBgBorderRadius: 6,
        data: { kind: 'dishRule', ruleId: rule.id },
      });
    });
  }

  return edges;
}

export const DagStudio: React.FC<DagStudioProps> = ({ onClose }) => {
  const [graph, setGraph] = useState<CulinaryGraph>(() =>
    cloneGraph(CULINARY_GRAPH)
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('nodes');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () => CULINARY_GRAPH.nodes[0]?.id ?? null
  );
  const [selectedFormEdgeId, setSelectedFormEdgeId] = useState<string | null>(
    () => CULINARY_GRAPH.formEdges[0]?.id ?? null
  );
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(
    () => CULINARY_GRAPH.dishTransformRules[0]?.id ?? null
  );
  const [selectedCanvasEdgeId, setSelectedCanvasEdgeId] = useState<
    string | null
  >(null);

  const [apiConnected, setApiConnected] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Add Form Node draft state
  const [newNodeDefId, setNewNodeDefId] = useState('egg');
  const [newNodeForm, setNewNodeForm] = useState('');
  const [newNodeLabel, setNewNodeLabel] = useState('');
  const [newNodeKind, setNewNodeKind] = useState<GraphNodeKind>('form');
  const [newNodeInitial, setNewNodeInitial] = useState(false);
  const [newNodeWhiskable, setNewNodeWhiskable] = useState(false);

  // Add Form Edge draft state
  const [newEdgeDefId, setNewEdgeDefId] = useState('egg');
  const [newEdgeFrom, setNewEdgeFrom] = useState('intact');
  const [newEdgeTo, setNewEdgeTo] = useState('whisked');
  const [newEdgeTrigger, setNewEdgeTrigger] = useState<FormEdgeTrigger>('stir');
  const [newEdgeMinWhisk, setNewEdgeMinWhisk] = useState('0.35');
  const [newEdgeMaxCook, setNewEdgeMaxCook] = useState('0.6');
  const [newEdgeMinCook, setNewEdgeMinCook] = useState('0.25');
  const [newEdgeLabel, setNewEdgeLabel] = useState('');

  // Raw JSON editor draft
  const [rawJsonText, setRawJsonText] = useState(() =>
    JSON.stringify(CULINARY_GRAPH, null, 2)
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const validation = useMemo(() => validateCulinaryGraph(graph), [graph]);
  const topoOrder = useMemo(() => getTopologicalOrder(graph), [graph]);

  const errorNodeKeys = useMemo(() => {
    const keys = new Set<string>();
    if (validation.valid) return keys;
    for (const err of validation.errors) {
      for (const n of graph.nodes) {
        const k = nodeKey(n.defId, n.form);
        if (err.includes(k)) keys.add(k);
      }
    }
    return keys;
  }, [validation, graph.nodes]);

  const [nodes, setNodes, rawOnNodesChange] = useNodesState<StudioFlowNode>(
    buildFlowNodes(graph, [], errorNodeKeys, selectedNodeId)
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    buildFlowEdges(graph, selectedCanvasEdgeId, errorNodeKeys)
  );

  // Sync graph updates into ReactFlow nodes & edges cleanly
  useEffect(() => {
    setNodes((prev) =>
      buildFlowNodes(graph, prev, errorNodeKeys, selectedNodeId)
    );
    setEdges(buildFlowEdges(graph, selectedCanvasEdgeId, errorNodeKeys));
  }, [
    graph,
    errorNodeKeys,
    selectedNodeId,
    selectedCanvasEdgeId,
    setNodes,
    setEdges,
  ]);

  useEffect(() => {
    setRawJsonText(JSON.stringify(graph, null, 2));
  }, [graph]);

  const loadFromServer = useCallback(async () => {
    try {
      const res = await fetch('/api/dev/culinary-graph');
      if (!res.ok) {
        setApiConnected(false);
        return;
      }
      const data = (await res.json()) as CulinaryGraph;
      if (data && Array.isArray(data.nodes)) {
        setGraph(data);
        setApiConnected(true);
        setSelectedNodeId((prev) =>
          data.nodes.some((n) => n.id === prev)
            ? prev
            : (data.nodes[0]?.id ?? null)
        );
        setSelectedFormEdgeId((prev) =>
          data.formEdges.some((e) => e.id === prev)
            ? prev
            : (data.formEdges[0]?.id ?? null)
        );
        setSelectedRuleId((prev) =>
          data.dishTransformRules.some((r) => r.id === prev)
            ? prev
            : (data.dishTransformRules[0]?.id ?? null)
        );
        setStatusBanner({
          kind: 'info',
          text: 'Loaded live graph from src/sim/culinaryGraph.json.',
        });
      }
    } catch {
      setApiConnected(false);
    }
  }, []);

  useEffect(() => {
    void loadFromServer();
  }, [loadFromServer]);

  const onNodesChange: OnNodesChange<StudioFlowNode> = useCallback(
    (changes) => {
      rawOnNodesChange(changes);
      const posChanges = changes.getByType('position');
      const finishedPos = posChanges.filter(
        (c) => c.position && c.dragging === false
      );
      if (finishedPos.length > 0) {
        setGraph((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => {
            const match = finishedPos.find((p) => p.id === n.id);
            return match && match.position
              ? {
                  ...n,
                  position: {
                    x: Math.round(match.position.x),
                    y: Math.round(match.position.y),
                  },
                }
              : n;
          }),
        }));
      }
    },
    [rawOnNodesChange]
  );

  const handleNodeDragStop: OnNodeDrag<StudioFlowNode> = useCallback(
    (_event, draggedNode) => {
      setGraph((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === draggedNode.id
            ? {
                ...n,
                position: {
                  x: Math.round(draggedNode.position.x),
                  y: Math.round(draggedNode.position.y),
                },
              }
            : n
        ),
      }));
    },
    []
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const srcNode = graph.nodes.find((n) => n.id === connection.source);
      const dstNode = graph.nodes.find((n) => n.id === connection.target);
      if (!srcNode || !dstNode) return;

      if (srcNode.defId === dstNode.defId && dstNode.kind !== 'composite') {
        const edgeId = `${srcNode.defId}_${srcNode.form}_to_${dstNode.form}_${Date.now().toString(36).slice(-4)}`;
        const created: FormEdge = {
          id: edgeId,
          defId: srcNode.defId,
          fromForm: srcNode.form,
          toForm: dstNode.form,
          trigger: 'stir',
          minWhiskProgress: 0.35,
          maxCookProgress: 0.6,
          label: 'stir >= 0.35',
        };
        setGraph((prev) => ({
          ...prev,
          formEdges: [...prev.formEdges, created],
        }));
        setSelectedFormEdgeId(edgeId);
        setSelectedCanvasEdgeId(`form:${edgeId}`);
        setInspectorTab('edges');
      } else {
        const ruleId = `rule_${srcNode.form}_to_${dstNode.form}_${Date.now().toString(36).slice(-4)}`;
        const maxPrio = graph.dishTransformRules.reduce(
          (m, r) => Math.max(m, r.priority),
          0
        );
        const created: DishTransformRule = {
          id: ruleId,
          label: `${dstNode.label}`,
          priority: maxPrio + 10,
          vesselTypes: ['pan'],
          required: [{ defId: srcNode.defId, form: srcNode.form, minCount: 1 }],
          absorbTags:
            dstNode.kind === 'composite'
              ? ['fat', 'aromatic', 'seasoning']
              : [],
          excludeIds: [],
          minCookProgress: 0.65,
          stirCondition: { mode: 'undisturbed', minTimeSinceStirSec: 4 },
          resultDefId: dstNode.defId,
          resultForm: dstNode.form,
          mode: dstNode.kind === 'composite' ? 'composite' : 'in_place',
          scoreBonus: 6,
          chefNote: `Crafted ${dstNode.label.toLowerCase()} with balanced technique.`,
        };
        setGraph((prev) => ({
          ...prev,
          dishTransformRules: [...prev.dishTransformRules, created],
        }));
        setSelectedRuleId(ruleId);
        setSelectedCanvasEdgeId(`rule:${ruleId}:0`);
        setInspectorTab('rules');
      }
    },
    [graph.nodes, graph.dishTransformRules]
  );

  const handleSaveToDisk = async () => {
    if (!validation.valid) {
      setStatusBanner({
        kind: 'error',
        text: validation.errors[0] || 'Fix validation errors before saving.',
      });
      return;
    }
    setSaving(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/dev/culinary-graph', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(graph),
      });
      const data = (await res.json()) as {
        error?: string;
        errors?: string[];
        ok?: boolean;
      };
      if (!res.ok) {
        setStatusBanner({
          kind: 'error',
          text:
            data.error ||
            data.errors?.[0] ||
            `Failed to save (HTTP ${res.status})`,
        });
        return;
      }
      setApiConnected(true);
      setStatusBanner({
        kind: 'success',
        text: 'Saved to src/sim/culinaryGraph.json (validated irreversible DAG).',
      });
    } catch {
      setApiConnected(false);
      setStatusBanner({
        kind: 'error',
        text: 'Dev API offline — use Export JSON to save locally, or start `npm run dev:api`.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportJson = () => {
    const formatted = `${JSON.stringify(graph, null, 2)}\n`;
    const blob = new Blob([formatted], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'culinaryGraph.json';
    a.click();
    URL.revokeObjectURL(url);
    setStatusBanner({
      kind: 'success',
      text: 'Exported culinaryGraph.json.',
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as CulinaryGraph;
      const check = validateCulinaryGraph(parsed);
      setGraph(parsed);
      setStatusBanner(
        check.valid
          ? { kind: 'success', text: `Imported ${file.name} (valid DAG).` }
          : {
              kind: 'error',
              text: `Imported ${file.name} with errors: ${check.errors[0]}`,
            }
      );
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: `Could not import JSON: ${err instanceof Error ? err.message : 'Invalid file'}`,
      });
    }
  };

  const handleApplyRawJson = () => {
    try {
      const parsed = JSON.parse(rawJsonText) as CulinaryGraph;
      const check = validateCulinaryGraph(parsed);
      setGraph(parsed);
      setStatusBanner(
        check.valid
          ? { kind: 'success', text: 'Applied JSON to studio graph.' }
          : { kind: 'error', text: check.errors[0] || 'Graph validation failed.' }
      );
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: `JSON parse error: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      });
    }
  };

  // Selected objects
  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId]
  );
  const selectedFormEdge = useMemo(
    () => graph.formEdges.find((e) => e.id === selectedFormEdgeId) ?? null,
    [graph.formEdges, selectedFormEdgeId]
  );
  const selectedRule = useMemo(
    () =>
      graph.dishTransformRules.find((r) => r.id === selectedRuleId) ?? null,
    [graph.dishTransformRules, selectedRuleId]
  );

  // Node mutations
  const handleAddNode = (e: React.FormEvent) => {
    e.preventDefault();
    const defId = newNodeDefId.trim();
    const form = newNodeForm
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_');
    const label = newNodeLabel.trim() || form;
    if (!defId || !form) return;
    const id = nodeKey(defId, form);
    if (graph.nodes.some((n) => n.id === id || nodeKey(n.defId, n.form) === id)) {
      setStatusBanner({
        kind: 'error',
        text: `Node "${id}" already exists.`,
      });
      return;
    }
    const created: FormNode = {
      id,
      defId,
      form,
      label,
      kind: newNodeKind,
      isInitial: newNodeInitial,
      whiskable: newNodeWhiskable,
      position: {
        x: 120 + (graph.nodes.length % 4) * 230,
        y: 80 + Math.floor(graph.nodes.length / 4) * 160,
      },
    };
    setGraph((prev) => ({
      ...prev,
      nodes: [...prev.nodes, created],
    }));
    setSelectedNodeId(id);
    setNewNodeForm('');
    setNewNodeLabel('');
    setStatusBanner({ kind: 'info', text: `Added node "${id}".` });
  };

  const updateSelectedNode = (patch: Partial<FormNode>) => {
    if (!selectedNode) return;
    setGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === selectedNode.id ? { ...n, ...patch } : n
      ),
    }));
  };

  const deleteSelectedNode = () => {
    if (!selectedNode) return;
    const remaining = graph.nodes.filter((n) => n.id !== selectedNode.id);
    setGraph((prev) => ({
      ...prev,
      nodes: remaining,
    }));
    setSelectedNodeId(remaining[0]?.id ?? null);
  };

  // Form Edge mutations
  const handleAddFormEdge = (e: React.FormEvent) => {
    e.preventDefault();
    const defId = newEdgeDefId.trim();
    const fromForm = newEdgeFrom.trim();
    const toForm = newEdgeTo.trim();
    if (!defId || !fromForm || !toForm) return;
    const id = `${defId}_${fromForm}_to_${toForm}_${Date.now().toString(36).slice(-4)}`;
    const minWhisk = Number(newEdgeMinWhisk);
    const maxCook = Number(newEdgeMaxCook);
    const minCook = Number(newEdgeMinCook);
    const edge: FormEdge = {
      id,
      defId,
      fromForm,
      toForm,
      trigger: newEdgeTrigger,
      ...(newEdgeTrigger === 'stir'
        ? {
            minWhiskProgress: Number.isFinite(minWhisk) ? minWhisk : 0.25,
            maxCookProgress:
              newEdgeMaxCook.trim() && Number.isFinite(maxCook)
                ? maxCook
                : undefined,
          }
        : {
            minCookProgress: Number.isFinite(minCook) ? minCook : 0.3,
          }),
      label: newEdgeLabel.trim() || undefined,
    };
    setGraph((prev) => ({
      ...prev,
      formEdges: [...prev.formEdges, edge],
    }));
    setSelectedFormEdgeId(id);
    setSelectedCanvasEdgeId(`form:${id}`);
    setNewEdgeLabel('');
  };

  const updateSelectedFormEdge = (patch: Partial<FormEdge>) => {
    if (!selectedFormEdge) return;
    setGraph((prev) => ({
      ...prev,
      formEdges: prev.formEdges.map((edge) =>
        edge.id === selectedFormEdge.id ? { ...edge, ...patch } : edge
      ),
    }));
  };

  const deleteSelectedFormEdge = () => {
    if (!selectedFormEdge) return;
    const remaining = graph.formEdges.filter(
      (edge) => edge.id !== selectedFormEdge.id
    );
    setGraph((prev) => ({
      ...prev,
      formEdges: remaining,
    }));
    setSelectedFormEdgeId(remaining[0]?.id ?? null);
    setSelectedCanvasEdgeId(null);
  };

  // Dish Transform Rule mutations
  const handleAddRule = () => {
    const firstNode = graph.nodes[0];
    const lastNode = graph.nodes[graph.nodes.length - 1] ?? firstNode;
    if (!firstNode || !lastNode) return;
    const maxPrio = graph.dishTransformRules.reduce(
      (m, r) => Math.max(m, r.priority),
      0
    );
    const id = `dish_rule_${Date.now().toString(36).slice(-4)}`;
    const created: DishTransformRule = {
      id,
      label: 'New Dish Rule',
      priority: maxPrio + 10,
      vesselTypes: ['pan'],
      required: [
        { defId: firstNode.defId, form: firstNode.form, minCount: 1 },
      ],
      absorbTags: [],
      excludeIds: [],
      minCookProgress: 0.65,
      stirCondition: { mode: 'any' },
      resultDefId: lastNode.defId,
      resultForm: lastNode.form,
      mode: lastNode.kind === 'composite' ? 'composite' : 'in_place',
      scoreBonus: 5,
      chefNote: 'Executed custom culinary transform rule.',
    };
    setGraph((prev) => ({
      ...prev,
      dishTransformRules: [...prev.dishTransformRules, created],
    }));
    setSelectedRuleId(id);
    setInspectorTab('rules');
  };

  const updateSelectedRule = (patch: Partial<DishTransformRule>) => {
    if (!selectedRule) return;
    setGraph((prev) => ({
      ...prev,
      dishTransformRules: prev.dishTransformRules.map((rule) =>
        rule.id === selectedRule.id ? { ...rule, ...patch } : rule
      ),
    }));
  };

  const deleteSelectedRule = () => {
    if (!selectedRule) return;
    const remaining = graph.dishTransformRules.filter(
      (rule) => rule.id !== selectedRule.id
    );
    setGraph((prev) => ({
      ...prev,
      dishTransformRules: remaining,
    }));
    setSelectedRuleId(remaining[0]?.id ?? null);
    setSelectedCanvasEdgeId(null);
  };

  const availableFormsForEdgeDef = useMemo(
    () =>
      graph.nodes
        .filter((n) => n.defId === newEdgeDefId)
        .map((n) => n.form),
    [graph.nodes, newEdgeDefId]
  );

  return (
    <div className="dag-studio-overlay" role="dialog" aria-label="Culinary DAG Studio">
      <div className="dag-studio-shell">
        {/* Top Header */}
        <header className="dag-studio-header">
          <div className="dag-studio-title-group">
            <div className="dag-studio-icon">
              <GitBranch size={18} />
            </div>
            <div>
              <h2 className="dag-studio-title">Culinary DAG Studio</h2>
              <p className="dag-studio-subtitle">
                Irreversible form transitions &amp; multiset dish rewrite rules
                (<code>src/sim/culinaryGraph.json</code>)
              </p>
            </div>
          </div>

          <div className="dag-studio-actions">
            <span
              className={`dag-validator-badge ${validation.valid ? 'valid' : 'invalid'}`}
              data-testid="dag-validator-badge"
            >
              {validation.valid ? (
                <>
                  <CheckCircle2 size={14} />
                  Irreversible DAG · 0 Cycles
                </>
              ) : (
                <>
                  <AlertTriangle size={14} />
                  Invalid / Cycle ({validation.errors.length})
                </>
              )}
            </span>

            <button
              type="button"
              className="ghost-btn small"
              onClick={() => void loadFromServer()}
              title="Reload from src/sim/culinaryGraph.json"
              id="dag-reload-btn"
            >
              <RefreshCw size={13} />
              Reload
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportFile(e)}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              className="ghost-btn small"
              onClick={() => fileInputRef.current?.click()}
              id="dag-import-btn"
            >
              <Upload size={13} />
              Import JSON
            </button>

            <button
              type="button"
              className="ghost-btn small"
              onClick={handleExportJson}
              id="dag-export-btn"
            >
              <Download size={13} />
              Export JSON
            </button>

            <button
              type="button"
              className="primary-btn small"
              onClick={() => void handleSaveToDisk()}
              disabled={saving || !validation.valid}
              id="dag-save-btn"
              title={
                validation.valid
                  ? 'Validate and write formatted JSON to src/sim/culinaryGraph.json'
                  : 'Resolve cycle or validation errors before saving'
              }
            >
              <Save size={13} />
              {saving ? 'Saving...' : 'Save to culinaryGraph.json'}
            </button>

            <button
              type="button"
              className="ghost-btn small"
              onClick={onClose}
              id="dag-close-btn"
            >
              <X size={14} />
              Close
            </button>
          </div>
        </header>

        {/* Body: React Flow Canvas + Side Inspector */}
        <div className="dag-studio-body">
          <div className="dag-canvas-pane">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={handleConnect}
              onNodeDragStop={handleNodeDragStop}
              onNodeClick={(_e, node) => {
                setSelectedNodeId(node.id);
                setSelectedCanvasEdgeId(null);
                setInspectorTab('nodes');
              }}
              onEdgeClick={(_e, edge) => {
                setSelectedCanvasEdgeId(edge.id);
                const d = edge.data as
                  | { kind?: string; formEdgeId?: string; ruleId?: string }
                  | undefined;
                if (d?.kind === 'formEdge' && d.formEdgeId) {
                  setSelectedFormEdgeId(d.formEdgeId);
                  setInspectorTab('edges');
                } else if (d?.kind === 'dishRule' && d.ruleId) {
                  setSelectedRuleId(d.ruleId);
                  setInspectorTab('rules');
                }
              }}
              onNodesDelete={(deleted) => {
                const deletedIds = new Set(deleted.map((n) => n.id));
                setGraph((prev) => ({
                  ...prev,
                  nodes: prev.nodes.filter((n) => !deletedIds.has(n.id)),
                }));
                if (selectedNodeId && deletedIds.has(selectedNodeId)) {
                  setSelectedNodeId(null);
                }
              }}
              onEdgesDelete={(deleted) => {
                const deletedFormIds = new Set<string>();
                const deletedRuleIds = new Set<string>();
                for (const e of deleted) {
                  const d = e.data as
                    | { kind?: string; formEdgeId?: string; ruleId?: string }
                    | undefined;
                  if (d?.kind === 'formEdge' && d.formEdgeId) {
                    deletedFormIds.add(d.formEdgeId);
                  } else if (d?.kind === 'dishRule' && d.ruleId) {
                    deletedRuleIds.add(d.ruleId);
                  }
                }
                setGraph((prev) => ({
                  ...prev,
                  formEdges: prev.formEdges.filter(
                    (fe) => !deletedFormIds.has(fe.id)
                  ),
                  dishTransformRules: prev.dishTransformRules.filter(
                    (r) => !deletedRuleIds.has(r.id)
                  ),
                }));
                if (selectedFormEdgeId && deletedFormIds.has(selectedFormEdgeId)) {
                  setSelectedFormEdgeId(null);
                }
                if (selectedRuleId && deletedRuleIds.has(selectedRuleId)) {
                  setSelectedRuleId(null);
                }
                setSelectedCanvasEdgeId(null);
              }}
              fitView
              fitViewOptions={{ padding: 0.24 }}
              deleteKeyCode={['Backspace', 'Delete']}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={18}
                size={1.2}
                color="rgba(61, 44, 77, 0.16)"
              />
              <Controls />
              <MiniMap
                zoomable
                pannable
                nodeColor={(n) =>
                  n.type === 'compositeNode' ? '#8fd6b5' : '#ffd66b'
                }
              />
            </ReactFlow>

            <div className="dag-canvas-legend">
              <span>
                <span className="legend-dot form-edge" /> Form Transition Edge
              </span>
              <span>
                <span className="legend-dot dish-edge" /> Dish Rewrite Rule
              </span>
              <span>
                Drag from right handle → left handle to connect nodes
              </span>
              {apiConnected === false && (
                <span className="legend-offline">
                  API offline (Export/Import active)
                </span>
              )}
            </div>
          </div>

          <aside className="dag-inspector-pane">
            {/* Live Validator Box */}
            <div
              className={`dag-validator-panel ${validation.valid ? 'valid' : 'invalid'}`}
            >
              <div className="dag-validator-head">
                <strong>
                  {validation.valid
                    ? 'Topological Sort Validated (Acyclic)'
                    : 'Irreversibility / Reference Errors'}
                </strong>
                <span className="mono-mini">
                  {graph.nodes.length} nodes · {graph.formEdges.length} edges ·{' '}
                  {graph.dishTransformRules.length} rules
                </span>
              </div>

              {validation.valid && topoOrder ? (
                <div className="dag-topo-strip">
                  {topoOrder.map((key) => (
                    <span key={key} className="dag-topo-chip">
                      {key}
                    </span>
                  ))}
                </div>
              ) : (
                <ul className="dag-error-list">
                  {validation.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              )}
            </div>

            {statusBanner && (
              <div className={`dag-status-banner ${statusBanner.kind}`}>
                {statusBanner.text}
              </div>
            )}

            {/* Inspector Tabs */}
            <div className="dag-tabs" role="tablist">
              {(
                [
                  ['nodes', 'Nodes'],
                  ['edges', 'Form Edges'],
                  ['rules', 'Dish Rules'],
                  ['json', 'JSON'],
                ] as [InspectorTab, string][]
              ).map(([tabKey, tabLabel]) => (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === tabKey}
                  className={`dag-tab-btn ${inspectorTab === tabKey ? 'active' : ''}`}
                  onClick={() => setInspectorTab(tabKey)}
                  id={`dag-tab-${tabKey}`}
                >
                  {tabLabel}
                </button>
              ))}
            </div>

            <div className="dag-inspector-scroll">
              {/* TAB 1: NODES */}
              {inspectorTab === 'nodes' && (
                <div className="dag-section-stack">
                  <div className="dag-subcard">
                    <div className="section-label">Select Form Node</div>
                    <select
                      className="dag-input"
                      value={selectedNodeId ?? ''}
                      onChange={(e) => setSelectedNodeId(e.target.value)}
                    >
                      {graph.nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.defId}: {n.form} ({n.label})
                        </option>
                      ))}
                    </select>

                    {selectedNode && (
                      <div className="dag-form-grid">
                        <label className="dag-field">
                          <span>Label</span>
                          <input
                            type="text"
                            className="dag-input"
                            value={selectedNode.label}
                            onChange={(e) =>
                              updateSelectedNode({ label: e.target.value })
                            }
                          />
                        </label>
                        <label className="dag-field">
                          <span>Kind</span>
                          <select
                            className="dag-input"
                            value={selectedNode.kind}
                            onChange={(e) =>
                              updateSelectedNode({
                                kind: e.target.value as GraphNodeKind,
                              })
                            }
                          >
                            <option value="form">form</option>
                            <option value="composite">composite</option>
                          </select>
                        </label>
                        <div className="dag-checkbox-row">
                          <label className="dag-check">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedNode.isInitial)}
                              onChange={(e) =>
                                updateSelectedNode({
                                  isInitial: e.target.checked,
                                })
                              }
                            />
                            Initial form
                          </label>
                          <label className="dag-check">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedNode.whiskable)}
                              onChange={(e) =>
                                updateSelectedNode({
                                  whiskable: e.target.checked,
                                })
                              }
                            />
                            Whiskable
                          </label>
                        </div>
                        <button
                          type="button"
                          className="ghost-btn small danger-outline"
                          onClick={deleteSelectedNode}
                        >
                          <Trash2 size={12} />
                          Delete Node
                        </button>
                      </div>
                    )}
                  </div>

                  <form className="dag-subcard" onSubmit={handleAddNode}>
                    <div className="section-label">Add Form / Dish Node</div>
                    <div className="dag-two-col">
                      <label className="dag-field">
                        <span>Ingredient (defId)</span>
                        <select
                          className="dag-input"
                          value={newNodeDefId}
                          onChange={(e) => setNewNodeDefId(e.target.value)}
                        >
                          {INGREDIENT_LIST.map((ing) => (
                            <option key={ing.id} value={ing.id}>
                              {ing.id} ({ing.name})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="dag-field">
                        <span>Form slug</span>
                        <input
                          type="text"
                          className="dag-input"
                          placeholder="e.g. poached"
                          value={newNodeForm}
                          onChange={(e) => setNewNodeForm(e.target.value)}
                          required
                        />
                      </label>
                    </div>
                    <div className="dag-two-col">
                      <label className="dag-field">
                        <span>Display Label</span>
                        <input
                          type="text"
                          className="dag-input"
                          placeholder="e.g. Poached Egg"
                          value={newNodeLabel}
                          onChange={(e) => setNewNodeLabel(e.target.value)}
                        />
                      </label>
                      <label className="dag-field">
                        <span>Kind</span>
                        <select
                          className="dag-input"
                          value={newNodeKind}
                          onChange={(e) =>
                            setNewNodeKind(e.target.value as GraphNodeKind)
                          }
                        >
                          <option value="form">form</option>
                          <option value="composite">composite</option>
                        </select>
                      </label>
                    </div>
                    <div className="dag-checkbox-row">
                      <label className="dag-check">
                        <input
                          type="checkbox"
                          checked={newNodeInitial}
                          onChange={(e) => setNewNodeInitial(e.target.checked)}
                        />
                        Initial
                      </label>
                      <label className="dag-check">
                        <input
                          type="checkbox"
                          checked={newNodeWhiskable}
                          onChange={(e) =>
                            setNewNodeWhiskable(e.target.checked)
                          }
                        />
                        Whiskable
                      </label>
                    </div>
                    <button type="submit" className="secondary-btn small">
                      <Plus size={13} />
                      Add Form Node
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 2: FORM EDGES */}
              {inspectorTab === 'edges' && (
                <div className="dag-section-stack">
                  <div className="dag-subcard">
                    <div className="section-label">Edit Form Transition Edge</div>
                    <select
                      className="dag-input"
                      value={selectedFormEdgeId ?? ''}
                      onChange={(e) => {
                        setSelectedFormEdgeId(e.target.value);
                        setSelectedCanvasEdgeId(`form:${e.target.value}`);
                      }}
                    >
                      {graph.formEdges.map((edge) => (
                        <option key={edge.id} value={edge.id}>
                          {edge.defId}: {edge.fromForm} → {edge.toForm} (
                          {buildFormEdgeLabel(edge)})
                        </option>
                      ))}
                    </select>

                    {selectedFormEdge && (
                      <div className="dag-form-grid">
                        <div className="dag-two-col">
                          <label className="dag-field">
                            <span>Trigger</span>
                            <select
                              className="dag-input"
                              value={selectedFormEdge.trigger}
                              onChange={(e) =>
                                updateSelectedFormEdge({
                                  trigger: e.target.value as FormEdgeTrigger,
                                })
                              }
                            >
                              <option value="stir">stir</option>
                              <option value="cook">cook</option>
                            </select>
                          </label>
                          <label className="dag-field">
                            <span>Edge Label</span>
                            <input
                              type="text"
                              className="dag-input"
                              value={selectedFormEdge.label ?? ''}
                              onChange={(e) =>
                                updateSelectedFormEdge({
                                  label: e.target.value,
                                })
                              }
                            />
                          </label>
                        </div>

                        <div className="dag-two-col">
                          {selectedFormEdge.trigger === 'stir' ? (
                            <label className="dag-field">
                              <span>minWhiskProgress</span>
                              <input
                                type="number"
                                step="0.05"
                                min="0"
                                max="1"
                                className="dag-input"
                                value={selectedFormEdge.minWhiskProgress ?? 0}
                                onChange={(e) =>
                                  updateSelectedFormEdge({
                                    minWhiskProgress: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                          ) : (
                            <label className="dag-field">
                              <span>minCookProgress</span>
                              <input
                                type="number"
                                step="0.05"
                                min="0"
                                className="dag-input"
                                value={selectedFormEdge.minCookProgress ?? 0}
                                onChange={(e) =>
                                  updateSelectedFormEdge({
                                    minCookProgress: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                          )}
                          <label className="dag-field">
                            <span>maxCookProgress</span>
                            <input
                              type="number"
                              step="0.05"
                              min="0.05"
                              className="dag-input"
                              value={selectedFormEdge.maxCookProgress ?? ''}
                              placeholder="optional"
                              onChange={(e) =>
                                updateSelectedFormEdge({
                                  maxCookProgress: e.target.value
                                    ? Number(e.target.value)
                                    : undefined,
                                })
                              }
                            />
                          </label>
                        </div>

                        <button
                          type="button"
                          className="ghost-btn small danger-outline"
                          onClick={deleteSelectedFormEdge}
                        >
                          <Trash2 size={12} />
                          Delete Form Edge
                        </button>
                      </div>
                    )}
                  </div>

                  <form className="dag-subcard" onSubmit={handleAddFormEdge}>
                    <div className="section-label">Add Form Edge</div>
                    <label className="dag-field">
                      <span>Ingredient (defId)</span>
                      <input
                        type="text"
                        className="dag-input"
                        value={newEdgeDefId}
                        onChange={(e) => setNewEdgeDefId(e.target.value)}
                      />
                    </label>
                    <div className="dag-two-col">
                      <label className="dag-field">
                        <span>fromForm</span>
                        <input
                          type="text"
                          list="dag-form-suggestions"
                          className="dag-input"
                          value={newEdgeFrom}
                          onChange={(e) => setNewEdgeFrom(e.target.value)}
                        />
                      </label>
                      <label className="dag-field">
                        <span>toForm</span>
                        <input
                          type="text"
                          list="dag-form-suggestions"
                          className="dag-input"
                          value={newEdgeTo}
                          onChange={(e) => setNewEdgeTo(e.target.value)}
                        />
                      </label>
                    </div>
                    <datalist id="dag-form-suggestions">
                      {availableFormsForEdgeDef.map((f) => (
                        <option key={f} value={f} />
                      ))}
                    </datalist>

                    <div className="dag-two-col">
                      <label className="dag-field">
                        <span>Trigger</span>
                        <select
                          className="dag-input"
                          value={newEdgeTrigger}
                          onChange={(e) =>
                            setNewEdgeTrigger(e.target.value as FormEdgeTrigger)
                          }
                        >
                          <option value="stir">stir</option>
                          <option value="cook">cook</option>
                        </select>
                      </label>
                      {newEdgeTrigger === 'stir' ? (
                        <label className="dag-field">
                          <span>minWhiskProgress</span>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            max="1"
                            className="dag-input"
                            value={newEdgeMinWhisk}
                            onChange={(e) => setNewEdgeMinWhisk(e.target.value)}
                          />
                        </label>
                      ) : (
                        <label className="dag-field">
                          <span>minCookProgress</span>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            className="dag-input"
                            value={newEdgeMinCook}
                            onChange={(e) => setNewEdgeMinCook(e.target.value)}
                          />
                        </label>
                      )}
                    </div>
                    <div className="dag-two-col">
                      <label className="dag-field">
                        <span>maxCookProgress</span>
                        <input
                          type="number"
                          step="0.05"
                          className="dag-input"
                          value={newEdgeMaxCook}
                          onChange={(e) => setNewEdgeMaxCook(e.target.value)}
                        />
                      </label>
                      <label className="dag-field">
                        <span>Label</span>
                        <input
                          type="text"
                          className="dag-input"
                          placeholder="e.g. stir >= 0.35"
                          value={newEdgeLabel}
                          onChange={(e) => setNewEdgeLabel(e.target.value)}
                        />
                      </label>
                    </div>
                    <button type="submit" className="secondary-btn small">
                      <Plus size={13} />
                      Add Form Edge
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 3: DISH TRANSFORM RULES */}
              {inspectorTab === 'rules' && (
                <div className="dag-section-stack">
                  <div className="dag-rule-toolbar">
                    <select
                      className="dag-input"
                      value={selectedRuleId ?? ''}
                      onChange={(e) => {
                        setSelectedRuleId(e.target.value);
                        setSelectedCanvasEdgeId(`rule:${e.target.value}:0`);
                      }}
                    >
                      {graph.dishTransformRules.map((r) => (
                        <option key={r.id} value={r.id}>
                          [P{r.priority}] {r.label} ({r.resultForm})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="secondary-btn small"
                      onClick={handleAddRule}
                      id="dag-add-rule-btn"
                    >
                      <Plus size={13} />
                      New Rule
                    </button>
                  </div>

                  {selectedRule && (
                    <div className="dag-subcard">
                      <div className="dag-two-col">
                        <label className="dag-field">
                          <span>Rule Label</span>
                          <input
                            type="text"
                            className="dag-input"
                            value={selectedRule.label}
                            onChange={(e) =>
                              updateSelectedRule({ label: e.target.value })
                            }
                          />
                        </label>
                        <label className="dag-field">
                          <span>Priority</span>
                          <input
                            type="number"
                            className="dag-input"
                            value={selectedRule.priority}
                            onChange={(e) =>
                              updateSelectedRule({
                                priority: Number(e.target.value),
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="dag-two-col">
                        <label className="dag-field">
                          <span>Mode</span>
                          <select
                            className="dag-input"
                            value={selectedRule.mode ?? 'in_place'}
                            onChange={(e) =>
                              updateSelectedRule({
                                mode: e.target.value as DishTransformMode,
                              })
                            }
                          >
                            <option value="in_place">in_place</option>
                            <option value="composite">composite</option>
                          </select>
                        </label>
                        <label className="dag-field">
                          <span>resultDefId</span>
                          <input
                            type="text"
                            className="dag-input"
                            value={
                              selectedRule.resultDefId ??
                              selectedRule.required[0]?.defId ??
                              ''
                            }
                            onChange={(e) =>
                              updateSelectedRule({ resultDefId: e.target.value })
                            }
                          />
                        </label>
                      </div>

                      <div className="dag-two-col">
                        <label className="dag-field">
                          <span>resultForm</span>
                          <input
                            type="text"
                            className="dag-input"
                            value={selectedRule.resultForm}
                            onChange={(e) =>
                              updateSelectedRule({ resultForm: e.target.value })
                            }
                          />
                        </label>
                        <label className="dag-field">
                          <span>Edge Label</span>
                          <input
                            type="text"
                            className="dag-input"
                            value={selectedRule.edgeLabel ?? ''}
                            placeholder="auto"
                            onChange={(e) =>
                              updateSelectedRule({ edgeLabel: e.target.value })
                            }
                          />
                        </label>
                      </div>

                      <div className="dag-two-col">
                        <label className="dag-field">
                          <span>minCookProgress</span>
                          <input
                            type="number"
                            step="0.02"
                            min="0"
                            className="dag-input"
                            value={selectedRule.minCookProgress}
                            onChange={(e) =>
                              updateSelectedRule({
                                minCookProgress: Number(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="dag-field">
                          <span>scoreBonus</span>
                          <input
                            type="number"
                            step="1"
                            className="dag-input"
                            value={selectedRule.scoreBonus}
                            onChange={(e) =>
                              updateSelectedRule({
                                scoreBonus: Number(e.target.value),
                              })
                            }
                          />
                        </label>
                      </div>

                      <div className="dag-two-col">
                        <label className="dag-field">
                          <span>stirCondition Mode</span>
                          <select
                            className="dag-input"
                            value={selectedRule.stirCondition.mode}
                            onChange={(e) =>
                              updateSelectedRule({
                                stirCondition: {
                                  ...selectedRule.stirCondition,
                                  mode: e.target.value as StirConditionMode,
                                },
                              })
                            }
                          >
                            <option value="recent_stir">recent_stir</option>
                            <option value="undisturbed">undisturbed</option>
                            <option value="any">any</option>
                          </select>
                        </label>
                        {selectedRule.stirCondition.mode === 'recent_stir' ? (
                          <label className="dag-field">
                            <span>maxTimeSinceStirSec</span>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              className="dag-input"
                              value={
                                selectedRule.stirCondition
                                  .maxTimeSinceStirSec ?? 4
                              }
                              onChange={(e) =>
                                updateSelectedRule({
                                  stirCondition: {
                                    ...selectedRule.stirCondition,
                                    maxTimeSinceStirSec: Number(e.target.value),
                                  },
                                })
                              }
                            />
                          </label>
                        ) : selectedRule.stirCondition.mode ===
                          'undisturbed' ? (
                          <label className="dag-field">
                            <span>minTimeSinceStirSec</span>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              className="dag-input"
                              value={
                                selectedRule.stirCondition
                                  .minTimeSinceStirSec ?? 4
                              }
                              onChange={(e) =>
                                updateSelectedRule({
                                  stirCondition: {
                                    ...selectedRule.stirCondition,
                                    minTimeSinceStirSec: Number(e.target.value),
                                  },
                                })
                              }
                            />
                          </label>
                        ) : (
                          <label className="dag-field">
                            <span>Edge Label</span>
                            <input
                              type="text"
                              className="dag-input"
                              value={selectedRule.edgeLabel ?? ''}
                              onChange={(e) =>
                                updateSelectedRule({
                                  edgeLabel: e.target.value,
                                })
                              }
                            />
                          </label>
                        )}
                      </div>

                      <div className="dag-field">
                        <span>vesselTypes</span>
                        <div className="dag-tag-row">
                          {ALL_VESSEL_TYPES.map((vt) => {
                            const active =
                              selectedRule.vesselTypes.includes(vt);
                            return (
                              <button
                                key={vt}
                                type="button"
                                className={`dag-chip-toggle ${active ? 'active' : ''}`}
                                onClick={() => {
                                  const next = active
                                    ? selectedRule.vesselTypes.filter(
                                        (x) => x !== vt
                                      )
                                    : [...selectedRule.vesselTypes, vt];
                                  updateSelectedRule({ vesselTypes: next });
                                }}
                              >
                                {vt}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="dag-field">
                        <span>
                          required ({selectedRule.required.length})
                        </span>
                        <div className="dag-required-list">
                          {selectedRule.required.map((req, rIdx) => (
                            <div key={rIdx} className="dag-required-row">
                              <input
                                type="text"
                                className="dag-input"
                                value={req.defId}
                                placeholder="defId"
                                onChange={(e) => {
                                  const nextReq = [...selectedRule.required];
                                  nextReq[rIdx] = {
                                    ...req,
                                    defId: e.target.value,
                                  };
                                  updateSelectedRule({ required: nextReq });
                                }}
                              />
                              <input
                                type="text"
                                className="dag-input"
                                value={req.form ?? ''}
                                placeholder="form"
                                onChange={(e) => {
                                  const nextReq = [...selectedRule.required];
                                  nextReq[rIdx] = {
                                    ...req,
                                    form: e.target.value || undefined,
                                  };
                                  updateSelectedRule({ required: nextReq });
                                }}
                              />
                              <input
                                type="number"
                                min="1"
                                className="dag-input tiny"
                                value={req.minCount ?? 1}
                                onChange={(e) => {
                                  const nextReq = [...selectedRule.required];
                                  nextReq[rIdx] = {
                                    ...req,
                                    minCount: Number(e.target.value),
                                  };
                                  updateSelectedRule({ required: nextReq });
                                }}
                              />
                              {selectedRule.required.length > 1 && (
                                <button
                                  type="button"
                                  className="icon-ghost-btn"
                                  onClick={() => {
                                    updateSelectedRule({
                                      required: selectedRule.required.filter(
                                        (_, i) => i !== rIdx
                                      ),
                                    });
                                  }}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          ))}
                          <button
                            type="button"
                            className="ghost-btn small"
                            onClick={() =>
                              updateSelectedRule({
                                required: [
                                  ...selectedRule.required,
                                  { defId: 'butter', minCount: 1 },
                                ],
                              })
                            }
                          >
                            <Plus size={12} />
                            Add Required
                          </button>
                        </div>
                      </div>

                      <div className="dag-field">
                        <span>absorbTags (composite filling categories)</span>
                        <div className="dag-tag-row">
                          {ALL_ABSORB_TAGS.map((tag) => {
                            const active =
                              selectedRule.absorbTags.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                className={`dag-chip-toggle ${active ? 'active' : ''}`}
                                onClick={() => {
                                  const next = active
                                    ? selectedRule.absorbTags.filter(
                                        (t) => t !== tag
                                      )
                                    : [...selectedRule.absorbTags, tag];
                                  updateSelectedRule({ absorbTags: next });
                                }}
                              >
                                {tag}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="dag-field">
                        <span>excludeIds (comma-separated defIds)</span>
                        <input
                          type="text"
                          className="dag-input"
                          value={selectedRule.excludeIds.join(', ')}
                          placeholder="e.g. pasta"
                          onChange={(e) =>
                            updateSelectedRule({
                              excludeIds: e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                        />
                      </label>

                      <label className="dag-field">
                        <span>chefNote</span>
                        <textarea
                          rows={2}
                          className="dag-input"
                          value={selectedRule.chefNote}
                          onChange={(e) =>
                            updateSelectedRule({ chefNote: e.target.value })
                          }
                        />
                      </label>

                      <button
                        type="button"
                        className="ghost-btn small danger-outline"
                        onClick={deleteSelectedRule}
                      >
                        <Trash2 size={12} />
                        Delete Dish Rule
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: RAW JSON */}
              {inspectorTab === 'json' && (
                <div className="dag-section-stack">
                  <div className="dag-subcard">
                    <div className="section-label">
                      <Layers size={12} /> Raw culinaryGraph.json
                    </div>
                    <textarea
                      className="dag-json-textarea"
                      rows={18}
                      value={rawJsonText}
                      onChange={(e) => setRawJsonText(e.target.value)}
                      spellCheck={false}
                    />
                    <div className="dag-two-col">
                      <button
                        type="button"
                        className="secondary-btn small"
                        onClick={handleApplyRawJson}
                        id="dag-apply-json-btn"
                      >
                        Apply &amp; Validate JSON
                      </button>
                      <button
                        type="button"
                        className="ghost-btn small"
                        onClick={() =>
                          setRawJsonText(JSON.stringify(graph, null, 2))
                        }
                      >
                        Format Current
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};

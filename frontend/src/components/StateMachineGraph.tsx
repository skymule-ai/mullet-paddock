import { ChevronDown, GitBranch, LocateFixed, ZoomIn, ZoomOut } from "lucide-react";
import type { PointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { getActionAvailability } from "../features/drones/droneUtils";
import {
  DRONE_STATE_EDGES,
  DRONE_STATE_NODES,
  type DroneState,
  type DroneStateEdge,
  type DroneStateEdgeKind,
  type DroneStateNode,
  getAutomaticNextStates,
  getCommandDestinationStates,
  getPossibleNextItems,
  isKnownDroneState
} from "../features/drones/stateMachine";

interface StateMachineGraphProps {
  status: DroneStatus | null;
}

interface GraphPoint {
  x: number;
  y: number;
}

interface PanState {
  x: number;
  y: number;
}

const CARD_WIDTH = 180;
const CARD_HEIGHT = 68;
const GRAPH_PADDING = 42;
const DEFAULT_ZOOM = 0.85;
const MIN_ZOOM = 0.55;
const MAX_ZOOM = 1.25;
const ZOOM_STEP = 0.1;

const STATE_GRAPH_LAYOUT: Record<DroneState, GraphPoint> = {
  INIT: { x: 60, y: 260 },
  READY: { x: 300, y: 260 },
  ENABLE_OFFBOARD_REQUESTED: { x: 580, y: 80 },
  WARMUP_OFFBOARD_HOLD_SETPOINTS: { x: 860, y: 80 },
  REQUEST_OFFBOARD_ONLY: { x: 1140, y: 80 },
  OFFBOARD_HOLD: { x: 1420, y: 80 },
  DISABLE_OFFBOARD_REQUESTED: { x: 1700, y: 260 },
  TAKEOFF_REQUESTED: { x: 580, y: 480 },
  WARMUP_SETPOINTS: { x: 860, y: 480 },
  REQUEST_OFFBOARD: { x: 1140, y: 480 },
  REQUEST_ARM: { x: 1420, y: 480 },
  TAKEOFF: { x: 1700, y: 480 },
  HOVER: { x: 1980, y: 480 },
  LANDING: { x: 2260, y: 480 },
  DISARMED: { x: 2540, y: 480 },
  TAKEOFF_FAILED: { x: 1420, y: 720 },
  LAND_FAILED: { x: 2260, y: 720 },
  FAILSAFE_HOLD: { x: 1980, y: 720 }
};

const EDGE_STROKE: Record<DroneStateEdgeKind, string> = {
  automatic: "#0ea5e9",
  command: "#22c55e",
  failure: "#ef4444",
  safety: "#f59e0b",
  recovery: "#64748b"
};

const graphWidth = Math.max(...Object.values(STATE_GRAPH_LAYOUT).map((point) => point.x)) + CARD_WIDTH + GRAPH_PADDING;
const graphHeight = Math.max(...Object.values(STATE_GRAPH_LAYOUT).map((point) => point.y)) + CARD_HEIGHT + GRAPH_PADDING;

export function StateMachineGraph({ status }: StateMachineGraphProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef<{ pointerId: number; originX: number; originY: number; panX: number; panY: number } | null>(null);
  const recenterFrameRef = useRef<number | null>(null);
  const recenterTimerRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const zoomRef = useRef(DEFAULT_ZOOM);
  const availability = getActionAvailability(status);
  const currentState = status?.state ?? null;
  const knownCurrentState = isKnownDroneState(currentState) ? currentState : null;
  const automaticNext = useMemo(() => new Set(getAutomaticNextStates(currentState)), [currentState]);
  const commandDestinations = useMemo(() => new Set(getCommandDestinationStates(currentState, availability)), [availability, currentState]);
  const possibleItems = useMemo(() => getPossibleNextItems(status, availability), [availability, status]);
  const possibleStateIds = useMemo(() => new Set(possibleItems.flatMap((item) => item.stateIds ?? [])), [possibleItems]);
  const [expandedStates, setExpandedStates] = useState<Set<DroneState>>(() => new Set());
  const [pan, setPan] = useState<PanState>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const [followCurrent, setFollowCurrent] = useState(true);

  const highlightedEdges = useMemo(() => {
    return new Set(
      DRONE_STATE_EDGES.filter((edge) => edge.from === knownCurrentState && possibleStateIds.has(edge.to)).map(edgeKey)
    );
  }, [knownCurrentState, possibleStateIds]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  const centerCurrentState = useCallback((targetZoom = zoomRef.current) => {
    if (!knownCurrentState) return;
    const viewport = viewportRef.current;
    const nodePoint = STATE_GRAPH_LAYOUT[knownCurrentState];
    const viewportWidth = viewport?.clientWidth || 760;
    const viewportHeight = viewport?.clientHeight || 360;

    setPan({
      x: viewportWidth / 2 - (nodePoint.x + CARD_WIDTH / 2) * targetZoom,
      y: viewportHeight / 2 - (nodePoint.y + CARD_HEIGHT / 2) * targetZoom
    });
  }, [knownCurrentState]);

  const scheduleFollowRecenter = useCallback(
    (delayMs = 120) => {
      if (!followCurrent) return;

      if (recenterFrameRef.current !== null) {
        window.cancelAnimationFrame(recenterFrameRef.current);
      }
      if (recenterTimerRef.current !== null) {
        window.clearTimeout(recenterTimerRef.current);
      }

      recenterFrameRef.current = window.requestAnimationFrame(() => {
        recenterFrameRef.current = null;
        centerCurrentState();
      });
      recenterTimerRef.current = window.setTimeout(() => {
        recenterTimerRef.current = null;
        centerCurrentState();
      }, delayMs);
    },
    [centerCurrentState, followCurrent]
  );

  useEffect(() => {
    setFollowCurrent(true);
  }, [status?.id, status?.state]);

  useEffect(() => {
    scheduleFollowRecenter();
  }, [expandedStates, scheduleFollowRecenter, status?.id, status?.state]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
      }
      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null;
        scheduleFollowRecenter(0);
      }, 80);
    });
    observer.observe(viewport);

    return () => {
      observer.disconnect();
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
      }
    };
  }, [scheduleFollowRecenter]);

  useEffect(() => {
    return () => {
      if (recenterFrameRef.current !== null) {
        window.cancelAnimationFrame(recenterFrameRef.current);
      }
      if (recenterTimerRef.current !== null) {
        window.clearTimeout(recenterTimerRef.current);
      }
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (followCurrent) {
      scheduleFollowRecenter(0);
    }
  }, [followCurrent, scheduleFollowRecenter]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    panStartRef.current = {
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      panX: pan.x,
      panY: pan.y
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = panStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;

    const nextPan = {
      x: start.panX + event.clientX - start.originX,
      y: start.panY + event.clientY - start.originY
    };
    setFollowCurrent(false);
    setPan(nextPan);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (panStartRef.current?.pointerId === event.pointerId) {
      panStartRef.current = null;
    }
  };

  const toggleExpanded = (state: DroneState) => {
    setExpandedStates((current) => {
      const next = new Set(current);
      if (next.has(state)) {
        next.delete(state);
      } else {
        next.add(state);
      }
      return next;
    });
  };

  const recenter = () => {
    setFollowCurrent(true);
    centerCurrentState();
  };

  const updateZoom = (nextZoom: number) => {
    setZoom(clampZoom(nextZoom));
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const handleNativeWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest("button, a, input, select, textarea, [role='button']")) return;
      event.preventDefault();

      setZoom((prev) => {
        const direction = event.deltaY < 0 ? 1 : -1;
        const next = clampZoom(prev + direction * ZOOM_STEP);
        const scaleRatio = next / prev;
        const viewportRect = viewport.getBoundingClientRect();
        const mouse = {
          x: event.clientX - viewportRect.left,
          y: event.clientY - viewportRect.top
        };

        setPan((currentPan) => ({
          x: mouse.x - (mouse.x - currentPan.x) * scaleRatio,
          y: mouse.y - (mouse.y - currentPan.y) * scaleRatio
        }));

        return next;
      });
    };

    viewport.addEventListener("wheel", handleNativeWheel, { passive: false });

    return () => {
      viewport.removeEventListener("wheel", handleNativeWheel);
    };
  }, []);

  const resetZoom = () => {
    setZoom(DEFAULT_ZOOM);
    setFollowCurrent(true);
    centerCurrentState(DEFAULT_ZOOM);
  };

  return (
    <section className="panel state-machine-panel">
      <div className="state-machine-heading">
        <div className="panel-heading">
          <GitBranch size={18} />
          <h2>State Machine</h2>
        </div>
        <div className="state-legend" aria-label="State machine legend">
          <span>
            <i className="legend-mark legend-current" />
            Current
          </span>
          <span>
            <i className="legend-mark legend-automatic" />
            Automatic
          </span>
          <span>
            <i className="legend-mark legend-command" />
            Command
          </span>
          <span>
            <i className="legend-mark legend-failure" />
            Failure/safety
          </span>
        </div>
      </div>

      {!knownCurrentState && status && (
        <div className="unknown-state-banner mt-4">Gateway reported an unknown state: {status.state}. Risky commands stay limited.</div>
      )}

      <div className="state-machine-workspace mt-4">
        <div className="state-graph-shell">
          <div className="state-graph-toolbar">
            <div className="state-zoom-controls" aria-label="State graph zoom controls">
              <button
                aria-label="Zoom out state graph"
                className="state-icon-button"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => updateZoom(zoom - ZOOM_STEP)}
                type="button"
              >
                <ZoomOut size={15} />
              </button>
              <span aria-label={`State graph zoom ${Math.round(zoom * 100)} percent`} className="state-zoom-value">
                {Math.round(zoom * 100)}%
              </span>
              <button
                aria-label="Zoom in state graph"
                className="state-icon-button"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => updateZoom(zoom + ZOOM_STEP)}
                type="button"
              >
                <ZoomIn size={15} />
              </button>
              <button className="state-reset-zoom-button" disabled={zoom === DEFAULT_ZOOM} onClick={resetZoom} type="button">
                Reset zoom
              </button>
            </div>
            <div className="state-follow-controls">
              <span className={`state-follow-status ${followCurrent ? "state-follow-active" : "state-follow-manual"}`}>
                {followCurrent ? "Following current" : "Manual view"}
              </span>
              <button
                className="state-recenter-button"
                data-recenter-target={knownCurrentState ?? undefined}
                disabled={!knownCurrentState}
                onClick={recenter}
                type="button"
              >
                <LocateFixed size={15} />
                Recenter current state
              </button>
            </div>
          </div>
          <div
            aria-label="Directed drone state graph. Drag to pan the graph."
            className="state-graph-viewport"
            onPointerCancel={handlePointerEnd}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            ref={viewportRef}
            role="region"
          >
            <div
              className="state-graph-canvas"
              style={{
                height: graphHeight,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                width: graphWidth
              }}
            >
              <svg aria-hidden="true" className="state-graph-edges" height={graphHeight} viewBox={`0 0 ${graphWidth} ${graphHeight}`} width={graphWidth}>
                {DRONE_STATE_EDGES.map((edge) => {
                  const active = highlightedEdges.has(edgeKey(edge));

                  return (
                    <path
                      className={`state-edge state-edge-${edge.kind} ${active ? "state-edge-active" : ""}`}
                      data-edge-from={edge.from}
                      data-edge-kind={edge.kind}
                      data-edge-to={edge.to}
                      d={edgePath(edge)}
                      key={edgeKey(edge)}
                      stroke={EDGE_STROKE[edge.kind]}
                    />
                  );
                })}
              </svg>

              {DRONE_STATE_NODES.map((node) => (
                <StateGraphNode
                  current={node.id === knownCurrentState}
                  expanded={expandedStates.has(node.id)}
                  highlight={highlightFor(node.id, knownCurrentState, automaticNext, commandDestinations, possibleStateIds)}
                  key={node.id}
                  node={node}
                  onToggle={toggleExpanded}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="possible-next" aria-label="Possible next state information">
          <h3>Next from current</h3>
          <div className="possible-next-list">
            {possibleItems.map((item) => (
              <article className={`possible-next-item possible-next-${item.kind}`} key={`${item.kind}-${item.label}-${item.detail}`}>
                <span>{item.label}</span>
                <p>{item.detail}</p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function StateGraphNode({
  node,
  highlight,
  current,
  expanded,
  onToggle
}: {
  node: DroneStateNode;
  highlight: string;
  current: boolean;
  expanded: boolean;
  onToggle: (state: DroneState) => void;
}) {
  const incoming = DRONE_STATE_EDGES.filter((edge) => edge.to === node.id);
  const outgoing = DRONE_STATE_EDGES.filter((edge) => edge.from === node.id);
  const point = STATE_GRAPH_LAYOUT[node.id];
  const detailsId = `state-details-${node.id}`;

  return (
    <article
      className={`state-graph-node state-graph-node-${node.severity} state-graph-node-${highlight} ${expanded ? "state-graph-node-expanded" : ""}`}
      data-current-state={current ? "true" : undefined}
      data-possible-state={highlight !== "muted" && !current ? "true" : undefined}
      data-state={node.id}
      style={{ left: point.x, top: point.y }}
    >
      <div className="state-graph-node-header">
        <div>
          <strong>{node.label}</strong>
          <StateNodeBadge current={current} highlight={highlight} severity={node.severity} />
        </div>
        <button
          aria-controls={detailsId}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${node.label} state details`}
          className="state-node-toggle"
          onClick={() => onToggle(node.id)}
          type="button"
        >
          <ChevronDown size={15} />
        </button>
      </div>
      {expanded && (
        <div className="state-graph-node-details" id={detailsId}>
          <p>{node.description}</p>
          <dl>
            <div>
              <dt>ID</dt>
              <dd>{node.id}</dd>
            </div>
            <div>
              <dt>Severity</dt>
              <dd>{node.severity}</dd>
            </div>
            <div>
              <dt>Incoming</dt>
              <dd>{formatEdges(incoming, "from")}</dd>
            </div>
            <div>
              <dt>Outgoing</dt>
              <dd>{formatEdges(outgoing, "to")}</dd>
            </div>
          </dl>
        </div>
      )}
    </article>
  );
}

function StateNodeBadge({ current, highlight, severity }: { current: boolean; highlight: string; severity: string }) {
  if (current) return <span className="state-graph-node-badge state-graph-node-badge-current">Current</span>;
  if (highlight === "command") return <span className="state-graph-node-badge state-graph-node-badge-command">Command</span>;
  if (highlight === "automatic") return <span className="state-graph-node-badge state-graph-node-badge-automatic">Next</span>;
  if (highlight === "possible") return <span className="state-graph-node-badge state-graph-node-badge-possible">Possible</span>;
  if (severity === "warning" || severity === "danger" || severity === "terminal") {
    return <span className={`state-graph-node-badge state-graph-node-badge-${severity}`}>{severity}</span>;
  }
  return null;
}

function formatEdges(edges: DroneStateEdge[], direction: "from" | "to") {
  if (edges.length === 0) return "None";
  return edges.map((edge) => `${edge.kind}${edge.label ? `: ${edge.label}` : ""} ${direction === "from" ? "from" : "to"} ${edge[direction]}`).join(", ");
}

function edgeKey(edge: DroneStateEdge) {
  return `${edge.from}-${edge.to}-${edge.kind}-${edge.label ?? ""}`;
}

function edgePath(edge: DroneStateEdge) {
  const from = STATE_GRAPH_LAYOUT[edge.from];
  const to = STATE_GRAPH_LAYOUT[edge.to];
  const start = {
    x: from.x + CARD_WIDTH,
    y: from.y + CARD_HEIGHT / 2
  };
  const end = {
    x: to.x,
    y: to.y + CARD_HEIGHT / 2
  };

  if (edge.kind === "recovery") {
    const returnY = Math.min(start.y, end.y) - 170;
    return `M ${from.x} ${start.y} C ${from.x - 210} ${start.y}, ${end.x - 210} ${returnY}, ${end.x} ${end.y}`;
  }

  if (edge.kind === "failure" || edge.kind === "safety") {
    const sourceX = from.x + CARD_WIDTH / 2;
    const targetX = to.x + CARD_WIDTH / 2;
    return `M ${sourceX} ${from.y + CARD_HEIGHT} C ${sourceX} ${from.y + 150}, ${targetX} ${to.y - 120}, ${targetX} ${to.y}`;
  }

  if (Math.abs(start.x - end.x) < CARD_WIDTH + 40) {
    const sourceX = from.x + CARD_WIDTH / 2;
    const targetX = to.x + CARD_WIDTH / 2;
    return `M ${sourceX} ${from.y + CARD_HEIGHT} C ${sourceX} ${from.y + 130}, ${targetX} ${to.y - 90}, ${targetX} ${to.y}`;
  }

  if (to.x < from.x) {
    const arc = Math.max(64, Math.abs(to.x - from.x) / 3);
    return `M ${from.x} ${start.y} C ${from.x - arc} ${start.y}, ${to.x - arc} ${end.y}, ${end.x} ${end.y}`;
  }

  const bend = Math.max(42, Math.abs(to.x - from.x) / 2);
  return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
}

function highlightFor(
  state: DroneState,
  currentState: DroneState | null,
  automaticNext: Set<DroneState>,
  commandDestinations: Set<DroneState>,
  possibleStateIds: Set<DroneState>
) {
  if (state === currentState) return "current";
  if (commandDestinations.has(state)) return "command";
  if (automaticNext.has(state)) return "automatic";
  if (possibleStateIds.has(state)) return "possible";
  return "muted";
}

function clampZoom(zoom: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(2))));
}

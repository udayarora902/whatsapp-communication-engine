'use client';

import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import { memo } from 'react';
import type { TransitEdge as TransitEdgeType } from '../graph';

// Connectors follow transit diagram discipline: straight runs that bend only at right angles,
// no curves. Error paths are dashed in the critical colour so failure routes read at a glance.
export const TransitEdge = memo(function TransitEdge(props: EdgeProps<TransitEdgeType>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, label } = props;
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 0,
    offset: 18,
  });
  const isError = data?.when === 'error';
  const stroke = isError ? 'var(--color-critical)' : selected ? 'var(--color-spot)' : 'var(--color-ink-soft)';
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={16}
        style={{ stroke, strokeWidth: selected ? 2.5 : 1.75, strokeDasharray: isError ? '5 4' : undefined }}
      />
      {label ? (
        <EdgeLabelRenderer>
          <span
            className="nodrag nopan pointer-events-none absolute bg-paper px-1 text-2xs font-semibold uppercase tracking-wide text-ink-soft [font-stretch:80%]"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {String(label)}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

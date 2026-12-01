import { useEffect, useRef } from 'react';
import { useFarm } from '../context/FarmContext';
import { importSlicerJob } from '../utils/slicerBridge';
import type { BridgeJob } from '../types/bridge';

/**
 * Records prints coming from the slicer bridge (Orca/Prusa post-processing hook).
 * Only the desktop app exposes the bridge; in a browser this is a no-op.
 */
export function useSlicerBridge(): void {
  const { state, dispatch } = useFarm();
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const api = window.printfarm?.bridge;
    if (!api) return;

    return api.onJob((job: BridgeJob) => {
      const result = importSlicerJob(job, stateRef.current);
      if (!result.order) {
        dispatch({ type: 'toast', kind: result.kind, message: result.message, detail: result.detail });
        return;
      }
      // upsertOrder starts the printer countdown; finishing the job deducts the spool.
      dispatch({ type: 'upsertOrder', order: result.order });
      dispatch({ type: 'toast', kind: result.kind, message: result.message, detail: result.detail });
    });
  }, [dispatch]);
}

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDisplayModeController,
  type DisplayModeController,
} from '../lib/hudControllers';
import type { HudDisplayMode } from '../types';

/**
 * React hook wrapping DisplayModeController so Camera HUD Mode and
 * Full-Screen Vision Mode switch instantly without resetting camera state.
 */
export function useDisplayModeController(initialMode: HudDisplayMode = 'camera_hud') {
  const controllerRef = useRef<DisplayModeController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createDisplayModeController(initialMode);
  }

  const [displayMode, setDisplayMode] = useState<HudDisplayMode>(() =>
    controllerRef.current!.getCurrentDisplayMode(),
  );

  useEffect(() => {
    const controller = controllerRef.current!;
    return controller.subscribe(setDisplayMode);
  }, []);

  const switchToCameraHUD = useCallback(() => {
    controllerRef.current!.switchToCameraHUD();
  }, []);

  const switchToFullScreenVision = useCallback(() => {
    controllerRef.current!.switchToFullScreenVision();
  }, []);

  const toggleDisplayMode = useCallback(() => {
    return controllerRef.current!.toggleDisplayMode();
  }, []);

  const getCurrentDisplayMode = useCallback(() => {
    return controllerRef.current!.getCurrentDisplayMode();
  }, []);

  return {
    displayMode,
    switchToCameraHUD,
    switchToFullScreenVision,
    toggleDisplayMode,
    getCurrentDisplayMode,
  };
}

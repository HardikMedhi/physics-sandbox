import type { SceneEditor } from './sim/sceneEditor';
import type { SimulationController } from './sim/controller';

/** What the main window exposes to pop-out windows (same origin). */
export interface SandboxHost {
  readonly sim: SimulationController;
  readonly editor: SceneEditor;
}

declare global {
  interface Window {
    physicsSandbox?: SandboxHost;
  }
}

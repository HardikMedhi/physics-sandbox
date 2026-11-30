import { initPhysics } from '../src/physics/engine';

// Load the physics engine's WebAssembly once for all tests.
await initPhysics();

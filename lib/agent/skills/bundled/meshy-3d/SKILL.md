---
name: meshy-3d
description: Generate and wire 3D models (.glb) with the connected Meshy 3D MCP connector for Three.js games, scenes, and web apps.
---

# Meshy 3D in OpenLen

Use this skill when the user wants 3D characters, props, vehicles, or environment pieces generated with their connected **Meshy 3D** MCP server (`mcp__meshy__*`).

## Workflow

1. **Prompt for game-ready assets.** Ask Meshy for clean silhouettes, centered ground pivot, and low-poly / game-ready topology so the model runs smoothly in Three.js (`WebGLRenderer`). Avoid overly dense meshes when building real-time games.
2. **Handle async generation cleanly.** Meshy generation jobs take time (often 30–90 seconds). Start the task, check its status until it succeeds, and retrieve the `.glb` download URL. Do not fabricate a model or URL while a task is still running.
3. **Save under `/models/`.** Download the `.glb` file into `/models/<slug>.glb` (never `/assets/`, which is reserved in OpenLen). Keep filenames lowercase kebab-case.
4. **Load and normalize in Three.js:**
   - Import `GLTFLoader` from `three/examples/jsm/loaders/GLTFLoader.js` (or `three/addons/loaders/GLTFLoader.js` depending on the installed `three` version).
   - After loading `gltf.scene`, compute its bounding box with `new THREE.Box3().setFromObject(root)`, scale uniformly to the target world height, and shift its bottom center to `y = 0` so it sits cleanly on the ground.
   - Add proper lighting (`HemisphereLight` + `DirectionalLight`, or `PMREMGenerator` environment) so PBR textures from Meshy do not render dark.
5. **Verify visually.** Use `view_page` / `use_page` to confirm the `.glb` loaded with no console errors, sits at the right scale and orientation, and has readable lighting.

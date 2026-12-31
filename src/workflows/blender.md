# Grounded Cartwheel → Blender workflow

Use this workflow by default when a user asks to turn Cartwheel motion into a Blender scene. The MCP prompt is `grounded_blender_scene`; this guide is also available at `cartwheel://workflows/blender`. The package includes the approved example scripts and four generated BVH motions under `examples/blender/`.

## Start with a working scene

For a packaged install, copy the bundled `examples/blender` directory into the task's writable workspace before editing or rendering, keeping its scripts and `assets` directory together. A writable repository checkout can use the examples directly.

For an explicit reproduction of the bundled gallery, use the bundled motions without making API calls. Choose `after-hours` (two dances and a DJ), `garden` (tai chi), or `moon` (walking along a circular route). Build a preview first:

```sh
python3 /path/to/cartwheel-mcp/examples/blender/render_examples.py \
  --blender /Applications/Blender.app/Contents/MacOS/Blender \
  --device METAL --example all --preview-only
```

Use the actual Blender executable on the user's machine. The scripts target Blender 5.2. Select a supported Cycles device; use `CPU` when appropriate. The command builds editable scenes and preview images, then verifies grounding and pose continuity. Python 3 and FFmpeg are required for the complete movie workflow.

For a new generated performance, first use `list_characters` to select an accessible character. Submit `generate_motion` once with Swing Choreo (`requestedModel: "swing_choreo"`; `"scoot"` remains accepted) by default, a prompt, and complete BVH export settings. Set `swingChoreoProperties.duration` to a whole number from 5 to 15 seconds, or omit it for 8 seconds. For a group, describe all performers' actions and interactions in one prompt. Each prompt creates an independent scene, and Choreo infers one to four performers per scene rather than guaranteeing a particular cast size.

Poll `get_batch`, then retrieve every page of `list_batch_motions` with the returned batch ID and `limit`. Generation consumes credits; polling must not resubmit the generation. For Choreo, inspect each returned `variations` entry and its `outputs` by `actorIndex`. Use the actor's available BVH export; report missing outputs rather than substituting the primary BVH for another actor. Download with the client's authorized local file tools, and keep signed URLs and raw API responses out of published files. Use the file in the scene's `animate_bot` call or replace the matching example asset. For interactions, import the actors together with their relative root translation and timing intact; do not center or shift them independently.

## New stories use new Cartwheel performances

For a new scene or story, generate Cartwheel performances for its main character actions. A request for a different aesthetic is not permission to silently reuse unrelated dance clips, and a narrative request is not satisfied by replacing generated acting with procedural Blender poses. Use Blender for sets, cameras, editing, prop animation, and limited contact corrections around the generated performance.

Break the story into short acting beats, generate each take, and inspect its actual motion before committing to shot timing or prop placement. If a take performs the wrong action, revise the prompt and generate a replacement. Preserve source travel, weight shifts, timing, and independent head motion. Keep hand-contact IK confined to the grasp; it must not replace the full-body performance. Camera cuts can separate takes without inventing a long procedural transition.

Save the exact prompt, model, duration, motion ID, source asset, and shot assignment in a local provenance manifest. Keep credentials, signed asset URLs, and raw service responses out of published material. Explain what Cartwheel generated and what Blender authored when delivering the film. If generation is unavailable, report that limitation before presenting an authored substitute as a Cartwheel demo.

## Retarget without destroying contact

The default adapter is `examples/blender/motion.py`. Reuse it for these native Cartwheel rigs:

1. Read the BVH frame time and sample it at the scene's 24 fps. The gallery is eight seconds long and uses the native Cartwheel joint names.
2. Preserve the source's horizontal travel. Recenter by a constant offset; do not subtract the moving pelvis from an otherwise travelling performance.
3. For an authored route, advance by accumulated source travel distance and transform the pose along the route before solving contact. The lunar route is Blender placement, not a path or pose constraint sent to the motion model.
4. Detect stance from source ankle height and speed. The same detector adapts its speed threshold to source root speed across all examples.
5. Blend toward shoe-center anchors with symmetric Gaussian contact weights, using a 60 ms sigma. Smooth the transition into and out of contact and allow natural pivots.
6. Use the original knee bend plane for two-bone IK. Keep a small bend reserve near full extension and smoothly anticipate pelvis lowering so a contact change does not snap the knee or body.
7. Derive shoe yaw from the source ankle rotation's vertical-axis twist. Unwrap and smooth it. Projecting a nearly vertical toe directly onto the floor creates spurious yaw flips.
8. Keep the floor at the actual sole height and place props clear of the restored travel. The DJ's feet stay planted while its upper body performs.

Do not replace this with hard contact switches, shoulder-driven shoe rotation, per-clip foot patches, or an independently timed path. The adapter handles stylized native-rig examples on a flat floor; arbitrary rigs, terrain, and different clip durations require corresponding scene and validation work.

## Finish the characters for the intended aesthetic

Treat the bundled primitive characters as retargeting examples. For a custom film, develop the silhouettes, faces, clothing and materials into finished character models. Use continuous deforming surfaces where visible joint segments would undermine the aesthetic. Fit seams, eyelids and other details to the modeled surface; inspect for floating details, hard deformation creases and coarse paint masks in close-ups. Validate the new skin against the generated joint drivers so a modeling pass does not change the performance. Review both a character portrait and the actual story camera views before rendering the full edit.

## Check motion before the final render

The example driver runs `verify_motion.py` before rendering the movies. It checks source-rotation yaw extraction, Gaussian transitions, IK segment lengths and knee direction, established-contact shoe drift, floor clearance, foot turns, knee acceleration, and the DJ's planted feet. To check existing scenes directly:

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
  --python-exit-code 1 --python /path/to/cartwheel-mcp/examples/blender/verify_motion.py
```

Inspect a moving preview as well. A low foot-sliding score alone does not establish good motion: look for knee pops, suction-like touchdown, foot flips, abrupt pelvis movement, hovering, and prop intersections. Compare the corrected performance with the source when diagnosing a regression. Preserve user-requested review gates before publishing.

## Render and deliver

Run the same `render_examples.py` command without `--preview-only` for the final movies. It uses the approved contact workflow automatically, checks the scenes, renders Cycles frame sequences, and encodes MP4s. After Hours is 1920 × 1200 with original music; Garden and Moon are 1600 × 1000. All are eight seconds at 24 fps. Output files are written beside the example scripts and are overwritten on rebuild; save user-edited scenes separately.

Return the movie and editable scene paths, mention the validation performed, and describe any remaining limitations. The server supplies API tools and this workflow; Blender execution and local file access remain with the MCP client's authorized tools. No shell execution, general filesystem access, or additional API endpoints are exposed by the server.

## Other formats

FBX and GLB downloads can carry shape-key animation outside 0 to 1. Comic Physical and legacy Comic 4.5 GNMHR facial weights (`gnm_expr_*`, `gnm_id_*`) are signed, typically between -5 and +5, and 0 is neutral. Blender keeps the keyframes but clamps playback to each shape key's slider range, which defaults to 0 to 1:

1. FBX: import with `bpy.ops.import_scene.fbx` (File > Import > FBX (.fbx) (Legacy)), which widens every slider to fit. The default FBX importer in Blender 5.1 through 5.3 does not.
2. GLB: the glTF importer widens each slider only to the first keyframe. After import, set every animated shape key's `slider_min` and `slider_max` to cover its own F-curve range. The same step repairs an FBX imported with the default importer.

Never rescale, clamp or remap the weights to 0 to 1. Confirm that a shape key with negative keys evaluates negative before rendering. Blender's hard slider limit is -10 to +10; report any weight beyond it.

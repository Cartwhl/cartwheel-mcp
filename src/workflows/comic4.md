# Comic Physical and Comic 4 performance capture in Blender

Use this workflow when the user supplies a video or asks for captured body and facial performance. Both models support one to four people. The source performance, capture, character finishing and Blender cinematography are separate stages; preserve their provenance.

## Prepare and upload

Select a video the user has authorized you to process. Inspect the entire clip. Choose a continuous shot with visible bodies, readable faces, and little occlusion. Video references must be at most 30 seconds and smaller than 250 MB. Measure duration, resolution and frame rate with the client's media tools; metadata is not a substitute for inspecting the actual file.

Call `create_media_upload` with the video's extension, name, duration and resolution. This registers upload slots but does not transfer bytes. Use the client's authorized local file tools to PUT the selected video to its returned `mediaUploadURL`. The bundled `upload-video.mjs` helper can perform this transfer using a private saved JSON response. Do not send a Cartwheel API key to a storage URL. A successful PUT is required before capture submission. Keep raw responses and signed URLs private.

If the user provides camera animation for the shot, register a separate `fbx`, `usda` or `ma` file in `create_media_upload` using its own name and extension. Omit video metadata for the camera. PUT the camera bytes to the camera's own `mediaUploadURL` without an API key. Submit only after both PUTs succeed, or use existing accessible media IDs for already uploaded files. `get_media` can inspect a known ID's file extension but slot registration is not proof of upload. A client without a file PUT capability needs an already uploaded camera media ID or an authorized local upload step; the ChatGPT-only `import_video` tool does not accept a camera attachment.

## Capture once and track the batch

Use `list_characters` to select an accessible export character. Call `generate_motion_from_video` with the uploaded `mediaIDs`, `comicModel: "comic-physical"` by default (use `"comic4"` for looping or explicit Comic 4 requests), the intended `numPeople`, `facialCapture: true` when faces are needed, and complete `exportSettings`. Use `moveInPlace: false`, `frameStepSize: 1`, consistent axes, and the same frame rate for every actor. Leave loop disabled for a faithful reference comparison. Hand-pose presets and static face expressions are not part of this capture tool.

Both models accept optional camera pairings as `cameraMediaByVideoMediaID: { "media-video": "media-camera" }`, using the actual uploaded IDs. Include each paired video in `mediaIDs`, never the camera. Omit map entries for unpaired videos, and do not pair camera files with still images.

Generation consumes credits. Submit once and save the batch ID. Acceptance is an intermediate step, not completion of the user's generation request: continue checking `get_batch` until terminal success or failure. Space checks using `estimatedSecondsWaitTime` when available rather than a tight loop. After a terminal status, retrieve every page of `list_batch_motions` using `limit` and pagination; inspect failed items as well as successful ones, keep each item's complete output arrays, and present every captured performer's available results and requested previews using its original index. If requested outputs are still pending, continue spaced status/output checks within the client's execution limits. Do not discard missing or failed performers or regenerate to obtain results.

If client execution limits require stopping while pending, explicitly say monitoring paused, retain the batch ID and explain how to resume checking that existing batch. Do not imply background monitoring. A timeout does not mean submission failed: inspect recent batches/motions before considering another generation. `get_motion` retrieves the primary motion or a requested body retarget; it does not replace the batch listing for multi-person and facial exports.

## Preserve all actors, faces and the camera

The `list_batch_motions` items are retained without removing fields. Keep the original array indices, including missing slots:

- `bvhURL` is a primary body motion; `bvhURLs` can contain additional body motions. It is not the full facial performance.
- `exportURLs` and `exportFilenames` align by export slot. A null URL means that export is not ready, not that the actor can be discarded.
- `faceURLs[i].bvhURL` is the API's existing field name for that person's **MHR FBX**. Save it as FBX and inspect its meshes, shape keys and animation; do not parse it as body BVH.
- `mhrBvhURLs` and `mhrIdentityJsonURLs` align by output index. Their identity, height and morph data must be applied to a compatible MHR asset. Comic Physical and legacy Comic 4.5 batches report `modelProperties.characterType: "GNMHR"` in `get_batch`: their pairs belong on the GNMHR asset (`char-upload-GNMHR`, MHR's body and skeleton with a GNM head). A missing `characterType` means MHR.
- `cameraFbxURL`, when present, is the output camera FBX. Import it to verify alignment against the source clip and any supplied camera animation; do not imply it contains unobserved scene geometry.
- `sourceVideoMediaID` can be resolved with `get_media` for the reference video.

For a different body character, call `get_motion` with its accessible `characterID` and the capture's zero-based `bodyIndex` (0, 1, 2, or 3 as available). The second performer needs `bodyIndex: 1`; repeatedly downloading index 0 creates duplicate performances. Match `downloadType` to the character asset: `gltf` for GLB/GLTF or `fbx` for FBX. These body retargets do not replace the captured MHR facial data.

Do not mix body exports and camera/MHR data until their units, axes, frame rate and start time have been verified. Import everyone into one coordinate frame and preserve relative scale and root translation. Do not center, floor-shift, time-stretch or auto-fit each performer independently. Apply any necessary shared scene transform to all performers and the captured camera together.

The bundled `import_capture.py` imports MHR FBXs and their camera into Blender 5 with a common parent and retains body, hand and facial animation. Compare source and imported timing at several anchors. If the body and camera exports have different sample cadences, its explicit time-scale options can correct the verified discrepancy for all relevant channels together. Do not apply a guessed or universal factor. See the example README for the observed 537-body-sample / 269-reference-frame case.

Use the captured facial animation on a compatible face rig. A body-only retarget onto another character does not automatically transfer facial shape keys. Verify a close-up against the source before claiming face capture in the final scene. Keep manual cleanup limited and documented; do not replace a failed captured performance with authored animation while presenting it as capture.

GNMHR facial shape keys (`gnm_expr_*` and `gnm_id_*`) carry signed weights, typically between -5 and +5, and 0 is neutral. Blender imports the keyframes intact but clamps playback to each shape key's slider range, which defaults to 0 to 1. For FBX, import with `bpy.ops.import_scene.fbx` (File > Import > FBX (.fbx) (Legacy)), which widens every slider to its animated and default values; the default FBX importer in Blender 5.1 through 5.3 does not. For GLB, Blender's glTF importer widens each slider only to the first keyframe, so after import set every animated shape key's `slider_min` and `slider_max` to cover its own F-curve range. The same widening repairs an FBX that went through the default importer. Never rescale, clamp or remap the weights to 0 to 1. Before claiming the face, confirm that a shape key with negative keys has a negative `slider_min` and evaluates negative at that frame. Blender's hard slider limit is -10 to +10; report any weight beyond it instead of letting it clip.

## Build and review the scene

First render a low-cost source-aligned view and an alternate camera view of the actual capture. Check identity continuity, performer spacing, foot sliding, body intersections, wrist orientation and expression timing throughout the shot. Foot corrections must preserve the pair's shared world placement; reuse the Gaussian contact principles from `cartwheel://workflows/blender` only where applicable to the imported rig.

Finish character silhouettes, clothing and materials after the capture is usable. Review portraits and bent-limb poses before rendering a full edit. A clean performance with a new viewpoint is the core demonstration; source video projection is not a substitute for animated 3D characters.

For MHR knees that collapse in a deep crouch, inspect the exported corrective data before repainting weights or adding IK. The 72 facial shapes do not include MHR's nonlinear body pose correctives. The bundled `examples/comic4/mhr_knees.py` restores the official LOD1 knee blends from separately downloaded MHR assets after checking topology, axes and scale. It compiles the native model into Blender shape keys and drivers with a smooth spatial falloff, retaining the captured motion. Keep the original linear skinning; do not stack another volume-preservation pass over the native correction. Transfer the same corrective deltas to clothing with verified source vertex IDs. Verify the saved drivers across motion extremes, including an unkeyed pose edit, and inspect both knees in the encoded animation. See the example README for setup and compatibility requirements.

Show the source and captured performance in sync, then move the Blender camera to a clearly different angle. Keep any freeze, replay, cut or speed change explicit. Scrub the entire camera path for near-lens foliage, pillars or other geometry that obscures the performers. Inspect the revealed geometry and contacts, and verify the final encoded movie across every cut and motion extreme. Record the source clip and trim, capture model/settings, media and motion IDs, selected exports, manual adjustments, character credits and camera work locally. Exclude keys, signed URLs and internal infrastructure from public material. Preview before publishing when the user requests it.

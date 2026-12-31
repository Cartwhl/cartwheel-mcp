import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { definitions, executeTool, origins, projectToolOutput, JSON_LIMIT, isProcessingTool, toolRequest,
  ResponseTooLargeError, SceneListTooLargeError } from '@cartwhl/mcp-server/tool-executor';
import { definitions as localDefinitions } from '../src/server.mjs';

test('stable CJS and ESM executor export shares the local catalog and preserves deep imports', async () => {
  const require = createRequire(import.meta.url);
  assert.equal(require('@cartwhl/mcp-server/tool-executor').executeTool, executeTool);
  assert.equal((await import('@cartwhl/mcp-server/src/server.mjs')).definitions, definitions);
  assert.equal(require('@cartwhl/mcp-server/src/tool-executor/index.cjs').definitions, definitions);
  assert.equal(require('@cartwhl/mcp-server/src/tools.json'), require('@cartwhl/mcp-server/src/tool-executor/tools.json'));
  assert.equal(localDefinitions, definitions);
  assert.equal(definitions.length, 33);
});

test('get_account reads the authenticated organization and exposes only validated account fields', async () => {
  const tool = definitions.find(item => item.name === 'get_account');
  assert.equal(tool.path, '/account');
  assert.equal(tool.method, 'GET');
  assert.deepEqual(tool.inputSchema, { type: 'object', properties: {}, required: [], additionalProperties: false });
  assert.deepEqual(tool.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
  const responses = [
    { planType: 'team', currentCredits: 0, allowedNumBatches: 3, allowedNumBatchSize: 10 },
    { planType: 'team', currentCredits: -1.25, allowedNumBatches: 3, allowedNumBatchSize: 10 },
  ];
  for (const account of responses) {
    let calls = 0;
    const output = await executeTool('get_account', {}, { apiKey: 'SECRET', requestJSON: async (url, init) => {
      calls++;
      assert.equal(new URL(url).pathname, '/account');
      assert.equal(init.method, 'GET');
      assert.equal(init.headers['x-api-key'], 'SECRET');
      assert.equal(init.body, undefined);
      return { ...account, apiKey: { projectKeyID: 'private-id', projectKeyLast4Digits: '1234', organizationID: 'private-org' }, unknown: 'private' };
    } });
    assert.deepEqual(output, account);
    assert.equal(calls, 1);
  }
  for (const value of [
    { currentCredits: 0, allowedNumBatches: 1, allowedNumBatchSize: 1 },
    { planType: 'team', currentCredits: '1', allowedNumBatches: 1, allowedNumBatchSize: 1 },
    { planType: 'team', currentCredits: Infinity, allowedNumBatches: 1, allowedNumBatchSize: 1 },
    { planType: 'team', currentCredits: 1, allowedNumBatches: 1.5, allowedNumBatchSize: 1 },
  ]) assert.throws(() => projectToolOutput('get_account', value), /Invalid upstream data/);
  assert.throws(() => toolRequest('get_account', { organizationID: 'private-org' }), /Invalid tool arguments/);
});

test('canonical retarget classification, output safety and transport byte bounds are shared', async () => {
  const args = { motionID: 'motion:1', characterID: 'character:1', bodyIndex: 1, fps: 23.976, downloadType: 'bvh' };
  assert.equal(isProcessingTool('get_motion', { motionID: args.motionID }), false);
  assert.equal(isProcessingTool('get_motion', args), true);
  assert.equal(definitions.find(tool => tool.name === 'get_motion').annotations.readOnlyHint, false);
  let calls = 0;
  const asset = 'https://assets.getcartwheel.com/retarget.bvh?signature=private';
  const output = await executeTool('get_motion', args, { apiKey: 'SECRET', requestJSON: async (url, init, remaining) => {
    calls++;
    assert.equal(new URL(url).pathname, '/motion/motion%3A1');
    assert.equal(new URL(url).searchParams.get('characterID'), args.characterID);
    assert.equal(new URL(url).searchParams.get('bodyIndex'), '1');
    assert.ok(remaining > 30000 && remaining <= 35000);
    return { bvhURL: asset, durationSeconds: 3.5, apiKey: 'SECRET', rigType: 'axel', bvhRigType: 'axel', title: 'preview', previewOutputs: [] };
  } });
  assert.equal(calls, 1);
  assert.deepEqual(output, { bvhURL: asset, durationSeconds: 3.5 });
  for (const value of [{ bvhURL: asset + '&key=SECRET' }, { status: 'Bearer private' }]) {
    assert.throws(() => projectToolOutput('get_motion', value, ['SECRET']), /Credential reflection/);
  }
  assert.deepEqual(projectToolOutput('get_motion', { bvhURL: 'https://evil.example/file', bvhURLs: [asset, 'http://assets.getcartwheel.com/file', null] }),
    { bvhURLs: [asset, null, null] });
  await assert.rejects(executeTool('get_motion', { motionID: 'm1' }, { apiKey: 'SECRET',
    fetchImpl: async () => new Response(' '.repeat(JSON_LIMIT + 1)) }), /Response too large/);
  assert.throws(() => toolRequest('get_motion', { motionID: 'm1', characterID: '../escape' }));
});

test('get_motion requests QPOS for an explicit character and projects only a safe QPOS link', async () => {
  const args = { motionID: 'motion:1', characterID: 'robot:1', downloadType: 'qpos', bodyIndex: 1 };
  assert.throws(() => toolRequest('get_motion', { motionID: args.motionID, downloadType: 'qpos' }), /Invalid tool arguments/);
  const motion = { motionID: args.motionID, status: 'COMPLETED', bvhURL: 'https://assets.getcartwheel.com/source.bvh' };
  const qposURL = 'https://cartwheel-mogen-resources-staging.s3.us-east-1.amazonaws.com/result.npz?X-Amz-Signature=synthetic';
  let calls = 0;
  const output = await executeTool('get_motion', args, { apiKey: 'SECRET', environment: 'staging',
    requestJSON: async (target, init) => {
      calls++;
      const url = new URL(target);
      assert.equal(url.origin, origins.staging);
      assert.equal(url.pathname, '/motion/motion%3A1');
      assert.deepEqual(Object.fromEntries(url.searchParams), { characterID: 'robot:1', downloadType: 'qpos', bodyIndex: '1' });
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      return { ...motion, qposURL, qposS3Key: 'private/storage/key' };
    } });
  assert.equal(calls, 1);
  assert.deepEqual(output, { ...motion, qposURL });
  for (const unsafe of [null, 'not a URL', 'http://assets.getcartwheel.com/result.npz',
    'https://assets.getcartwheel.com.evil.example/result.npz', 'https://user@assets.getcartwheel.com/result.npz',
    'https://assets.getcartwheel.com:8443/result.npz']) {
    assert.deepEqual(projectToolOutput('get_motion', { ...motion, qposURL: unsafe }), motion);
  }
  assert.throws(() => projectToolOutput('get_motion', { ...motion, qposURL: qposURL + '&key=SECRET' }, ['SECRET']),
    /Credential reflection/);
});

test('executor accepts only explicit fixed origins, with credentials and audit supplied by the caller', async () => {
  for (const environment of ['staging', 'production']) {
    let calls = 0;
    await executeTool('create_scene', { sceneName: 'Review', motions: [{ motionID: 'motion-1' }] }, {
      apiKey: 'SECRET', environment, createdByUser: 'user-authenticated', fetchImpl: async (url, init) => {
        calls++;
        assert.equal(url.origin, origins[environment]); assert.equal(init.redirect, 'error');
        assert.equal(init.headers['x-api-key'], 'SECRET');
        assert.equal(JSON.parse(init.body).createdByUser, 'user-authenticated');
        return Response.json({ sceneID: 'scene-1', objects: {} });
      },
    });
    assert.equal(calls, 1);
  }
  await assert.rejects(executeTool('list_characters', {}, { apiKey: 'secret', environment: 'https://evil.example' }));
});

test('character pagination preserves pending null assets and the explicit terminal token', async () => {
  const pending = { jobID: 'pending-1', characterName: 'Pending', uploadStatus: 'PENDING', fileExtension: null,
    characterFileURL: null, thumbnailURL: null, configURL: null, tempConfigURL: null };
  const pages = [{ characters: [pending], nextToken: 'page-2' }, { characters: [], nextToken: null }];
  let calls = 0;
  let nextToken;
  do {
    const expected = pages[calls];
    const page = await executeTool('list_characters', nextToken ? { nextToken } : {}, { apiKey: 'SECRET', fetchImpl: async url => {
      assert.equal(url.searchParams.get('nextToken'), nextToken ?? null);
      calls++;
      return Response.json(expected);
    } });
    assert.deepEqual(page, expected);
    nextToken = page.nextToken;
  } while (nextToken);
  assert.equal(calls, 2);
  const unsafe = projectToolOutput('list_characters', { characters: [{ ...pending, characterFileURL: 'https://evil.example/mesh' }], nextToken: null });
  assert.deepEqual(unsafe.characters, [pending]);
  assert.throws(() => projectToolOutput('list_characters', { characters: [{ ...pending, characterName: 'SECRET' }] }, ['SECRET']), /Credential reflection/);
});

test('public API response fields survive typed projection while nested metadata and unsafe URLs do not', () => {
  const url = 'https://assets.getcartwheel.com/file?signature=private';
  const listing = { jobID: 'motion-1', title: 'Duet', cameraJsonURL: url, cwmsURL: url,
    faceURLs: [null, { bvhURL: url, jsonURL: url }],
    actorOutputs: [{ outputIndex: 1, targetID: 'actor-2', kind: 'person', actorLabel: 'Second actor', selectionRevision: 2 }],
    outputs: [null, { actorIndex: 1, bvhURL: url, mhrIdentityJsonURL: url }],
    export_urls: [null, url], export_filenames: [null, 'actor-2.fbx'], bvh_urls: [null, url] };
  const samples = {
    list_motions: { items: [listing] },
    list_batch_motions: { items: [{ ...listing, variations: [listing] }] },
    get_motion: { motionID: 'motion-1', sourceBvhURL: url, errorMessage: 'Motion still processing' },
    search_motions: { items: [], categoryInformation: [{ category: 'Locomotion', docCount: 4,
      subcategories: [{ subcategory: 'Walking', docCount: 4, tags: [{ tag: 'slow', docCount: 2 }] }] }] },
    get_character: { characterID: 'character-1', characterFileURL: null, characterFbxURL: null, baseFbxURL: null,
      baseGlbURL: null, referenceImageURL: url, thumbnailURL: null, rotationOffsets: { head: [0, 0, 0] } },
    get_batch: { batchID: 'batch-1', status: 'IN_PROGRESS', batchName: 'Duet', downloadURL: null,
      exportSettings: { characterID: 'character-1', includeMesh: true, moveInPlace: 'false' },
      modelProperties: { comicModel: 'comic4', numPeople: 2 }, numPeopleByMediaID: { 'media-1': 2 } },
  };
  for (const [name, sample] of Object.entries(samples)) {
    assert.deepEqual(projectToolOutput(name, { ...sample, createdBy: 'private-creator', apiKey: 'SECRET' }), sample, name);
  }
  const dirty = structuredClone(listing);
  dirty.actorOutputs[0].apiKey = 'SECRET';
  dirty.outputs[1].bvh = 'private/storage/key';
  dirty.faceURLs[1].jsonURL = 'https://evil.example/face.json';
  assert.throws(() => projectToolOutput('list_motions', { items: [dirty] }), /Invalid asset URL/);
  dirty.faceURLs[1].jsonURL = url;
  assert.deepEqual(projectToolOutput('list_motions', { items: [dirty] }), samples.list_motions);
  assert.throws(() => projectToolOutput('search_motions', { items: [], categoryInformation: [
    { category: 'Locomotion', subcategories: [{ tags: [{ tag: 'SECRET' }] }] },
  ] }, ['SECRET']), /Credential reflection/);
});

test('get_media rejects malformed downloads and an unexpected media identity', async () => {
  const mediaID = 'media-1';
  const read = response => executeTool('get_media', { mediaID }, { apiKey: 'SECRET', requestJSON: async () => response });
  for (const [field, value] of [
    ['mediaDownloadURL', 'http://cartwheel-mogen-resources.s3.amazonaws.com/source.mp4'],
    ['thumbnailDownloadURL', { url: 'https://cartwheel-mogen-resources.s3.amazonaws.com/thumb.jpg' }],
  ]) await assert.rejects(read({ mediaID, [field]: value }), /Invalid asset URL/);
  await assert.rejects(read({ mediaID: 'other-media' }), /Unexpected media identity/);
});

test('edit history check and final request share a single backend deadline', async () => {
  const budgets = [];
  await executeTool('get_motion_edit', { sceneID: 'scene-1', referenceName: 'character', timelineIndex: 0, jobID: 'edit-1' }, {
    apiKey: 'SECRET', timeoutMs: 1000, requestJSON: async (url, init, budget) => {
      budgets.push(budget); assert.equal(init.redirect, 'error');
      if (budgets.length === 1) { await new Promise(resolve => setTimeout(resolve, 15)); return { jobs: [{ jobID: 'edit-1' }] }; }
      return { jobID: 'edit-1', status: 'COMPLETED' };
    },
  });
  assert.equal(budgets.length, 2); assert.ok(budgets[1] < budgets[0]);
});

test('persisted native poses above the write ceiling survive every scene/edit read contract', async () => {
  const slot = { sceneID: 'scene-1', referenceName: 'character', timelineIndex: 0 };
  // Sanitized synthetic data, not a transcription of a staging response or rig identity.
  const pose = joints => ({ frame: 0, localJointRot: Array.from({ length: joints }, () => [0.12, -0.23, 0.34]), rootPosition: [0, 1, 0] });
  const scene = keyPose => ({ sceneID: slot.sceneID, objects: { character: { objectID: 'character-1', timeline: [{ keyPoses: [keyPose] }] } } });
  const edit = keyPose => ({ jobID: 'edit-1', status: 'COMPLETED', keyPoses: [keyPose] });
  for (const joints of [257, 320, 512]) {
    const p = pose(joints);
    for (const [name, value] of Object.entries({ list_scenes: { scenes: [scene(p)] }, get_scene: scene(p), create_scene: scene(p),
      list_motion_edits: { jobs: [edit(p)] }, get_motion_edit: edit(p) })) {
      assert.deepEqual(projectToolOutput(name, value), value, name);
    }
    for (const name of ['save_key_poses', 'edit_key_poses', 'edit_motion']) {
      assert.throws(() => toolRequest(name, { ...slot, keyPoses: [{ ...p, smoothRoot2d: [0, 0] }] }), /Invalid tool arguments/);
    }
  }
  for (const name of ['save_key_poses', 'edit_key_poses', 'edit_motion']) {
    assert.doesNotThrow(() => toolRequest(name, { ...slot, keyPoses: [{ ...pose(256), smoothRoot2d: [0, 0] }] }));
  }
  for (const bad of [pose(513), { ...pose(320), localJointRot: [[1, 2]] }, { ...pose(320), rootPosition: [0, Infinity, 0] }]) {
    assert.throws(() => projectToolOutput('get_scene', scene(bad)), /Invalid upstream data/);
  }
  const saved = scene(pose(320));
  assert.deepEqual(await executeTool('list_scenes', { limit: 20 }, { apiKey: 'SECRET', fetchImpl: async () => Response.json({ scenes: [saved] }) }), { scenes: [saved] });
  assert.throws(() => projectToolOutput('get_scene', { ...saved, sceneName: 'SECRET' }, ['SECRET']), /Credential reflection/);
  const unsafe = structuredClone(saved);
  unsafe.objects.character.timeline[0].bvhURL = 'https://untrusted.example/motion.bvh';
  assert.throws(() => projectToolOutput('get_scene', unsafe), /Invalid asset URL/);
  const huge = { jobs: Array.from({ length: 150 }, () => edit(pose(512))) };
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) > JSON_LIMIT);
  assert.throws(() => projectToolOutput('list_motion_edits', huge), ResponseTooLargeError);
});

test('scene mutation results use the same safe scene projection as get_scene', async () => {
  const raw = { sceneID: 'scene-1', sceneName: 'Review', objects: { character: {
    objectID: 'character-1', storageKey: 'private/scene.json', timeline: [{
      jobID: 'job-1', bvhURL: 'https://assets.getcartwheel.com/motion.bvh', storageKey: 'private/motion.bvh',
      sceneSettings: { apiKey: 'SECRET', storageKey: 'private/settings.json' },
    }],
  } }, sceneSettings: { apiKey: 'SECRET', storageKey: 'private/scene-settings.json' }, s3Key: 'private/scene.json' };
  const expected = projectToolOutput('get_scene', raw, ['SECRET']);
  assert.deepEqual(expected.objects.character.timeline[0], {
    jobID: 'job-1', bvhURL: 'https://assets.getcartwheel.com/motion.bvh',
  });
  for (const name of ['set_scene_character', 'apply_motion_edit']) {
    assert.deepEqual(projectToolOutput(name, raw, ['SECRET']), expected, name);
  }
  assert.deepEqual(projectToolOutput('get_scene', raw, ['SECRET']), expected);
  const pending = { jobID: 'retarget-1', status: 'PROCESSING' };
  assert.deepEqual(projectToolOutput('set_scene_character', { ...pending, apiKey: 'SECRET', sceneSettings: raw.sceneSettings }, ['SECRET']), pending);
  for (const invalid of [{ status: 'PROCESSING' }, { ...pending, jobID: '' }, { ...pending, jobID: 42 },
    { ...pending, status: 'UNKNOWN' }, { jobID: 'retarget-1' }]) {
    assert.throws(() => projectToolOutput('set_scene_character', invalid), /Invalid upstream data/);
  }
  assert.throws(() => projectToolOutput('apply_motion_edit', pending), /Invalid upstream data/);
  assert.throws(() => projectToolOutput('set_scene_character', { ...pending, jobID: 'SECRET' }, ['SECRET']), /Credential reflection/);
});

test('canonical executor classifies byte overflow from native and injected transports, not arbitrary diagnostics', async () => {
  const page = { scenes: [] };
  assert.deepEqual(await executeTool('list_scenes', { limit: 1 }, { apiKey: 'SECRET',
    fetchImpl: async () => new Response(JSON.stringify(page).padEnd(JSON_LIMIT, ' ')) }), page);
  for (const args of [{ limit: 100 }, { limit: 3 }, { limit: 1 }, {}]) {
    for (const transport of ['native', 'injected', 'projection']) {
      let calls = 0;
      const options = transport === 'native' ? { fetchImpl: async () => { calls++; return new Response(' '.repeat(JSON_LIMIT + 1)); } }
        : { requestJSON: async () => { calls++; if (transport === 'injected') throw new ResponseTooLargeError();
          return { scenes: [{ sceneID: 'scene-1', sceneName: 'x'.repeat(JSON_LIMIT), objects: {} }] }; } };
      await assert.rejects(executeTool('list_scenes', args, { apiKey: 'SECRET', ...options }), error => {
        assert.ok(error instanceof SceneListTooLargeError);
        assert.equal(error.result.code, 'scene_list_too_large');
        assert.equal(error.result.retryable, false);
        assert.equal(error.result.suggestedLimit, args.limit === 1 ? undefined : args.limit === 100 ? 50 : 1);
        assert.match(error.result.guidance, args.limit === 1 ? /Stop:.*limit 1/ : /Retry list_scenes manually/);
        assert.doesNotMatch(JSON.stringify(error.result), /SECRET|https?:/);
        return true;
      });
      assert.equal(calls, 1);
    }
  }
  await assert.rejects(executeTool('list_scenes', { limit: 20 }, { apiKey: 'SECRET', requestJSON: async () => {
    throw new Error('Response too large: upstream diagnostic');
  } }), error => !(error instanceof SceneListTooLargeError));
});

test('motion processing receipts preserve saved IDs, status and documented stitch timing', () => {
  const bvhURL = 'https://cartwheel-mogen-resources.s3.us-east-1.amazonaws.com/result.bvh?X-Amz-Signature=fixture';
  const receipt = { motionID: 'motion-looped', loopID: 'loop-1', status: 'COMPLETED' };
  assert.deepEqual(projectToolOutput('loop_motion', { ...receipt, bvhURL, internalJobURL: bvhURL }), { ...receipt, bvhURL });
  assert.deepEqual(projectToolOutput('loop_motion', { ...receipt, bvhURL: 'https://untrusted.example/result.bvh' }), receipt);

  const result = { firstStitchEndDelay: 2.5, firstStitchEndDelayFrames: 75, secondStitchStartDelay: 1.8, secondStitchStartDelayFrames: 54 };
  const stitch = { motionID: 'motion-stitched', stitchID: 'stitch-1', bvhURL, result };
  assert.deepEqual(projectToolOutput('stitch_motions', { ...stitch, result: { ...result, debugURL: bvhURL } }), stitch);
});

test('a diagnostic preview cannot masquerade as the source media ID on a batch motion or its variations', () => {
  const sourceVideoMediaID = 'media-01J00000000000000000000000';
  const diagnosticURL = 'https://cartwheel-mogen-resources-staging.s3.us-east-1.amazonaws.com/mogen/debug.mp4?X-Amz-Signature=fixture';
  const input = { items: [{ jobID: 'scoot-1', sourceVideoMediaID: diagnosticURL, variations: [
    { variationID: 0, sourceVideoMediaID: diagnosticURL }, { variationID: 1, sourceVideoMediaID },
  ] }, { jobID: 'capture-1', sourceVideoMediaID }], nextToken: 'next-page' };
  assert.deepEqual(projectToolOutput('list_batch_motions', input), {
    items: [{ jobID: 'scoot-1', variations: [{ variationID: 0 }, { variationID: 1, sourceVideoMediaID }] },
      { jobID: 'capture-1', sourceVideoMediaID }], nextToken: input.nextToken,
  });
});

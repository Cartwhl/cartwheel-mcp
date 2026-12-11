import { safeAsset } from './tool-executor/index.cjs';

export const viewerResourceUri = 'ui://cartwheel/asset-viewer/v7.html';
export const viewerTool = {
  name: 'view_character_motion',
  description: 'Open one specific existing character or motion asset, embedded in MCP Apps clients or as a private, expiring preview link in other clients. Use exact IDs returned by Cartwheel; do not guess IDs, construct asset URLs, or substitute another asset. Default to the saved motion: omit characterID for its matching built-in rig, or supply characterID to use that character if compatible. If the user explicitly requested this motion on this character and the original preview reports a confirmed rig mismatch, make one follow-up with the same IDs and retarget=true. A user can also explicitly request retargeting. Do not retarget if the user asked to keep the original or said not to retarget. Never use this fallback for an inferred character, another kind of failure, or an already-retargeted preview. Confirm any credit spend before dispatch; never retry the retarget request. For all original MHR performers from a completed capture, provide batchID and motionID without characterID; this reads only the known batch (up to 10 pages of 10 records), preserves capture indices and placement, and never retargets. Omit motionID for rest pose. Opening does not confirm rendering.',
  inputSchema: { type: 'object', properties: {
    characterID: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$' },
    motionID: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$' },
    batchID: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$' },
    retarget: { type: 'boolean', description: 'Explicitly retarget motionID onto characterID. Requires both IDs and cannot be used with batchID.' },
  }, additionalProperties: false,
    allOf: [{ if: { required: ['batchID'] }, then: { required: ['motionID'], not: { anyOf: [{ required: ['characterID'] }, { required: ['retarget'] }] } } },
      { if: { properties: { retarget: { const: true } }, required: ['retarget'] }, then: { required: ['motionID', 'characterID'], not: { required: ['batchID'] } } }] },
  outputSchema: { type: 'object', properties: {
    status: { type: 'string', enum: ['opening', 'assets_unavailable'] },
    characterID: { type: 'string' }, motionID: { type: 'string' },
    retryable: { const: false },
    characterName: { type: 'string' }, motionName: { type: 'string' },
    batchID: { type: 'string' }, actorCount: { type: 'integer', minimum: 1, maximum: 4 },
    actorIDs: { type: 'array', minItems: 1, maxItems: 4, uniqueItems: true,
      items: { type: 'string', pattern: '^capture-[0-3]$' } },
    previewUrl: { type: 'string', description: 'Private, expiring link; returned only for clients without MCP Apps.' },
  }, required: ['status', 'retryable'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  _meta: { ui: { resourceUri: viewerResourceUri } },
};

function appOrigin(environment) {
  if (environment === 'staging') return 'https://app-staging.getcartwheel.com';
  if (environment === 'production') return 'https://app.getcartwheel.com';
  throw new Error('Viewer unavailable');
}

export function supportsViewerApp(capabilities) {
  const mimeTypes = capabilities?.extensions?.['io.modelcontextprotocol/ui']?.mimeTypes;
  return Array.isArray(mimeTypes) && mimeTypes.includes('text/html;profile=mcp-app');
}

// Invocation is authorized by the caller: API key locally, request-scoped OAuth in hosted.
export async function invokeViewer(args, { environment = 'production', invokeTool, app = true } = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.entries(args).some(([key, value]) => key === 'retarget' ? typeof value !== 'boolean' :
        !['characterID', 'motionID', 'batchID'].includes(key) || typeof value !== 'string' ||
        /[\x00-\x1f\x7f]/.test(value) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(value)) ||
      (Object.hasOwn(args, 'batchID') && (!Object.hasOwn(args, 'motionID') || Object.hasOwn(args, 'characterID') || Object.hasOwn(args, 'retarget'))) ||
      (args.retarget === true && (!args.motionID || !args.characterID))) {
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({
      code: 'invalid_request', message: 'Invalid connector request.', retryable: false,
    }) }] };
  }
  const url = new URL('/asset-viewer.html', appOrigin(environment));
  if (args.batchID) return invokeCaptureViewer(args, { url, invokeTool, app, environment });
  const characterID = args.characterID ?? 'char-upload-MHR';
  const autoRig = Boolean(args.motionID && !args.characterID);
  const character = characterID !== 'char-upload-MHR'
    ? await invokeTool('get_character', { characterID }) : undefined;
  if (character?.isError) return character;
  const characterData = character?.structuredContent;
  const label = (value, fallback) => {
    const clean = typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 256) : '';
    return clean || fallback;
  };
  const characterName = label(characterData?.characterName, character ? args.characterID : 'MHR');
  const motionName = args.motionID;
  const identity = { ...(!autoRig ? { characterID, characterName } : {}),
    ...(motionName ? { motionID: args.motionID, motionName } : {}), retryable: false };
  const unavailable = () => {
    const structuredContent = { ...identity, status: 'assets_unavailable' };
    return { isError: true, structuredContent, content: [{ type: 'text', text: JSON.stringify({ ...structuredContent,
      message: 'Preview assets are not available. Keep the requested character and do not retry automatically.' }) }] };
  };
  const meshURL = characterData?.baseGlbURL ?? (characterData?.fileExtension === 'glb' ? characterData.characterFileURL : undefined);
  if (character && (characterData?.characterID !== characterID || characterData.uploadStatus !== 'COMPLETE' ||
      !safeViewerAsset(meshURL, environment))) return unavailable();
  // An unqualified read returns the saved BVH without conversion.
  const motion = args.motionID ? await invokeTool('get_motion', {
    motionID: args.motionID, ...(args.retarget ? { characterID, downloadType: 'bvh' } : {}),
  }) : undefined;
  if (motion?.isError) return motion;
  const motionData = motion?.structuredContent;
  if (motion && (motionData?.status !== 'COMPLETED' ||
      motionData.motionID !== args.motionID || (motionData.jobID && motionData.jobID !== args.motionID) ||
      !safeViewerAsset(motionData.bvhURL, environment))) return unavailable();
  const fragment = new URLSearchParams();
  if (!autoRig) fragment.set('characterName', characterName);
  if (character) fragment.set('meshUrl', meshURL);
  if (motion) {
    fragment.set('bvhUrl', motionData.bvhURL); fragment.set('motionName', motionName);
    if (args.retarget) fragment.set('retargetedMotion', 'true');
    else if (autoRig) fragment.set('autoRig', 'true');
  }
  url.hash = fragment.toString();
  if (url.hash.length > 32768) return unavailable();
  const structuredContent = { ...identity, status: 'opening', ...(!app ? { previewUrl: url.href } : {}) };
  return { isError: false, structuredContent,
    content: [{ type: 'text', text: `Opening ${args.retarget ? `retargeted preview on ${characterName}` : motionName ? 'motion preview' : `rest pose of ${characterName}`}. Rendering is not yet confirmed.${!app ? ` [Private, expiring preview link](${url.href})` : ''}` }],
    // Temporary asset capabilities are for the UI, never embedded in a shared UI resource.
    _meta: { viewerUrl: url.href },
  };
}

async function invokeCaptureViewer({ batchID, motionID }, { url, invokeTool, app, environment }) {
  const identity = { batchID, motionID, motionName: motionID,
    characterID: 'char-upload-MHR', characterName: 'MHR', retryable: false };
  const unavailable = () => {
    const structuredContent = { ...identity, status: 'assets_unavailable' };
    return { isError: true, structuredContent, content: [{ type: 'text', text: JSON.stringify({ ...structuredContent,
      message: `All requested original ${identity.characterName} performer assets could not be verified within the batch preview limits. No preview was opened. Do not omit performers, regenerate, retarget or retry automatically.` }) }] };
  };
  const batch = await invokeTool('get_batch', { batchID });
  if (batch.isError) return batch;
  const data = batch.structuredContent;
  if (data?.modelProperties?.characterType === 'GNMHR')
    Object.assign(identity, { characterID: 'char-upload-GNMHR', characterName: 'GNMHR' });
  if (data?.batchID !== batchID || data.status !== 'COMPLETED' || !data.numPeopleByMediaID) return unavailable();
  // Batch pagination is job-based, not performer-based. Never enumerate the org
  // or assume the desired job is the first result. Stop at the exact job ID.
  const seen = new Set();
  let nextToken;
  for (let page = 0; page < 10; page++) {
    const result = await invokeTool('list_batch_motions', { batchID, limit: 10, ...(nextToken ? { nextToken } : {}) });
    if (result.isError) return result;
    const listing = result.structuredContent;
    if (!Array.isArray(listing?.items) || listing.items.length > 10) return unavailable();
    const matches = listing.items.filter(item => (item?.jobID ?? item?.motionID) === motionID);
    if (matches.length > 1) return unavailable();
    if (matches.length === 1) {
      const motion = matches[0];
      const count = typeof motion.sourceVideoMediaID === 'string' && Object.hasOwn(data.numPeopleByMediaID, motion.sourceVideoMediaID)
        ? data.numPeopleByMediaID[motion.sourceVideoMediaID] : undefined;
      const bvhs = motion.mhrBvhURLs, identities = motion.mhrIdentityJsonURLs;
      const meshUrl = identity.characterID === 'char-upload-GNMHR' ? `https://resources${environment === 'staging' ? '-staging' : ''}.getcartwheel.com/character-uploads/FREE_CHARACTERS/char-upload-GNMHR/original.glb` : undefined;
      if (motion.status !== 'COMPLETED' || (motion.motionID && motion.motionID !== motionID) ||
          (motion.variations && motion.variations.length > 1) ||
          !Number.isInteger(count) || count < 1 || count > 4 ||
          !Array.isArray(bvhs) || !Array.isArray(identities) || bvhs.length !== count || identities.length !== count) return unavailable();
      const actors = [];
      for (let index = 0; index < count; index++) {
        // No filtering, fallback to primary bvhURL, or compaction of null slots.
        if (!safeViewerAsset(bvhs[index]) || !safeViewerAsset(identities[index])) return unavailable();
        actors.push({ actorId: `capture-${index}`, bvhUrl: bvhs[index], identityUrl: identities[index], ...(meshUrl ? { meshUrl } : {}),
          characterName: identity.characterName, motionName: motionID, retargetedMotion: false });
      }
      url.hash = new URLSearchParams({ actors: JSON.stringify(actors) }).toString();
      if (url.hash.length > 32768) return unavailable();
      const structuredContent = { ...identity, status: 'opening', actorCount: count, actorIDs: actors.map(actor => actor.actorId),
        ...(!app ? { previewUrl: url.href } : {}) };
      return { isError: false, structuredContent,
        content: [{ type: 'text', text: `Opening preview of all ${count} original ${identity.characterName} performers with ${motionID}. Rendering is not yet confirmed.${!app ? ` [Private, expiring preview link](${url.href})` : ''}` }],
        _meta: { viewerUrl: url.href } };
    }
    nextToken = listing.nextToken;
    if (!nextToken || typeof nextToken !== 'string' || seen.has(nextToken) || nextToken.length > 16384 || listing.hasMore === false) return unavailable();
    seen.add(nextToken);
  }
  return unavailable();
}

// Match the frontend fragment boundary as well as the shared API asset boundary.
function safeViewerAsset(value, environment) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value) || !safeAsset(value)) return false;
  const url = new URL(value);
  const allowedResources = environment
    ? url.hostname === `resources${environment === 'staging' ? '-staging' : ''}.getcartwheel.com`
    : /^resources(?:-[a-z0-9-]+)?\.getcartwheel\.com$/.test(url.hostname);
  return !url.hash && (allowedResources || /(?:^|\.)s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname));
}

export function viewerResource(environment = 'production') {
  const origin = appOrigin(environment);
  return {
    uri: viewerResourceUri, mimeType: 'text/html;profile=mcp-app',
    _meta: { ui: { prefersBorder: true, csp: { frameDomains: [origin] } } },
    text: `<!doctype html><html><head><meta name="referrer" content="no-referrer"><style>:root{color-scheme:light dark;background-color:Canvas;color:CanvasText}html,body{margin:0;font:14px system-ui}body{display:flex;flex-direction:column;max-height:inherit}html[data-fill] body{height:100%;overflow:hidden}#viewer-slot{height:380px;flex:0 1 380px;min-height:0}#viewer-slot:empty{display:none}html[data-fill] #viewer-slot{flex:1 1 0}iframe{display:block;width:100%;height:100%;border:0}p{margin:0;padding:16px;flex:0 1 auto;min-height:0;overflow:auto;box-sizing:border-box}</style></head><body><p id="status" role="status">Loading Cartwheel preview…</p><div id="viewer-slot"></div><script>
let frame, current, initialized = false, nextID = 2;
let seen = new Set(), terminal = false, latest;
let originalCharacterPreview = false;
let expectedInput, completeInputs = 0;
let readinessTimer;
const clearReadinessTimer = () => { clearTimeout(readinessTimer); readinessTimer = undefined; };
const slot = document.getElementById('viewer-slot');
const status = document.getElementById('status');
// Only one host style token crosses the viewer boundary. Never inject host CSS,
// custom properties, URLs, or unresolved var()/env()/attr() expressions.
const root = document.documentElement;
const preferredScheme = window.matchMedia('(prefers-color-scheme: dark)');
let hostTheme, hostBackground;
let displayMode = 'inline', dimensions = {};
const validHeight = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const updateLayout = context => {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return;
  if (Object.hasOwn(context,'displayMode')) displayMode = context.displayMode === 'fullscreen' ? 'fullscreen' : 'inline';
  if (Object.hasOwn(context,'containerDimensions')) dimensions = context.containerDimensions ?? {};
  const fixed = validHeight(dimensions.height);
  const maximum = validHeight(dimensions.maxHeight);
  const fill = fixed || displayMode === 'fullscreen';
  root.toggleAttribute('data-fill', fill);
  root.style.height = fixed ? dimensions.height + 'px' : fill ? (maximum ? dimensions.maxHeight + 'px' : '100vh') : '';
  root.style.maxHeight = !fixed && maximum ? dimensions.maxHeight + 'px' : '';
};
const validColor = value => typeof value === 'string' && value.length <= 256 &&
  /^[#a-zA-Z0-9(),.%+ /-]+$/.test(value) &&
  !/\\b(?:var|env|attr)\\s*\\(|\\b(?:currentcolor|inherit|initial|unset|revert|revert-layer)\\b/i.test(value) &&
  CSS.supports('background-color', value);
const sendTheme = () => {
  if (!frame) return;
  frame.contentWindow.postMessage({type:'cartwheel/asset-viewer-theme',
    theme:root.style.colorScheme,backgroundColor:getComputedStyle(root).backgroundColor}, '${origin}');
};
const applyTheme = () => {
  root.style.colorScheme = hostTheme ?? (preferredScheme.matches ? 'dark' : 'light');
  root.style.backgroundColor = hostBackground ?? 'Canvas';
  sendTheme();
};
const updateTheme = context => {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return;
  if (Object.hasOwn(context,'theme')) hostTheme = ['light','dark'].includes(context.theme) ? context.theme : undefined;
  const variables = context.styles?.variables;
  if (variables && Object.hasOwn(variables,'--color-background-primary')) {
    const value = variables['--color-background-primary'];
    hostBackground = validColor(value) ? value : undefined;
  }
  applyTheme();
};
preferredScheme.addEventListener('change', applyTheme);
applyTheme();
const statusTexts = {loading:'Opening preview; rendering is not yet confirmed.',ready:'Preview is ready.',incompatible_rig:'Preview failed: incompatible rigs.',asset_load_failed:'Preview failed: an asset could not be loaded.',playback_unconfirmed:'Playback not yet confirmed.'};
const instructions = {...statusTexts,
  incompatible_rig:'Preview failed: incompatible rigs. Keep the requested assets; do not retry automatically.',
  asset_load_failed:'Preview failed: keep the requested assets. Do not retry automatically or claim the preview is showing.'};
const rpc = (method, params) => {
  const id = nextID++;
  // Responses (including method-not-found and host denial) are consumed once.
  // No retry, promise rejection or request-response loop is created.
  window.parent.postMessage({jsonrpc:'2.0',id,method,params}, '*');
};
const publish = () => {
  if (!initialized || !latest || seen.has(latest)) return;
  seen.add(latest);
  const eligible = latest === 'incompatible_rig' && originalCharacterPreview;
  const content = [{type:'text',text:eligible ?
    'The original motion does not fit the selected character. If the user explicitly requested this exact pair, make one view_character_motion follow-up with the same IDs and retarget:true unless the user asked to keep the original or said not to retarget. Confirm any credit spend before dispatch. Never retry the retarget request.' :
    instructions[latest]}];
  rpc('ui/update-model-context', {content,structuredContent:{...current,status:latest,...(eligible ? {originalCharacterMismatch:true} : {})}});
};
const report = value => {
  if (!current || terminal || latest === value ||
      (value === 'loading' && (latest === 'ready' || latest === 'playback_unconfirmed'))) return;
  latest = value;
  if (['incompatible_rig','asset_load_failed'].includes(value)) terminal = true;
  if (value === 'ready' || terminal) clearReadinessTimer();
  status.textContent = statusTexts[value]; status.hidden = value === 'ready';
  publish(); notifySize();
};
const reset = () => {
  clearReadinessTimer();
  if (frame) frame.remove();
  frame = undefined; current = undefined; latest = undefined;
  originalCharacterPreview = false;
  seen = new Set(); terminal = false;
  status.hidden = false; status.textContent = 'Loading Cartwheel preview…';
};
let lastWidth, lastHeight;
const notifySize = () => {
  // Fixed containers and unbounded fullscreen are host-owned. Never feed their
  // viewport-dependent body height back into the host's iframe auto-sizing.
  if (validHeight(dimensions.height) || (displayMode === 'fullscreen' && !validHeight(dimensions.maxHeight))) {
    lastWidth = lastHeight = undefined;
    return;
  }
  // Natural body height includes wrapped status text, independent of host height.
  const height = Math.ceil(document.body.getBoundingClientRect().height);
  const width = document.documentElement.clientWidth;
  if (width === lastWidth && height === lastHeight) return;
  lastWidth = width; lastHeight = height;
  window.parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/size-changed',params:{height,width}}, '*');
};
window.addEventListener('resize', notifySize);
window.addEventListener('message', event => {
  if (frame && event.source === frame.contentWindow && event.origin === '${origin}') {
    const data = event.data;
    if (data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 2 &&
        data.type === 'cartwheel/asset-viewer-status' && typeof data.status === 'string' &&
        data.status !== 'playback_unconfirmed' && Object.hasOwn(statusTexts,data.status)) report(data.status);
    return;
  }
  if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
  const message = event.data;
  if (Number.isSafeInteger(message.id) && message.id >= 2 && message.id < nextID) return;
  if (message.id === 1 && message.result && !initialized) {
    initialized = true;
    updateTheme(message.result.hostContext);
    updateLayout(message.result.hostContext);
    window.parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/initialized'}, '*'); notifySize(); publish(); return;
  }
  if (message.method === 'ui/notifications/host-context-changed') {
    if (initialized) { updateTheme(message.params); updateLayout(message.params); notifySize(); }
    return;
  }
  if (message.method === 'ui/notifications/tool-input') {
    reset();
    const args = message.params?.arguments;
    if (args && typeof args === 'object' && !Array.isArray(args) &&
        Object.entries(args).every(([key,value]) => key === 'retarget' ? typeof value === 'boolean' :
          ['characterID','motionID','batchID'].includes(key) && typeof value === 'string' &&
          /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(value)) &&
        !(Object.hasOwn(args,'batchID') && (!Object.hasOwn(args,'motionID') || Object.hasOwn(args,'characterID') || Object.hasOwn(args,'retarget'))) &&
        !(args.retarget === true && (!args.motionID || !args.characterID))) {
      const autoRig = Boolean(args.motionID && !args.characterID && !args.batchID);
      expectedInput = { characterID: autoRig || args.batchID ? undefined : args.characterID ?? 'char-upload-MHR',
        motionID: args.motionID, batchID: args.batchID, autoRig, retarget: args.retarget === true };
      completeInputs++;
    } else expectedInput = undefined;
    notifySize(); return;
  }
  if (message.method !== 'ui/notifications/tool-result') return;
  try {
    const params = message.params;
    const url = new URL(params?._meta?.viewerUrl);
    if (params?.isError || url.origin !== '${origin}' || url.pathname !== '/asset-viewer.html' || url.search || url.username || url.password) throw new Error();
    const fragment = new URLSearchParams(url.hash.slice(1));
    const autoRig = fragment.get('autoRig') === 'true';
    const retarget = fragment.get('retargetedMotion') === 'true';
    const data = message.params.structuredContent;
    if (data?.status !== 'opening') throw new Error();
    // Only reused wrappers get ordering protection; single-call and result-only hosts stay compatible.
    if (completeInputs >= 2 && expectedInput &&
        ((expectedInput.characterID !== undefined && data.characterID !== expectedInput.characterID) ||
         data.motionID !== expectedInput.motionID ||
         data.batchID !== expectedInput.batchID || autoRig !== expectedInput.autoRig || retarget !== expectedInput.retarget)) return;
    if (autoRig ? (data.characterID !== undefined || data.characterName !== undefined || typeof data.motionID !== 'string') :
        (typeof data.characterID !== 'string' || typeof data.characterName !== 'string')) throw new Error();
    reset();
    current = {...(data.characterID ? {characterID:data.characterID} : {}),
      ...(data.characterName ? {characterName:data.characterName} : {})};
    for (const key of ['motionID','motionName']) if (typeof data[key] === 'string') current[key] = data[key];
    if (typeof data.batchID === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(data.batchID) &&
        Number.isInteger(data.actorCount) && data.actorCount >= 1 && data.actorCount <= 4 &&
        Array.isArray(data.actorIDs) && data.actorIDs.length === data.actorCount &&
        data.actorIDs.every((id,index) => id === 'capture-' + index)) {
      current.batchID = data.batchID; current.actorCount = data.actorCount; current.actorIDs = data.actorIDs;
    }
    for (const key of ['variationID','outputIndex']) if (Number.isSafeInteger(data[key]) && data[key] >= 0) current[key] = data[key];
    originalCharacterPreview = Boolean(data.characterID && data.motionID && !data.batchID && !autoRig && !retarget &&
      !fragment.has('actors') && fragment.get('previewMotion') !== 'true' && fragment.has('bvhUrl') &&
      (!expectedInput || (expectedInput.characterID === data.characterID &&
        expectedInput.motionID === data.motionID && !expectedInput.batchID && !expectedInput.retarget)));
    // A new browsing context per result: old WindowProxy events cannot match.
    frame = document.createElement('iframe');
    frame.title = 'Cartwheel character and motion viewer'; frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('credentialless',''); frame.setAttribute('sandbox','allow-scripts allow-same-origin');
    const instance = frame;
    frame.addEventListener('load', () => { if (frame === instance) sendTheme(); });
    // One total deadline covers document/entry boot and asset fetches. A loading
    // handshake does not extend it. Guard even an already-queued stale callback.
    readinessTimer = setTimeout(() => {
      if (frame === instance && latest !== 'ready' && !terminal) report('playback_unconfirmed');
    }, 30000);
    frame.src = url.href; slot.appendChild(frame); report('loading');
  } catch {
    // Error results may omit identity; do not let an uncorrelated result
    // replace the current preview after a tracked tool input.
    if (completeInputs >= 2 && frame) return;
    reset(); status.textContent = 'Preview unavailable. Reopen it from the conversation.'; notifySize();
  }
});
window.parent.postMessage({jsonrpc:'2.0',id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26',appInfo:{name:'Cartwheel viewer',version:'0.7.0'},appCapabilities:{availableDisplayModes:['fullscreen']}}}, '*');
</script></body></html>`,
  };
}

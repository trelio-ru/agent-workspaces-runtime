import { selectProtectedVerificationField, locateSecretControls } from "./trelio-browser-policy.mjs";
import { createUtf16TextPolicy } from "./trelio-context-search-matching.mjs";

export const validEmbeddedTextPath = value => typeof value === 'string' && /^(?:\/[A-Za-z0-9_-]{1,28}){1,4}$/u.test(value);

// Signed callers supply exact markers or labels. A selection guard compares
// one public metadata token in Chromium and never projects its attributes.
export function validVisualControlMatch(match) {
  const markerKeys = ['id', 'className', 'descendantClass'];
  if (!match || typeof match !== 'object' || Array.isArray(match)
    || !['button', 'menuitem', 'link', 'option', 'checkbox', 'radio', 'combobox', 'rendered-item', 'scrollport'].includes(match.role)
    || ![...markerKeys, 'labels'].some(key => Object.hasOwn(match, key))
    || !Object.keys(match).every(key => ['role', 'labels', 'requiredSelection', 'withinSelectedItem', ...markerKeys].includes(key))) return false;
  if (!markerKeys.every(key => !Object.hasOwn(match, key)
    || typeof match[key] === 'string' && /^[A-Za-z0-9_-]{1,120}$/u.test(match[key]))) return false;
  // Structural targets need both independent class markers. Their labels
  // and descendants never supply a caller-controlled action or field value.
  if (['rendered-item', 'scrollport'].includes(match.role)) return Object.keys(match).length === 3
    && Object.hasOwn(match, 'className') && Object.hasOwn(match, 'descendantClass');
  if (Object.hasOwn(match, 'labels') && (!Array.isArray(match.labels) || !match.labels.length || match.labels.length > 12
    || !match.labels.every(label => typeof label === 'string' && label.length <= 120 && label.trim()
      && label.isWellFormed() && !/[\x00-\x1f\x7f]/u.test(label)))) return false;
  if (Object.hasOwn(match, 'withinSelectedItem') && (Object.hasOwn(match, 'requiredSelection')
    || typeof match.withinSelectedItem !== 'string'
    || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(match.withinSelectedItem))) return false;
  if (!Object.hasOwn(match, 'requiredSelection')) return true;
  const selected = match.requiredSelection;
  return selected && typeof selected === 'object' && !Array.isArray(selected)
    && Object.keys(selected).length === 3 && ['role', 'attribute', 'value'].every(key => Object.hasOwn(selected, key))
    && ['row', 'option', 'tab', 'treeitem', 'gridcell'].includes(selected.role)
    && typeof selected.attribute === 'string' && /^data-[a-z][a-z0-9-]{0,47}$/u.test(selected.attribute)
    && typeof selected.value === 'string' && /^[A-Za-z0-9_-]{1,180}$/u.test(selected.value);
}

/** Signed selection of one public list, bounded to an explicit page. Only
 * the selector policy can be supplied by a provider. The model can ask for
 * its results without selecting a DOM scope or arbitrary attributes. */
export function normalizeLinkedItemPolicy(value, origins) {
  if (value == null) return null;
  const selector = input => typeof input === 'string' && input.trim().length > 0
    && input.length <= 384 && input.isWellFormed() && !/[\x00-\x1f\x7f]/u.test(input);
  if (!exact(value, ['origin', 'paths', 'root', 'item', 'link', 'exclude', 'nextLink'])
    || !origins.includes(value.origin) || !Array.isArray(value.paths) || !value.paths.length
    || value.paths.length > 4 || new Set(value.paths).size !== value.paths.length
    || !value.paths.every(path => typeof path === 'string' && path.length <= 128
      && /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){0,3}\/?$/u.test(path))
    || ![value.root, value.item, value.link, value.exclude, value.nextLink].every(selector)) {
    throw Error('VISUAL_LINKED_ITEM_POLICY_INVALID');
  }
  return { origin: value.origin, paths: [...value.paths].sort(), root: value.root,
    item: value.item, link: value.link, exclude: value.exclude, nextLink: value.nextLink };
}

function normalizeReferenceMarker(value) {
  const keys = ['tag', 'id', 'className', 'role'].filter(key => Object.hasOwn(value ?? {}, key));
  if (!keys.length || !exact(value, keys) || !keys.every(key => typeof value[key] === 'string'
    && (key === 'tag' ? /^[a-z][a-z0-9-]{0,27}$/u : /^[A-Za-z0-9_-]{1,120}$/u).test(value[key]))) {
    throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  }
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

function normalizeReferencePath(items, max) {
  if (!Array.isArray(items) || items.length < 1 || items.length > max) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  return Array.from(items, normalizeReferenceMarker);
}

// Only the signed route can provide this shape. Literals identify visible
// elements; there is no expression language or caller-selected attribute.
function normalizeOrderedItemsPolicy(value) {
  const token = input => typeof input === 'string' && /^[A-Za-z0-9_-]{1,120}$/u.test(input);
  const optional = ['idPath', 'number', 'indexSeparator', 'selectedClass', 'selectionPath', 'selectionMarkerPath', 'requireExpanded', 'orderByNumber']
    .filter(key => Object.hasOwn(value ?? {}, key));
  // The prefix is removed with a literal comparison, outside any CSS
  // selector. A dot belongs to the prefix only, never the projected ID.
  if (!exact(value, ['root', 'item', 'idPrefix', ...optional])
    || typeof value.idPrefix !== 'string' || !/^[A-Za-z0-9_.-]{1,48}$/u.test(value.idPrefix)
    || optional.includes('selectedClass') && (!token(value.selectedClass) || optional.includes('selectionPath'))
    || optional.includes('selectionMarkerPath') && optional.includes('selectionPath')
    || optional.includes('indexSeparator') && (!optional.includes('number') || !['-', '_'].includes(value.indexSeparator))
    || optional.includes('orderByNumber') && (value.orderByNumber !== true || !optional.includes('number'))) {
    throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  }
  return { root: normalizeReferencePath(value.root, 3), item: normalizeReferenceMarker(value.item), idPrefix: value.idPrefix,
    ...(optional.includes('idPath') ? { idPath: normalizeReferencePath(value.idPath, 4) } : {}),
    ...(optional.includes('selectionPath') ? { selectionPath: normalizeReferencePath(value.selectionPath, 4) } : {}),
    ...(optional.includes('selectionMarkerPath') ? { selectionMarkerPath: normalizeReferencePath(value.selectionMarkerPath, 4) } : {}),
    ...(optional.includes('requireExpanded') ? { requireExpanded: normalizeReferenceMarker(value.requireExpanded) } : {}),
    ...(optional.includes('number') ? { number: normalizeReferenceMarker(value.number) } : {}),
    ...(optional.includes('indexSeparator') ? { indexSeparator: value.indexSeparator } : {}),
    ...(optional.includes('orderByNumber') ? { orderByNumber: true } : {}),
    ...(optional.includes('selectedClass') ? { selectedClass: value.selectedClass } : {}) };
}

function normalizeEmbeddedItemActions(value, allowedPaths) {
  const keyAttribute = value => typeof value === 'string' && /^data-[a-z][a-z0-9-]{0,47}$/u.test(value);
  if (!Array.isArray(value) || !value.length || value.length > 4) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  const paths = new Set();
  return value.map(entry => {
    if (!exact(entry, ['path', 'root', 'item', 'itemKey', 'activation', 'activationKey', 'confirmLabels'])
      || !allowedPaths?.includes(entry.path) || paths.has(entry.path) || !keyAttribute(entry.itemKey)
      || entry.activationKey !== 'name' && !keyAttribute(entry.activationKey)
      || !Array.isArray(entry.activation) || !entry.activation.length || entry.activation.length > 4
      || !Array.isArray(entry.confirmLabels) || !entry.confirmLabels.length || entry.confirmLabels.length > 12
      || entry.confirmLabels.some(label => typeof label !== 'string' || !label.trim() || label.length > 120
        || !label.isWellFormed() || /[\x00-\x1f\x7f]/u.test(label))) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
    paths.add(entry.path);
    return { path: entry.path, root: normalizeReferenceMarker(entry.root), item: normalizeReferenceMarker(entry.item), itemKey: entry.itemKey,
      activation: Array.from(entry.activation, normalizeReferenceMarker), activationKey: entry.activationKey, confirmLabels: [...entry.confirmLabels] };
  });
}

// A signed route may name literal buttons in a direct child frame. The
// action receives only an ID, so a caller cannot substitute an origin,
// selector or label at dispatch.
function normalizeEmbeddedButtons(value, origins) {
  if (!Array.isArray(value) || !value.length || value.length > 8) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  const ids = new Set();
  return value.map(entry => {
    if (!exact(entry, ['id', 'origin', 'pathPrefix', 'labels'])
      || typeof entry.id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/u.test(entry.id) || ids.has(entry.id)
      || !origins.includes(entry.origin)
      || typeof entry.pathPrefix !== 'string' || !/^\/(?:[A-Za-z0-9_-]{1,28}\/){1,4}$/u.test(entry.pathPrefix)
      || !Array.isArray(entry.labels) || !entry.labels.length || entry.labels.length > 12
      || entry.labels.some(label => typeof label !== 'string' || label.trim() !== label || !label || label.length > 120
        || !label.isWellFormed() || /[\x00-\x1f\x7f]/u.test(label))) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
    ids.add(entry.id);
    return { id: entry.id, origin: entry.origin, pathPrefix: entry.pathPrefix, labels: [...entry.labels] };
  });
}

function normalizeListFields(value) {
  if (!exact(value, ['rootPath', 'itemPath', 'labelField', 'details', 'selectedClass'])
    || typeof value.selectedClass !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/u.test(value.selectedClass)) {
    throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  }
  return { rootPath: normalizeReferencePath(value.rootPath, 3), itemPath: normalizeReferencePath(value.itemPath, 3),
    labelField: normalizeReferenceMarker(value.labelField), details: normalizeReferenceMarker(value.details),
    selectedClass: value.selectedClass };
}

function normalizePdfForm(value) {
  if (!exact(value, ['pathSuffix', 'redirectPathPrefix', 'redirectDomain'])
    || !validEmbeddedTextPath(value.pathSuffix)
    || typeof value.redirectPathPrefix !== 'string' || !/^\/(?:[A-Za-z0-9_-]{1,28}\/){1,4}$/u.test(value.redirectPathPrefix)
    || typeof value.redirectDomain !== 'string' || value.redirectDomain.length > 253
    || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/u.test(value.redirectDomain)) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  return { pathSuffix: value.pathSuffix, redirectPathPrefix: value.redirectPathPrefix, redirectDomain: value.redirectDomain };
}

function validReferenceParameter(name) {
  // The same credential exclusions apply to a projected value as to a URL
  // copied from a page. A sharing key is a credential even on a public route.
  return typeof name === 'string' && /^[a-z][a-z0-9_-]{0,31}$/iu.test(name)
    && !/^resourcekey$/iu.test(name.replace(/[-_]/gu, ''))
    && readablePageUrl('https://example.invalid/?' + name + '=1') !== null;
}

function normalizeReferenceSelector(value) {
  if (value === 'none') return value;
  if (!exact(value, ['name', 'source', 'target', 'prefix', 'format', 'maxLength'])
    || !validReferenceParameter(value.name)
    || !['query', 'fragment', 'query-or-exact-fragment'].includes(value.source)
    || !['query', 'fragment'].includes(value.target)
    || value.source !== 'query-or-exact-fragment' && value.source !== value.target
    || typeof value.prefix !== 'string' || value.prefix !== '' && !/^[A-Za-z0-9_-]{1,16}\.$/u.test(value.prefix)
    || !['opaque', 'decimal'].includes(value.format)
    || !Number.isInteger(value.maxLength) || value.maxLength < 1 || value.maxLength > 120) {
    throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  }
  return { ...value };
}

// Shared by the browser worker and host validation. Only the exact document
// route and its declared selector survive. The selector is data and cannot
// supply a regex, access other URL fields or copy arbitrary browser state.
export function projectVisualDocumentReference(raw, routes, panelPath, panelPolicy = 'readPanelPaths') {
  if (!raw || !routes?.length) return undefined;
  const url = new URL(raw);
  if (url.username || url.password) return undefined;
  for (const route of routes) {
    if (panelPath !== undefined && !route[panelPolicy]?.includes(panelPath)) continue;
    if (url.origin !== route.origin || !url.pathname.startsWith(route.prefix) || !url.pathname.endsWith(route.suffix)) continue;
    const id = url.pathname.slice(route.prefix.length, url.pathname.length - route.suffix.length);
    if (!/^[A-Za-z0-9_-]{12,180}$/u.test(id)) continue;
    const reference = new URL(route.origin + route.prefix + id + route.suffix);
    let selectedId;
    if (route.selector !== 'none') {
      const { name, source, target, prefix, format, maxLength } = route.selector;
      const valid = value => value.startsWith(prefix) && value.length - prefix.length <= maxLength
        && (format === 'decimal' ? /^\d+$/u : /^[A-Za-z0-9_-]+$/u).test(value.slice(prefix.length));
      const primary = source === 'fragment' ? new URLSearchParams(url.hash.slice(1)) : url.searchParams;
      const values = primary.getAll(name);
      if (values.length > 1 || values.length === 1 && !valid(values[0])) return undefined;
      let selected = values[0];
      // Some apps mirror the same selector as the entire fragment. A fragment
      // containing other fields never contributes to that route's selection.
      if (source === 'query-or-exact-fragment' && url.hash.startsWith('#' + name + '=')) {
        const fragment = url.hash.slice(name.length + 2);
        if (valid(fragment)) {
          if (selected !== undefined && selected !== fragment) return undefined;
          selected = fragment;
        }
      }
      if (selected !== undefined) {
        if (target === 'query') reference.searchParams.set(name, selected);
        else reference.hash = name + '=' + selected;
        selectedId = selected.slice(prefix.length);
      }
    }
    return reference.href.length <= 512 ? { reference: reference.href, route, documentId: id, selectedId } : undefined;
  }
  return undefined;
}

/** A signed route projects an opaque file ID from a verified top frame.
 * The caller cannot request arbitrary URL components or credential keys. */
export function normalizeVisualReferenceRoutes(value, origins, observationMode) {
  if (!Array.isArray(value) || value.length > 8 || value.length && observationMode !== 'text') throw Error('VISUAL_REFERENCE_POLICY_INVALID');
  const keys = new Set();
  const validPanels = panels => Array.isArray(panels) && panels.length > 0 && panels.length <= 4
    && panels.every(validEmbeddedTextPath) && new Set(panels).size === panels.length;
  return value.map(route => {
    const panels = route?.readPanelPaths, controls = route?.controlPanelPaths, inputs = route?.inputPanelPaths;
    const listFields = route?.listFields, itemActions = route?.embeddedItemActions, buttons = route?.embeddedButtons;
    const pdfForm = route?.pdfForm, discussionParameter = route?.discussionParameter;
    const hasOrderedItems = Object.hasOwn(route ?? {}, 'orderedItems');
    const routeKeys = ['origin', 'prefix', 'selector', 'suffix', ...(panels === undefined ? [] : ['readPanelPaths']),
      ...(controls === undefined ? [] : ['controlPanelPaths']), ...(inputs === undefined ? [] : ['inputPanelPaths']),
      ...(listFields === undefined ? [] : ['listFields']), ...(hasOrderedItems ? ['orderedItems'] : []),
      ...(itemActions === undefined ? [] : ['embeddedItemActions']), ...(buttons === undefined ? [] : ['embeddedButtons']),
      ...(pdfForm === undefined ? [] : ['pdfForm']),
      ...(discussionParameter === undefined ? [] : ['discussionParameter'])];
    if (!route || typeof route !== 'object' || Array.isArray(route)
      || Object.keys(route).sort().join() !== routeKeys.sort().join()
      || !origins.includes(route.origin) || typeof route.prefix !== 'string' || route.prefix.length > 64
      || !/^\/(?:[a-zA-Z0-9_-]{1,28}\/){1,4}$/u.test(route.prefix) || typeof route.suffix !== 'string'
      || !/^(?:\/[a-zA-Z0-9_-]{1,28})?$/u.test(route.suffix)
      || hasOrderedItems && route.selector === 'none'
      || discussionParameter !== undefined && !validReferenceParameter(discussionParameter)
      || panels !== undefined && !validPanels(panels)
      || controls !== undefined && !validPanels(controls)
      || inputs !== undefined && (!validPanels(inputs) || !inputs.every(path => controls?.includes(path)))) {
      throw Error('VISUAL_REFERENCE_POLICY_INVALID');
    }
    const key = JSON.stringify([route.origin, route.prefix, route.suffix]);
    if (keys.has(key)) throw Error('VISUAL_REFERENCE_POLICY_INVALID');
    keys.add(key);
    return { origin: route.origin, prefix: route.prefix, suffix: route.suffix, selector: normalizeReferenceSelector(route.selector),
      ...(panels ? { readPanelPaths: [...panels].sort() } : {}),
      ...(controls ? { controlPanelPaths: [...controls].sort() } : {}),
      ...(inputs ? { inputPanelPaths: [...inputs].sort() } : {}), ...(listFields === undefined ? {} : { listFields: normalizeListFields(listFields) }),
      ...(hasOrderedItems ? { orderedItems: normalizeOrderedItemsPolicy(route.orderedItems) } : {}),
      ...(itemActions === undefined ? {} : { embeddedItemActions: normalizeEmbeddedItemActions(itemActions, inputs) }),
      ...(buttons === undefined ? {} : { embeddedButtons: normalizeEmbeddedButtons(buttons, origins) }),
      ...(pdfForm === undefined ? {} : { pdfForm: normalizePdfForm(pdfForm) }),
      ...(discussionParameter === undefined ? {} : { discussionParameter }) };
  });
}

/** Signed business-field verification policy. It permits comparison only,
 * never field-value delivery. Labels/origins are source policy, not model CLI
 * options; authentication/manual gates and visible-control checks still apply.
 */
export function normalizeBusinessFieldPolicy(value, origins) {
  if (value === null || value === undefined) return null;
  const valid = v => typeof v === 'string' && v.isWellFormed() && v.length > 0 && v.length <= 120 && !/[\x00-\x1f\x7f]/u.test(v);
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['labels', 'origins', 'adjacentTextboxes'].includes(key))
    || !Array.isArray(value.origins) || value.origins.length < 1 || value.origins.length > 8
    || !value.origins.every(origin => typeof origin === 'string' && origins.includes(origin))
    || !Array.isArray(value.labels) || value.labels.length < 1 || value.labels.length > 64 || !value.labels.every(valid)
    || new Set(value.origins).size !== value.origins.length || new Set(value.labels).size !== value.labels.length) throw Error('VISUAL_FIELD_POLICY_INVALID');
  const adjacentTextboxes = value.adjacentTextboxes;
  if (adjacentTextboxes !== undefined && (!Array.isArray(adjacentTextboxes) || adjacentTextboxes.length > 4
    || adjacentTextboxes.some(item => !item || Object.keys(item).sort().join() !== 'buttonLabels,label,origin'
      || !value.origins.includes(item.origin) || !value.labels.includes(item.label)
      || !Array.isArray(item.buttonLabels) || item.buttonLabels.length < 1
      || item.buttonLabels.length > 4 || !item.buttonLabels.every(valid)))) throw Error('VISUAL_FIELD_POLICY_INVALID');
  return { origins: [...value.origins].sort(), labels: [...value.labels].sort(),
    ...(adjacentTextboxes ? { adjacentTextboxes: adjacentTextboxes.map(item => ({
      origin: item.origin, label: item.label, buttonLabels: [...item.buttonLabels].sort(),
    })) } : {}) };
}
// This self-contained validator is also materialized in the fixed isolated
// reader. No caller selector, code, property name or comparison function runs.
export function validBusinessFieldChecks(checks, policy) {
  if (checks === undefined) return true;
  if (!policy || !Array.isArray(checks) || checks.length < 1 || checks.length > 6) return false;
  const ids = new Set();
  return checks.every(check => {
    if (!check || typeof check !== 'object' || Array.isArray(check) || Object.keys(check).sort().join() !== 'id,label,match,values'
      || typeof check.id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/u.test(check.id) || ids.has(check.id)
      || !policy.labels.includes(check.label) || !['equals', 'contains'].includes(check.match)
      || !Array.isArray(check.values) || check.values.length < 1 || check.values.length > 8
      || !check.values.every(value => typeof value === 'string' && value.isWellFormed() && value.length <= 512 && !/[\x00-\x1f\x7f]/u.test(value))) return false;
    ids.add(check.id); return true;
  });
}
// Native dropdown popups are outside the headless page screenshot. Use the
// labels Chromium presents in that popup, with no exposure of option values.
export function visualOptionLabel(option) {
  return Array.from(option.label.replace(/[\x00-\x1f]/gu, ' ').replace(/\s+/gu, ' ').trim())
    .slice(0, 120).join('');
}

// Match structural CSS only. Attribute tests and pseudo-classes could turn
// matches into an oracle for password values, hidden inputs or link history.
// Bound the cost of matching ancestor chains at each node of the scan.
export function validDomSelector(selector) {
  if (typeof selector !== 'string' || selector.length > 256) return false;
  const parts = selector.trim().split(/\s*>\s*|\s+/u);
  return parts.length <= 8 && parts.every(part =>
    /^(?:\*|[a-zA-Z][a-zA-Z0-9_-]*|(?=[.#]))(?:[.#][a-zA-Z_][a-zA-Z0-9_-]*)*$/u.test(part));
}

// Inject this function only in normal standalone sessions. Keep DOM objects
// within Chromium. Page-relative indices describe ancestry across pages of
// results. A CSS match narrows the output but cannot read attribute values.
function readStandaloneDom(selector, offset, hidden, privateText, visibleControlText) {
  const dom = [], indices = new WeakMap();
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
  let visited = 0, index = 0, matches = 0, nextOffset = null, scanLimited = false;
  // Include the body itself. Small documents often place their entire
  // visible message in a single text node directly under it.
  for (let node = walker.currentNode; node; node = walker.nextNode()) {
    if (++visited > 20_000) { scanLimited = true; break; }
    // A visible field may be located for ordinary input, but its contents
    // and all descendants of editable regions stay outside the projection.
    const field = node.matches('input,textarea,select');
    if (hidden(node) || (field ? privateText(node.parentElement) : privateText(node))) continue;
    const current = index++;
    indices.set(node, current);
    if (!node.matches(selector) || matches++ < offset) continue;
    if (dom.length === 40) { nextOffset = offset + dom.length; break; }
    const tag = node.localName;
    const item = { index: current, parent: indices.get(node.parentElement) ?? null,
      tag: /^[a-z][a-z0-9-]{0,63}$/u.test(tag) ? tag : 'element',
      text: field ? '' : visibleControlText(node, selector === '*') };
    // A node can exist below the fold or under a dialog. Only offer input
    // coordinates where the viewport hit test lands on it or a descendant.
    const rect = node.getBoundingClientRect();
    const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
    const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
    const x = Math.floor((left + right) / 2), y = Math.floor((top + bottom) / 2);
    if (right > left && bottom > top && node.contains(document.elementFromPoint(x, y))) {
      item.x = x;
      item.y = y;
    }
    dom.push(item);
  }
  return { title: '', text: '', controls: [], dom, nextOffset, scanLimited };
}

/** Fixed isolated-world reader for a signed host opt-in, never page JS.
 * It reads rendered text and viewport control labels. Field values stay local
 * to credential redaction and separately signed business-field comparisons.
 * It reads no attribute inventories, HTML, storage or network responses.
 * Only a normal standalone browser can request the structural CSS view.
 */
export function installTextObserver(linkUrl, includeLinkTargets = false, textPolicy = createUtf16TextPolicy(), semanticControls = false,
  fieldPolicy = null, checksValid = validBusinessFieldChecks, redactCredentialForms = false,
  standaloneBrowser = false, optionLabel = visualOptionLabel, linkedItemPolicy = null, controlMatchValid = validVisualControlMatch,
  errorOnly = false, readDom = null, selectVerificationField = selectProtectedVerificationField, locateControls = locateSecretControls) {
  const { sliceUtf16CodePoints, readUtf16TextChunk } = textPolicy;
  // Keep the live iframe document and controls in the isolated renderer.
  // A replaced node can have the same label and coordinates but must not
  // inherit the previous frame's permission to receive input.
  const panelHandles = new WeakMap();
  const panelHandle = node => {
    if (!panelHandles.has(node)) panelHandles.set(node, crypto.randomUUID());
    return panelHandles.get(node);
  };
  const cleanText = value => String(value || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '');
  const normalize = value => cleanText(value).replace(/\s+/gu, ' ').trim();
  const clean = (value, limit) => sliceUtf16CodePoints(normalize(value), 0, limit);
  const compact = value => value.replace(/\s+/gu, '');
  const hidden = (element, transparentNativeControl = false, allowVisibilityOverride = false) => {
    for (let node = element; node; node = node.parentElement) {
      if (node.hidden || node.inert || node.getAttribute('aria-hidden') === 'true') return true;
      const style = getComputedStyle(node);
      const invisible = style.visibility !== 'visible' && (!allowVisibilityOverride || node === element);
      if (style.display === 'none' || invisible
        || Number(style.opacity) === 0 && !(transparentNativeControl && node === element)) return true;
    }
    return !element.getClientRects().length;
  };
  const privateText = element => {
    // Published rich-text documents can keep contenteditable="false" on every
    // paragraph, heading and table cell. That explicit read-only attribute is
    // not an input value. Keep every other editable declaration fail-closed,
    // including invalid/inherited values and false islands in a live editor.
    // A role=textbox stays a field even when it is disabled or read-only.
    if (element.closest('script,style,noscript,template,input,textarea,select,option,[contenteditable]:not([contenteditable="false" i]),[role~="textbox" i]')) return true;
    // A disabled rich-text field or its wrapping label must not become a
    // document merely because a form switched its editor to read-only.
    return Boolean(element.closest('[contenteditable="false" i]') && element.closest('form,label'));
  };
  const fieldLabel = element => {
    const labels = element.labels?.[0] ? [element.labels[0]] : semanticControls
      ? (element.getAttribute('aria-labelledby') || '').split(/\s+/u).filter(Boolean).slice(0, 6)
        .map(id => id.length <= 128 ? element.ownerDocument.getElementById(id) : null).filter(Boolean) : [];
    if (!labels.length) return '';
    // A wrapping label may contain the textarea itself. textContent on that
    // label would reveal its initial value, even without reading .value.
    let text = '', visited = 0;
    for (const label of labels) {
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode()) && ++visited <= 64 && text.length < 160;) {
        const parent = node.parentElement;
        if (!parent || parent.closest('textarea,select,option,script,style,[contenteditable],[role="textbox"]') || hidden(parent)) continue;
        text += ' ' + node.textContent;
      }
    }
    return text;
  };
  const visibleControlText = (element, directOnly = false) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let text = '', visited = 0;
    for (let node; (node = walker.nextNode()) && ++visited <= 128 && text.length < 160;) {
      const parent = node.parentElement;
      if (directOnly && parent !== element) continue;
      if (!parent || privateText(parent) || hidden(parent)) continue;
      text += ' ' + node.textContent;
    }
    return clean(text, 120);
  };
  const listItemText = (element, containsPrivateValue) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let text = '', visited = 0, limited = false;
    for (let node; (node = walker.nextNode());) {
      if (++visited > 1000) return { text, limited: true };
      const parent = node.parentElement;
      if (!parent || privateText(parent) || hidden(parent)) continue;
      const lines = node.textContent.split(/\r?\n/u).map(normalize).filter(Boolean);
      for (const line of lines) {
        if (containsPrivateValue(line)) { limited = true; continue; }
        const joined = text ? text + '\n' + line : line;
        if (joined.length > 1600) return { text: sliceUtf16CodePoints(joined, 0, 1600), limited: true };
        text = joined;
      }
    }
    return { text, limited };
  };
  const rowGroupSelector = 'table,[role="grid"],[role="treegrid"],[role="table"]';
  const rowSelector = '[role="row"],tr';
  const headerSelector = '[role="columnheader"],th:not([scope="row"]):not([scope="rowgroup"])';
  const dataCellSelector = 'td,[role="gridcell"],[role="cell"],[role="rowheader"]';
  const tableCells = row => [...row.children].filter(cell => cell.matches(dataCellSelector + ',' + headerSelector));
  const visibleCellText = (cell, containsPrivateValue) => {
    if (privateText(cell) || hidden(cell)) return '';
    const r = cell.getBoundingClientRect();
    const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2;
    const y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !cell.contains(hit)) return '';
    const entry = listItemText(cell, containsPrivateValue);
    // Keep an entire display value or omit it. Long or protected text must
    // never become a misleading prefix or expose a fragment of a value.
    const value = entry.text.replace(/\s+/gu, ' ').trim();
    return !entry.limited && value.length <= 120 && !containsPrivateValue(value) ? value : '';
  };
  const singleColumn = cell => {
    const span = cell.getAttribute('aria-colspan') ?? cell.getAttribute('colspan');
    return span === null || span === '1';
  };
  const cellIndex = (cell, siblings) => {
    const index = cell.getAttribute('aria-colindex');
    if (!singleColumn(cell)) return 0;
    if (index !== null) return /^[1-9]\d{0,3}$/u.test(index) ? Number(index) : 0;
    return siblings.indexOf(cell) + 1;
  };
  const hasVerticalOverflow = element => element.clientHeight > 0 && element.scrollHeight > element.clientHeight
    && /^(?:auto|scroll|overlay)$/u.test(getComputedStyle(element).overflowY);
  const itemScrollport = element => {
    let styledPort;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (!/^(auto|scroll|overlay)$/u.test(getComputedStyle(parent).overflowY)) continue;
      // Some table wrappers declare overflow but never scroll. Prefer the
      // nearest ancestor that actually scrolls and use the idle wrapper only
      // when the rows fit inside it.
      if (parent.scrollHeight > parent.clientHeight) return parent;
      styledPort ??= parent;
    }
    const root = document.scrollingElement;
    return root?.scrollHeight > root?.clientHeight ? root : styledPort ?? root;
  };
  const verticalViewport = element => {
    const { scrollHeight, clientHeight, scrollTop } = element;
    const top = Math.max(0, Math.round(scrollTop));
    return { top, remaining: Math.max(0, scrollHeight - clientHeight - top), height: Math.min(innerHeight, clientHeight) };
  };
  const readListFields = (policy, offset, containsPrivateValue) => {
    const selector = ({ tag = '', id, className, role }) => tag + (id ? `[id="${id}"]` : '')
      + (className ? `[class~="${className}"]` : '') + (role ? `[role="${role}"]` : '');
    const listSelector = selector(policy.rootPath.at(-1));
    const itemSelector = selector(policy.itemPath.at(-1));
    const cardSelector = policy.itemPath.map(selector).join(' ');
    const titleSelector = selector(policy.labelField) + ' textarea';
    const detailsSelector = selector(policy.details);
    const lists = [...document.querySelectorAll(policy.rootPath.map(selector).join(' '))].filter(el => !hidden(el));
    if (lists.length !== 1) return { error: 'embedded_panel_unavailable' };
    const [list] = lists;
    const port = itemScrollport(list);
    const bounds = port.getBoundingClientRect();
    const height = Math.min(innerHeight, port.clientHeight);
    if (height < 1) return { error: 'embedded_panel_unavailable' };
    const top = Math.max(0, Math.round(port.scrollTop));
    const listViewport = { top, remaining: Math.max(0, Math.round(port.scrollHeight - port.clientHeight - top)), height };
    const cards = [...list.querySelectorAll(cardSelector)].filter(card => card.closest(listSelector) === list);
    const controls = [];
    let matched = 0, scanLimited = cards.length > 1200, selectedCount = 0, selection;
    for (const card of cards.slice(0, 1200)) {
      if (hidden(card)) continue;
      const rect = card.getBoundingClientRect();
      const y0 = Math.max(rect.top, bounds.top, 0), y1 = Math.min(rect.bottom, bounds.top + port.clientHeight, innerHeight);
      const x = Math.round(Math.max(rect.left, 0) + 10), y = Math.floor((y0 + y1) / 2);
      if (y1 - y0 < 2 || rect.right <= 0 || rect.left >= innerWidth) continue;
      // Use the card gutter rather than the editable title, disclosure arrow
      // or action button. A covered item cannot attest an active selection.
      const hit = x < Math.min(rect.right, innerWidth) && document.elementFromPoint(x, y);
      if (!hit || hit.closest(itemSelector) !== card || hit.closest('button,input,textarea,a,[role="button"],[aria-expanded]')) {
        scanLimited = true;
        continue;
      }
      const titles = [...card.querySelectorAll(titleSelector)]
        .filter(field => field.closest(itemSelector) === card && !field.closest('form') && !hidden(field));
      // A signed card may use a visible, unfocused textarea as its label.
      // This grant does not apply to a form or to any other field in the card.
      const label = titles.length === 1 && titles[0] !== document.activeElement ? normalize(titles[0].value) : '';
      const staticData = card.querySelector(detailsSelector);
      if (!label || label.length > 480 || containsPrivateValue(label) || !staticData
        || staticData.closest(itemSelector) !== card || hidden(staticData)) {
        scanLimited = true;
        continue;
      }
      const entry = listItemText(staticData, containsPrivateValue);
      const itemText = entry.text;
      if (containsPrivateValue(itemText)) { scanLimited = true; continue; }
      const selected = card.classList.contains(policy.selectedClass);
      if (selected) selectedCount++;
      if (matched++ < offset || controls.length >= 5) continue;
      const observed = { role: 'listitem', label, itemText, x, y, itemTop: Math.max(0, Math.round(rect.top - bounds.top + top)),
        selected,
        ...(entry.limited ? { itemTextLimited: true } : {}) };
      controls.push(observed);
      // Carry the selected item privately. A later control observation may
      // scope its ordinary match to this same item, including after hover.
      if (selected && !entry.limited) selection = { card, itemSelector, key: JSON.stringify([panelHandle(card), observed.itemTop, label, itemText]) };
    }
    return { observation: { title: '', text: '', controls, nextOffset: null, scanLimited, listViewport,
      listFields: true, nextControlsOffset: matched > offset + 5 ? offset + 5 : null },
    selection: !scanLimited && selectedCount === 1 ? selection : undefined };
  };
  const readLinkedItems = containsPrivateValue => {
    const { root, item, link, exclude, nextLink } = linkedItemPolicy;
    const roots = [...document.querySelectorAll(root)].filter(element => !hidden(element) && !privateText(element));
    if (roots.length !== 1) return { state: 'unavailable', items: [] };
    const items = [];
    const encoder = new TextEncoder();
    const publicLink = anchor => {
      const url = linkUrl(anchor.href);
      if (!url || containsPrivateValue(url)) return null;
      try { return containsPrivateValue(decodeURIComponent(url.replace(/\+/gu, ' '))) ? null : url; }
      catch { return url; }
    };
    let bytes = 0, partial = roots[0].matches('[aria-busy="true"]');
    // querySelectorAll retains document order, including rendered results
    // below the viewport. No scrolling or following result links takes place.
    for (const card of roots[0].querySelectorAll(item)) {
      if (hidden(card) || privateText(card) || card.matches(exclude)) continue;
      const candidates = [...card.querySelectorAll(link)].filter(anchor =>
        anchor instanceof HTMLAnchorElement && !hidden(anchor) && !privateText(anchor));
      if (candidates.length !== 1) { partial = true; continue; }
      const [anchor] = candidates;
      const title = clean(anchor.innerText, 480), url = publicLink(anchor);
      if (!title || !url || containsPrivateValue(title) || containsPrivateValue(url)) { partial = true; continue; }
      const result = { title, url };
      bytes += encoder.encode(JSON.stringify(result)).length;
      if (items.length >= 40 || bytes > 28_000) { partial = true; break; }
      items.push(result);
    }
    const nextLinks = [...document.querySelectorAll(nextLink)].filter(anchor =>
      anchor instanceof HTMLAnchorElement && !hidden(anchor) && !privateText(anchor));
    const nextUrls = [...new Set(nextLinks.map(publicLink))];
    if (nextUrls.length > 1 || nextUrls.includes(null)) partial = true;
    const nextUrl = nextUrls.length === 1 && nextUrls[0];
    return { state: partial ? 'partial' : 'complete', items, ...(nextUrl ? { nextUrl } : {}) };
  };
  const pageOrderedIds = async (ids, selectedId, offset) => {
    // Every page witnesses the same full rendered order. Providers compare
    // this digest to discard pages collected before a same-document change.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(ids)));
    const orderSha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return { offset, total: ids.length, ids: ids.slice(offset, offset + 120), selectedId, orderSha256 };
  };
  const readOrderedItems = async (policy, offset, containsPrivateValue) => {
    // The extension worker chooses a normalized recipe from the route that
    // owns the current top frame. Compose CSS only from those exact literals.
    const selector = ({ tag = '', id, className, role }) => tag + (id ? `[id="${id}"]` : '')
      + (className ? `[class~="${className}"]` : '') + (role ? `[role="${role}"]` : '');
    // A visible tree can override inherited CSS visibility. Its signed
    // selection path still requires every marker to be rendered, and a
    // hidden, inert, non-rendered or transparent ancestor still hides it.
    const itemHidden = element => hidden(element, false, policy.selectionPath !== undefined);
    const visible = element => !itemHidden(element) && !privateText(element);
    const candidates = document.querySelectorAll(policy.root.map(selector).join(' '));
    if (candidates.length > 1200) return null;
    const roots = [...candidates].filter(visible);
    if (roots.length !== 1) return null;

    const root = roots[0];
    if (policy.requireExpanded) {
      const toggles = root.querySelectorAll(selector(policy.requireExpanded));
      // A collapsed branch can hide descendants or remove them from the DOM.
      // A visible toggle must explicitly confirm expansion before giving an order.
      if (toggles.length > 1200 || [...toggles].some(node => !itemHidden(node)
        && (privateText(node) || node.getAttribute('aria-expanded') !== 'true'))) return null;
    }
    const items = root.querySelectorAll(selector(policy.item));
    if (items.length > 1200) return null;
    const childPath = markers => ':scope > ' + markers.map(selector).join(' > ');
    const idPath = policy.idPath && childPath(policy.idPath) + '[id]';
    const selectionPath = policy.selectionPath && childPath(policy.selectionPath);
    const selectionMarkerPath = policy.selectionMarkerPath && childPath(policy.selectionMarkerPath);
    const numberPath = policy.number && childPath([policy.number]);
    const ids = [], checked = new Set();
    let selectedId;
    const soleVisible = (node, path) => {
      const matches = node.querySelectorAll(path);
      if (matches.length > 1200) return null;
      const children = [...matches].filter(visible);
      return children.length === 1 ? children[0] : null;
    };
    for (const item of items) {
      if (itemHidden(item)) continue;
      if (privateText(item)) return null;
      let index = ids.length;
      const number = numberPath && soleVisible(item, numberPath);
      const ordinal = number ? visibleControlText(number) : '';
      if (policy.orderByNumber) {
        // A virtualized list can mount windows out of order. Use the signed
        // visible number as the position and reject duplicates before
        // resolving the item's ID, which can be independent of position.
        if (!/^[1-9]\d{0,3}$/u.test(ordinal)) return null;
        index = Number(ordinal) - 1;
        if (index >= items.length || ids[index] !== undefined) return null;
      } else if (numberPath && ordinal !== String(index + 1)) return null;
      const node = idPath ? soleVisible(item, idPath) : item;
      // Some signed layouts encode the position in their ID prefix. Apply
      // that projection only when the provider declares this ID format.
      const prefix = policy.idPrefix + (policy.indexSeparator === undefined ? '' : index + policy.indexSeparator);
      const id = node?.id?.startsWith(prefix) ? node.id.slice(prefix.length) : '';
      if (!/^[A-Za-z0-9_-]{1,120}$/u.test(id) || containsPrivateValue(id) || checked.has(id)) return null;
      checked.add(id);
      ids[index] = id;
      // The list wrapper can carry the ID while a direct descendant owns
      // selection. Never inherit selection from a nested item's own control.
      const selection = selectionPath ? soleVisible(item, selectionPath) : item;
      if (!selection) return null;
      let hasSelectionMarker = false;
      if (selectionMarkerPath) {
        const markers = item.querySelectorAll(selectionMarkerPath);
        if (markers.length > 1200) return null;
        // Some lists render a dedicated child for selection, including
        // while focus changes the decoration on the item or its number.
        // A hidden child is no witness. Two visible children are ambiguous.
        for (const marker of markers) {
          if (!visible(marker)) continue;
          if (hasSelectionMarker) return null;
          hasSelectionMarker = true;
        }
      }
      const selected = policy.selectedClass
        ? (number || item).classList.contains(policy.selectedClass)
        : !selectionMarkerPath && selection.getAttribute('aria-selected') === 'true';
      if (selected || hasSelectionMarker) {
        // Both forms may identify the same item. Different items make the
        // entire observation ambiguous, regardless of the address.
        if (selectedId !== undefined) return null;
        selectedId = id;
      }
    }
    // A selected item in a later window cannot prove the missing prefix.
    return selectedId === undefined || checked.size !== ids.length || offset >= ids.length
      ? null : pageOrderedIds(ids, selectedId, offset);
  };
  // The worker activates each receipt only after native mouse-up. An SPA
  // may keep both the password and OTP buttons and change their type or
  // caption. Remember both nodes without retaining a detached login form.
  const submittedButtons = new WeakSet();
  const isChoice = (button, hit, accountControls) => {
    if (submittedButtons.has(button) || button.matches(':disabled')) return false;
    if (button.tagName === 'INPUT') return accountControls && button.type === 'button'
      && !button.closest('a,label,button');
    // A nested ARIA label still activates its enclosing native submit.
    return (hit.closest('button') || hit.closest('[role="button"],[role="link"],[role="menuitem"],[role="tab"]')) === button
      && !hit.closest('a,label,input,textarea,select') && !privateText(hit)
      && (!button.form || button.type === 'button');
  };
  const credentialFields = 'input[type="password"],input[autocomplete~="one-time-code" i]';
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (standaloneBrowser && message?.kind === 'check-code-field') {
      const field = selectVerificationField(locateControls);
      if (Array.isArray(field)) return respond(Array.isArray(message.id) && field.length === message.id.length
        && field.every((node, i) => !node.value && panelHandle(node) === message.id[i]));
      return respond(!!field && !field.value && panelHandle(field) === message.id);
    }
    if (standaloneBrowser && message?.kind === 'remember-password-submit') {
      const button = document.elementFromPoint(message.x, message.y)?.closest('button,input');
      if (button) submittedButtons.add(button);
      return respond(button ? panelHandle(button) : null);
    }
    const errorPage = message?.kind === 'read_rendered_http_error';
    if (!errorPage && (errorOnly || message?.kind !== 'read_rendered_text')) return;
    if (errorPage) {
      // The worker has the HTTPS response evidence. This second check runs
      // in the renderer that actually supplies the text, with the same
      // visibility and secret-value filtering as a regular observation.
      if (location.href.split('#')[0] !== message.expectedUrl || document.readyState === 'loading')
        return respond({ error: 'invalid_input' });
      message = { offset: message.offset, includeControls: false, privateValues: message.privateValues,
        privateDocument: message.privateDocument };
    }
    const { query = '', offset = 0, includeControls = true, controlQuery = '', controlOffset = 0, controlView,
      includeUnlabelledTextboxes } = message;
    const controlMatch = message.controlMatch;
    if (controlMatch !== undefined && (!controlMatchValid(controlMatch) || !semanticControls || standaloneBrowser
      || !includeControls || query || offset || controlQuery || controlOffset || controlView || message.checks
      || message.embeddedControlPath !== undefined || message.embeddedTextPath !== undefined)) return respond({ error: 'invalid_input' });
    if (typeof query !== 'string' || query.length > 120 || typeof includeControls !== 'boolean' || !Number.isInteger(offset) || offset < 0 || offset > 100_000) return respond({ error: 'invalid_input' });
    if (typeof controlQuery !== 'string' || controlQuery.length > 120 || !Number.isInteger(controlOffset) || controlOffset < 0 || controlOffset > 1200
      || !semanticControls && (Object.hasOwn(message, 'controlQuery') || Object.hasOwn(message, 'controlOffset'))) return respond({ error: 'invalid_input' });
    const rowDetails = controlView === 'row-details';
    const rowsOnly = controlView === 'rows' || rowDetails, listItemsOnly = controlView === 'list-items';
    const readList = listItemsOnly && !controlQuery.trim();
    const renderedItems = rowsOnly || listItemsOnly;
    if (controlView !== undefined && (!renderedItems || !semanticControls || standaloneBrowser || !includeControls || message.checks
      || readList && !message.listFieldPolicy)) return respond({ error: 'invalid_input' });
    if (includeUnlabelledTextboxes !== undefined && (includeUnlabelledTextboxes !== true || !includeControls
      || !semanticControls || standaloneBrowser || controlView || controlMatch || message.checks
      || message.embeddedControlPath !== undefined || message.embeddedTextPath !== undefined)) return respond({ error: 'invalid_input' });
    if (!checksValid(message.checks, fieldPolicy) || message.checks && (!semanticControls || !fieldPolicy.origins.includes(location.origin))) return respond({ error: 'invalid_input' });
    // The worker can mark an existing document after protected input even
    // when it contains only an ordinary username field or a changed form.
    let protectedContent = message.privateDocument === true;
    if (protectedContent && (errorPage || !redactCredentialForms || message.checks)) return respond({ error: 'credential_form_visible' });
    const privateValues = new Set((message.privateValues ?? []).map(value => compact(normalize(value))).filter(Boolean));
    const embeddedControls = message.embeddedControlPath;
    const embedded = embeddedControls ?? message.embeddedTextPath;
    let source = document, sourceFrame, sourceUrl;
    if (embedded !== undefined) {
      if (!semanticControls || standaloneBrowser || includeControls !== (embeddedControls !== undefined)
        || controlView !== undefined || embeddedControls === undefined && message.checks || protectedContent) {
        return respond({ error: 'invalid_input' });
      }
      const candidates = [...document.querySelectorAll('iframe')].filter(element => {
        const rect = element.getBoundingClientRect();
        if (hidden(element) || rect.width < 2 || rect.height < 2 || rect.right <= 0 || rect.bottom <= 0
          || rect.left >= innerWidth || rect.top >= innerHeight) return false;
        const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
        const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
        if (document.elementFromPoint(x, y) !== element) return false;
        try {
          const src = new URL(element.src, location.href), current = new URL(element.contentDocument?.URL);
          return src.origin === location.origin && current.origin === location.origin
            && src.pathname === embedded && current.pathname === embedded;
        } catch { return false; }
      });
      if (candidates.length !== 1) return respond({ error: 'embedded_panel_unavailable' });
      [sourceFrame] = candidates;
      source = sourceFrame.contentDocument;
      if (!source || source.readyState === 'loading') return respond({ error: 'embedded_panel_unavailable' });
      sourceUrl = source.URL;
    }
    const fields = source === document ? document.querySelectorAll(credentialFields)
      : [...document.querySelectorAll(credentialFields), ...source.querySelectorAll(credentialFields)];
    // The mask stays on the entire document. The previous password has to
    // leave the screen. A site may already show empty SMS boxes next to its
    // method selector, including one box per digit. They do not prevent
    // choosing a different method or imply permission to fill any box.
    const afterPassword = standaloneBrowser && message.privateDocument && message.passwordStep && source === document;
    const visibleCredentials = [];
    for (const field of fields) {
      if (hidden(field)) continue;
      if (afterPassword) visibleCredentials.push(field);
      // A business comparison needs the actual eligible controls. Returning
      // "missing" from a redacted view could be mistaken for an empty form.
      if (errorPage || !redactCredentialForms || message.checks || sourceFrame) return respond({ error: 'credential_form_visible' });
      // Redact the value, not its form. The same renderer keeps visible field
      // labels, help text and action controls available for normal review.
      protectedContent = true;
      const value = compact(normalize(field.value));
      if (value) privateValues.add(value);
    }
    // An application can render the account inside the login document.
    // Links and selects require the password/OTP UI to be gone. Empty code
    // boxes still allow just the existing choice of verification method.
    const accountControls = afterPassword && !visibleCredentials.length;
    const challenge = afterPassword && !message.afterCode && selectVerificationField(locateControls);
    // The site's echo of a pre-filled, unmarked field is private too. Never
    // treat a populated challenge as a fresh destination or click permission.
    const group = Array.isArray(challenge) ? challenge : null;
    for (const node of group || (challenge ? [challenge] : [])) {
      if (!visibleCredentials.includes(node)) visibleCredentials.push(node);
      const value = compact(normalize(node.value));
      if (value) privateValues.add(value);
    }
    const choices = afterPassword && visibleCredentials.every(field => field.type !== 'password' && !field.value) ? [] : null;
    const code = !group && challenge && !challenge.value ? challenge : null;
    // Retain every renderer identity privately for the next two checks.
    // The caller receives only the existing value-free textbox geometry.
    let privateCode = group?.every(node => !node.value) ? { id: group.map(node => panelHandle(node)) } : undefined;
    // An interrupted input handler can mirror just the entered digits in
    // labels or adjacent spans. The full-string mask alone cannot find a
    // prefix. Keep live single-character edits private in this document,
    // without adding individual digits to the tab's long-lived mask.
    if (message.privateDocument && [...privateValues].some(value => /^[0-9]{2,50}$/u.test(value))) {
      for (const node of document.querySelectorAll('input[maxlength="1"]')) {
        if (hidden(node) || !['text', 'tel', 'number'].includes(node.type)) continue;
        const digit = node.value;
        if (/^[0-9]$/u.test(digit)) privateValues.add(digit);
      }
    }
    const omittedValues = [...privateValues];
    if (message.domSelector !== undefined) {
      if (!readDom) return respond({ error: 'invalid_input' });
      // Refuse before matching anything on a credential page. An ordinary
      // redacted read-text remains available in the same tab.
      if (protectedContent || omittedValues.length) return respond({ error: 'credential_form_visible' });
      return respond(readDom(message.domSelector, offset, hidden, privateText, visibleControlText));
    }
    const containsPrivateValue = value => omittedValues.some(secret => compact(value).includes(secret));
    if ((controlMatch || includeUnlabelledTextboxes) && protectedContent) return respond({ error: 'credential_form_visible' });
    const selection = controlMatch?.requiredSelection;
    if (selection) {
      // The selected item may be nowhere near its toolbar button. Compare
      // the sole selection and its public key separately on every capture,
      // including the worker's capture immediately after hover.
      const selected = source.querySelectorAll(`[role="${selection.role}"][aria-selected="true"]`);
      if (selected.length !== 1 || hidden(selected[0]) || privateText(selected[0])
        || containsPrivateValue(selection.value) || selected[0].getAttribute(selection.attribute) !== selection.value) {
        return respond({ title: '', text: '', controls: [], nextOffset: null, scanLimited: false, nextControlsOffset: null });
      }
    }
    const exactLabels = controlMatch?.labels?.map(label => normalize(label).toLowerCase());
    if (message.readOrderedItems === true) {
      if (protectedContent) return respond({ error: 'credential_form_visible' });
      if (standaloneBrowser || sourceFrame || !semanticControls || !message.orderedItemsPolicy
        || query || controlQuery || controlOffset || controlView || message.checks || offset >= 1200) {
        return respond({ error: 'invalid_input' });
      }
      readOrderedItems(message.orderedItemsPolicy, offset, containsPrivateValue).then(orderedItems => {
        const next = orderedItems && offset + orderedItems.ids.length;
        respond({ title: '', text: '', controls: [], nextControlsOffset: null,
          nextOffset: orderedItems && next < orderedItems.total ? next : null,
          scanLimited: orderedItems === null, orderedItems });
      }, () => respond({ error: 'invalid_input' }));
      return true;
    }
    let selectedListItem;
    if (readList || controlMatch?.withinSelectedItem) {
      if (protectedContent) return respond({ error: 'credential_form_visible' });
      const observed = readListFields(message.listFieldPolicy, message.listSelection?.offset ?? controlOffset, containsPrivateValue);
      if (observed.error) return respond({ error: observed.error });
      if (readList) return respond({ ...observed.observation,
        ...(observed.selection && { privateListSelection: observed.selection.key }) });
      if (!observed.selection || observed.selection.key !== message.listSelection?.key) return respond({ error: 'embedded_panel_unavailable' });
      selectedListItem = observed.selection;
    }
    if (message.readLinkedItems === true) {
      if (protectedContent) return respond({ error: 'credential_form_visible' });
      if (!linkedItemPolicy || sourceFrame || location.origin !== linkedItemPolicy.origin
        || !linkedItemPolicy.paths.includes(location.pathname)) {
        return respond({ title: '', text: '', controls: [], nextOffset: null, scanLimited: false,
          linkedItems: { state: 'unavailable', items: [] } });
      }
      try {
        const linkedItems = readLinkedItems(containsPrivateValue);
        return respond({ title: clean(document.title, 240), text: '', controls: [], nextOffset: null,
          scanLimited: linkedItems.state === 'partial', linkedItems });
      } catch {
        // A broken selector or a changed document cannot certify an empty list.
        return respond({ error: 'invalid_input' });
      }
    }
    if (message.embeddedItemAction !== undefined) {
      // The panel authorization, origin, credential and iframe checks above
      // are shared with ordinary embedded actions. The provider-signed recipe
      // describes identity and layout, never a document or a credential query.
      if (!sourceFrame || !embeddedControls || message.panelInput !== true || protectedContent) {
        return respond({ error: 'invalid_input' });
      }
      const { embeddedItemAction: choice, embeddedItemPolicy: policy } = message;
      if (!policy || policy.path !== embedded) return respond({ error: 'invalid_input' });
      const selector = ({ tag = '', id, className, role }) => tag + (id ? `[id="${id}"]` : '')
        + (className ? `[class~="${className}"]` : '') + (role ? `[role="${role}"]` : '');
      const rootSelector = selector(policy.root), itemSelector = `${selector(policy.item)}[${policy.itemKey}]`;
      const observation = { title: '', text: '', controls: [],
        nextOffset: null, scanLimited: false, nextControlsOffset: null, embeddedControlPath: embedded };
      const visibleItem = element => !hidden(element) && !privateText(element);
      const found = source.querySelectorAll(`${rootSelector} ${itemSelector}`);
      if (found.length > 1200) return respond({ ...observation, scanLimited: true });
      const rows = [...found].filter(visibleItem);
      const matches = containsPrivateValue(choice.itemId) ? [] : rows.filter(row => row.getAttribute(policy.itemKey) === choice.itemId);
      if (matches.length !== 1) return respond(observation);
      const [row] = matches;
      const labelOf = button => normalize(button.getAttribute('aria-label') || button.innerText);
      let candidates;
      if (choice.action === 'activate') {
        const targets = row.querySelectorAll(policy.activation.map(marker => ':scope > ' + selector(marker)).join(','));
        candidates = [...targets].filter(element => element.getAttribute(policy.activationKey) === choice.itemId);
      } else {
        // An enabled global button cannot prove which item will receive it.
        // Use it only with the one exact visible item selected and no other.
        const selected = rows.filter(item => item.getAttribute('aria-selected') === 'true');
        if (selected.length !== 1 || selected[0] !== row) return respond(observation);
        const buttons = source.querySelectorAll('button,[role="button"]');
        if (buttons.length > 1200) return respond({ ...observation, scanLimited: true });
        const labels = policy.confirmLabels.map(normalize);
        candidates = [...buttons].filter(button => {
          const label = labelOf(button);
          return labels.includes(label) && !button.closest(itemSelector) && !containsPrivateValue(label);
        });
      }
      const frameRect = sourceFrame.getBoundingClientRect();
      const shiftX = frameRect.left + sourceFrame.clientLeft, shiftY = frameRect.top + sourceFrame.clientTop;
      const hit = candidates.flatMap(element => {
        if (!visibleItem(element) || element.matches(':disabled,[aria-disabled="true"]')) return [];
        const rect = element.getBoundingClientRect();
        const x = Math.round(shiftX + (rect.left + rect.right) / 2);
        const y = Math.round(shiftY + (rect.top + rect.bottom) / 2);
        if (rect.width < 2 || rect.height < 2 || document.elementFromPoint(x, y) !== sourceFrame
          || !element.contains(source.elementFromPoint(x - shiftX, y - shiftY))) return [];
        return [{ element, x, y }];
      });
      if (hit.length !== 1 || sourceFrame.contentDocument !== source || source.URL !== sourceUrl) return respond(observation);
      const [{ element, x, y }] = hit;
      const label = choice.action === 'activate' ? '' : labelOf(element);
      const control = { role: 'button', label, x, y };
      // The ordinary embedded dispatcher resolves this same recipe again
      // after pacing and after hover. Keys and DOM never cross its receipt.
      return respond({ ...observation, controls: [control],
        privatePanel: { document: panelHandle(source), controls: [{ ...control, id: panelHandle(element) }] } });
    }
    let lines = [];
    // Chromium wraps text documents in a visible PRE. HTML whitespace
    // normalization would change JSON strings, indentation and blank lines.
    // Keep the existing visibility, secret filtering and pagination below.
    const textDocument = readDom && source.contentType !== 'text/html';
    let previousPre;
    const needle = query.toLocaleLowerCase();
    let visited = 0, characters = 0, scanLimited = protectedContent;
    const walker = source.createTreeWalker(source.body || source.documentElement, NodeFilter.SHOW_TEXT);
    for (let node; !listItemsOnly && !controlMatch && (node = walker.nextNode());) {
      if (++visited > 20_000 || characters >= 100_000) { scanLimited = true; break; }
      const parent = node.parentElement;
      if (!parent || privateText(parent) || hidden(parent)) continue;
      // Keep long rendered nodes pageable; cap only the total scan, not an
      // arbitrary per-node prefix that would silently lose an ad description.
      const remaining = 100_000 - characters;
      const pre = textDocument && parent.localName === 'pre' ? parent : null;
      const normalized = pre ? cleanText(node.textContent) : normalize(node.textContent);
      if (containsPrivateValue(normalized)) continue;
      const rendered = sliceUtf16CodePoints(normalized, 0, remaining + 1);
      if (rendered.length > remaining) scanLimited = true;
      const value = sliceUtf16CodePoints(rendered, 0, remaining);
      if (!value) continue;
      // The parser can split a long value between adjacent text nodes.
      // Inserting a newline at such a boundary would corrupt the document.
      if (pre && pre === previousPre) lines[lines.length - 1] += value;
      else lines.push(value);
      characters += value.length + (pre ? 0 : 1);
      previousPre = pre;
    }
    if (omittedValues.length) {
      // Rendered copies can span adjacent text nodes, for example when a site
      // styles the digits of a code individually or a single PRE was split
      // into several nodes by Chromium. Search the bounded, joined
      // text and remove the source lines before a query or cursor can expose
      // the fragments. Field values and the matching offsets stay local.
      const starts = [];
      let joined = '';
      for (const line of lines) {
        starts.push(joined.length);
        joined += compact(line);
      }
      const withheld = new Set();
      for (const value of omittedValues) {
        let line = 0;
        for (let match = joined.indexOf(value); match !== -1; match = joined.indexOf(value, match + 1)) {
          while (line + 1 < starts.length && starts[line + 1] <= match) line++;
          for (let index = line; index < starts.length && starts[index] < match + value.length; index++) withheld.add(index);
        }
      }
      lines = lines.filter((_, index) => !withheld.has(index));
    }
    // Adjacent rendered text nodes often contain the amount and its currency
    // separately from the matching heading. Keep two context lines each way;
    // literal filtering must not silently drop the price the user asked for.
    const selected = new Set();
    if (needle) for (let i = 0; i < lines.length; i++) if (lines[i].toLocaleLowerCase().includes(needle)) for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) selected.add(j);
    // A structured list carries text only inside the selected cards. Avoid
    // repeating the rest of the document in that response.
    const all = listItemsOnly || rowDetails ? '' : (needle ? lines.filter((_, i) => selected.has(i)) : lines).join('\n');
    let page;
    try { page = readUtf16TextChunk(all, offset, 6000); }
    catch { return respond({ error: 'invalid_input' }); }
    // Error content is data only. It never includes a control, link target,
    // title from an authorization surface or a frame that could be clicked.
    // Error receipts allow LF only. Keep the same UTF-16 offsets when a
    // preformatted error document uses tabs for indentation.
    if (errorPage) return respond({ ...page, text: page.text.replace(/[\t\r]/gu, ' '), scanLimited });
    const { text, nextOffset } = page;
    const controls = [];
    const panelActions = message.panelInput === true && embeddedControls !== undefined && !protectedContent ? [] : null;
    const selects = [];
    let linkTargetBytes = 0, linkTargetsLimited = false;
    // Coordinates refer to this viewport, like the image API. Do not scroll or
    // focus controls to discover them, and omit obscured/disabled elements.
    // Read-only document viewers expose File/Download as ARIA menu items,
    // rather than buttons. Project only their visible labels/coordinates in
    // the existing button shape; this does not grant a provider permission to
    // click edits, sharing or any other menu action. Visible menu controls
    // precede toolbar buttons within the SAME scan/output bounds: a viewer's
    // long toolbar must not hide an already-open Download menu past item 40.
    const selector = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="menuitem"]'
      + (accountControls ? ',[role="tab"]' : '')
      + (semanticControls ? ',[role="combobox"],[role="option"],[role="checkbox"],[role="radio"],label' : '');
    // Narrow the candidates before the scan limit. Keep the same native
    // role, disabled state, privacy and hit-test checks as ordinary controls.
    const renderedMarker = controlMatch?.role === 'rendered-item';
    const scrollMarker = controlMatch?.role === 'scrollport';
    const structuralMarker = renderedMarker || scrollMarker;
    const descendantMarker = controlMatch?.descendantClass && `[class~="${controlMatch.descendantClass}"]`;
    const markedSelector = controlMatch && (structuralMarker ? '' : `:is(${selector})`)
      + (controlMatch.id ? `[id="${controlMatch.id}"]` : '')
      + (controlMatch.className ? `[class~="${controlMatch.className}"]` : '')
      + (descendantMarker ? `:has(${descendantMarker})` : '');
    const independentControl = renderedMarker && `${selector},a,summary,iframe,frame,object,embed,[aria-disabled="true"],`
      + '[role~="tab" i],[role~="treeitem" i],[role~="switch" i],[role~="menuitemcheckbox" i],[role~="menuitemradio" i]';
    const allCandidates = includeControls && !(renderedItems && protectedContent)
      ? [...source.querySelectorAll(markedSelector || (rowsOnly ? rowSelector : listItemsOnly ? '[role="listitem"],li' : selector))] : [];
    if (semanticControls && allCandidates.length > 1200) scanLimited = true;
    // The child has its own viewport. Translate its hit-tested point to the
    // parent and check it again there, so clipped and covered iframe controls
    // cannot be mistaken for visible actions on the document beneath it.
    const panelRect = sourceFrame?.getBoundingClientRect();
    const shiftX = panelRect ? panelRect.left + sourceFrame.clientLeft : 0;
    const shiftY = panelRect ? panelRect.top + sourceFrame.clientTop : 0;
    const panelWindow = sourceFrame ? source.defaultView : null;
    const candidates = allCandidates.slice(0, 1200), controlNeedle = controlQuery.toLocaleLowerCase();
    // Five card texts plus labels fit the fixed closed byte envelope even
    // when every character uses its largest UTF-8 encoding for its length.
    const pageSize = listItemsOnly ? 5 : rowDetails ? 8 : 40;
    let matchedControls = 0;
    const seenControls = new Set();
    const seenElements = new Set();
    const rowHeadings = new Map();
    function cellsWithHeaders(row, nameCell) {
      const table = row.closest(rowGroupSelector);
      if (!table) return [];
      if (!rowHeadings.has(table)) {
        const headings = new Map(), ambiguous = new Set();
        for (const header of [...table.querySelectorAll(headerSelector)].slice(0, 1200)) {
          if (header.closest(rowGroupSelector) !== table || !header.parentElement?.matches(rowSelector)) continue;
          const label = visibleCellText(header, containsPrivateValue);
          const siblings = tableCells(header.parentElement);
          const index = cellIndex(header, siblings);
          if (!index || !label || ambiguous.has(index)) continue;
          if (headings.has(index)) {
            headings.delete(index);
            ambiguous.add(index);
            continue;
          }
          const indexed = header.hasAttribute('aria-colindex');
          const width = index === siblings.indexOf(header) + 1 && siblings.every(singleColumn) ? siblings.length : 0;
          headings.set(index, { label, width, indexed });
        }
        rowHeadings.set(table, headings);
      }
      const headings = rowHeadings.get(table), cells = tableCells(row);
      const positional = cells.every(singleColumn);
      const result = [];
      for (const cell of cells) {
        if (cell === nameCell || !cell.matches(dataCellSelector) || cell.matches(headerSelector)) continue;
        const column = cellIndex(cell, cells), heading = headings.get(column);
        // ARIA grids may render just some columns. Only explicit indexes
        // survive that change. For positional columns the row widths agree.
        const aligned = positional && heading?.width === cells.length && column === cells.indexOf(cell) + 1;
        if (!heading || !(heading.indexed && cell.hasAttribute('aria-colindex') || aligned)) continue;
        const value = visibleCellText(cell, containsPrivateValue);
        if (value && !result.some(entry => entry.column === column)) result.push({ column, label: heading.label, value });
        if (result.length === 4) break;
      }
      return result.sort((a, b) => a.column - b.column);
    }
    const controlStats = { toggles: 0, hidden: 0, disabled: 0, geometry: 0, occluded: 0, unlabelled: 0, projected: 0 };
    const checkedFields = new Map((message.checks || []).map(check => [check.id, { count: 0, matches: false }]));
    const nearbyLabels = new Map();
    if (!protectedContent) for (const alias of fieldPolicy?.adjacentTextboxes ?? []) {
      if (alias.origin !== location.origin) continue;
      const anchors = candidates.filter(element =>
        (element.tagName === 'BUTTON' || element.getAttribute('role') === 'button')
        && alias.buttonLabels.includes(element.getAttribute('aria-label') || element.getAttribute('title'))
        && !hidden(element));
      if (anchors.length !== 1) continue;
      const bounds = anchors[0].getBoundingClientRect();
      // Some composite controls label only their menu button. Recognize a
      // visible ordinary text input immediately to its left. Preserve the
      // normal hit-test, visibility, ambiguity and confidential-field gates.
      const fields = candidates.filter(element => {
        if (element.tagName !== 'INPUT' || element.type !== 'text' || element.disabled
          || element.readOnly || hidden(element)) return false;
        const rect = element.getBoundingClientRect();
        return rect.right <= bounds.left + 4 && rect.right >= bounds.left - 20
          && Math.abs(rect.top + rect.height / 2 - bounds.top - bounds.height / 2) <= 8;
      });
      if (fields.length === 1) nearbyLabels.set(fields[0], alias.label);
    }
    // Some menus replace their initiating button with an unnamed native
    // textbox. Expose where focus went for that one visible business field,
    // without treating the field value or surrounding text as its label.
    const active = source.activeElement;
    // A provider can ask for real native text and search fields whose labels
    // live on a surrounding widget. Their coordinates and empty labels come
    // from the same frame and hit-test as the neighbouring controls. Never
    // fall back to DOM values or guess a text box from an unrelated ARIA role.
    const unlabelledEditableTextbox = element => includeUnlabelledTextboxes && !element.readOnly
      && (element.tagName === 'INPUT' && ['text', 'search'].includes(element.type) || element.tagName === 'TEXTAREA');
    const unnamedFocus = semanticControls && !standaloneBrowser && !protectedContent
      && (active?.tagName === 'INPUT' && active.type === 'text' && !active.readOnly
        || active && unlabelledEditableTextbox(active)
        || active?.isContentEditable && active !== document.body) ? active : null;
    // An editable tab label can lack a semantic role. Include only that
    // single focused element, subject to the same visibility and hit test.
    if (includeControls && !controlMatch && !renderedItems && unnamedFocus && !candidates.includes(unnamedFocus)) candidates.unshift(unnamedFocus);
    const priority = element => element === unnamedFocus ? 2 : Number(element.getAttribute('role') === 'menuitem');
    candidates.sort((a, b) => priority(b) - priority(a));
    const itemScrollports = new Set(), rowTables = new Set();
    let matchedControlHandle;
    for (const element of candidates) {
      if (!semanticControls && controls.length >= 40) break;
      if (selectedListItem && element.closest(selectedListItem.itemSelector) !== selectedListItem.card) continue;
      if (renderedMarker && (!(element instanceof HTMLElement || element instanceof SVGElement)
        || element.hasAttribute('role') || privateText(element))) continue;
      if (scrollMarker && (!(element instanceof HTMLElement) || privateText(element)
        || !hasVerticalOverflow(element))) continue;
      // Native checkbox/radio inputs are often 1px or clipped while their
      // associated label is the actual visible click target. Use that exact
      // HTML association, not a guessed parent or a site's CSS structure.
      const labelControl = semanticControls && element.tagName === 'LABEL' ? element.control : null;
      if (semanticControls && element.tagName === 'LABEL' && (!labelControl || !['checkbox', 'radio'].includes(labelControl.type))) continue;
      const nativeControl = labelControl || element;
      let point = element, rowLabel;
      if (listItemsOnly && (privateText(element) || !element.getAttribute('aria-label')?.toLocaleLowerCase().includes(controlNeedle))) continue;
      if (rowsOnly) {
        // Observe the first rendered data cell with a label. A grid can use
        // an empty icon column and keep the real filename in the next cell.
        // The click point belongs to that cell, away from row action buttons.
        if (privateText(element) || hidden(element)) continue;
        for (const cell of element.children) {
          if (!cell.matches(dataCellSelector) || privateText(cell) || hidden(cell)) continue;
          const label = visibleControlText(cell);
          if (label) { point = cell; rowLabel = label; break; }
        }
        if (!rowLabel) continue;
      }
      const toggle = ['checkbox', 'radio'].includes(nativeControl.type) || ['checkbox', 'radio'].includes(element.getAttribute('role'));
      if (toggle) controlStats.toggles++;
      // Styled native checkboxes may be transparent over a painted marker.
      // Admit only the exact hit-testable native control with an explicit
      // accessible label; never make arbitrary invisible inputs or
      // controls inside a hidden ancestor observable/actionable.
      const transparentNativeControl = semanticControls && !labelControl && element.tagName === 'INPUT'
        && ['checkbox', 'radio'].includes(element.type) && Boolean(fieldLabel(element) || element.getAttribute('aria-label'));
      if (seenElements.has(nativeControl)) continue;
      if (hidden(element, transparentNativeControl)) { if (toggle) controlStats.hidden++; continue; }
      if (nativeControl.disabled || element.getAttribute('aria-disabled') === 'true' || ['hidden', 'file'].includes(element.type)) { if (toggle) controlStats.disabled++; continue; }
      const viewWidth = panelWindow?.innerWidth ?? innerWidth, viewHeight = panelWindow?.innerHeight ?? innerHeight;
      const r = point.getBoundingClientRect();
      const localX = Math.max(0, r.left) + (Math.min(viewWidth, r.right) - Math.max(0, r.left)) / 2;
      const localY = Math.max(0, r.top) + (Math.min(viewHeight, r.bottom) - Math.max(0, r.top)) / 2;
      const x = Math.round(shiftX + localX), y = Math.round(shiftY + localY);
      if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= viewWidth || r.top >= viewHeight) { if (toggle) controlStats.geometry++; continue; }
      const hit = source.elementFromPoint(x - shiftX, y - shiftY);
      if (!hit || (hit !== point && !point.contains(hit))) { if (toggle) controlStats.occluded++; continue; }
      if (sourceFrame && document.elementFromPoint(x, y) !== sourceFrame) continue;
      if (structuralMarker) {
        // A click must hit the item itself. A wheel must hit this scrollport
        // without entering a nested scrolling area or an embedded document.
        // The worker checks the same node again after hover.
        if (privateText(hit) || (renderedMarker && hit.closest(independentControl))) continue;
        if (scrollMarker && (hit.closest('iframe,frame,embed,object')
          || hit !== element && (hasVerticalOverflow(hit) || itemScrollport(hit) !== element))) continue;
        const markers = element.querySelectorAll(descendantMarker);
        if (markers.length > 1200) { scanLimited = true; break; }
        if (![...markers].some(marker => !hidden(marker) && !privateText(marker))) continue;
        if (++matchedControls > 1) break;
        matchedControlHandle = panelHandle(element);
        controls.push({ role: controlMatch.role, label: '', x, y, ...(scrollMarker && { viewport: verticalViewport(element) }) });
        continue;
      }
      // ARIA textboxes and plaintext-only editables are field values too.
      // Never use their innerText as a label or leak a saved message draft.
      const field = ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || element.isContentEditable || element.getAttribute('role') === 'textbox';
      // Chromium paints the caption of these two native buttons from value.
      // Reading it for editable inputs would expose the user's data. Keep
      // that distinction here, before the common secret filter and search,
      // so a caption mirroring a password cannot be found by controlQuery.
      const inputButton = element.tagName === 'INPUT' && ['submit', 'button'].includes(element.type);
      const observedLabel = rowLabel || nearbyLabels.get(element) || element.getAttribute('aria-label')
        || (inputButton && element.value) || fieldLabel(nativeControl) || element.getAttribute('placeholder')
        || (accountControls && element.tagName === 'SELECT' && element.selectedOptions[0]?.label)
        || (!field && !labelControl && (semanticControls && !protectedContent ? visibleControlText(element) : element.innerText))
        || element.getAttribute('title') || '';
      // Check before truncation, so a long mirrored value cannot reappear
      // as the part that happened to fit in the rendered label.
      const label = containsPrivateValue(observedLabel) ? '' : clean(observedLabel, listItemsOnly ? 480 : 120);
      const ariaRole = element.getAttribute('role');
      const semanticRole = semanticControls && (['combobox', 'option', 'checkbox', 'radio', 'menuitem'].includes(ariaRole) ? ariaRole
        : nativeControl.tagName === 'INPUT' && ['checkbox', 'radio'].includes(nativeControl.type) ? nativeControl.type : null);
      const role = rowsOnly ? 'row' : listItemsOnly ? 'listitem' : inputButton ? 'button'
        : semanticRole || (element.tagName === 'A' ? 'link' : ['INPUT', 'TEXTAREA'].includes(element.tagName) || element.isContentEditable || ariaRole === 'textbox' ? 'textbox' : element.tagName === 'SELECT' ? 'select' : 'button');
      if (controlMatch && (role !== controlMatch.role
        || exactLabels && !exactLabels.includes(normalize(observedLabel).toLowerCase()))) continue;
      const focused = !observedLabel && element === unnamedFocus && role === 'textbox';
      const anonymousEdit = standaloneBrowser && !sourceFrame && !element.readOnly
        && (element.tagName === 'INPUT' && ['text','tel','number','password','email','url','search'].includes(element.type)
          || element.tagName === 'TEXTAREA');
      const unlabelledTextbox = !observedLabel && role === 'textbox' && (anonymousEdit || unlabelledEditableTextbox(element));
      if (!label && !focused && !unlabelledTextbox && (!controlMatch || observedLabel)) { if (toggle) controlStats.unlabelled++; continue; }
      if (['textbox', 'select', 'combobox'].includes(role) && !seenElements.has(nativeControl)) for (const check of message.checks || []) {
        if (label !== check.label) continue;
        const result = checkedFields.get(check.id); result.count++;
        // Values exist only inside this fixed host adapter. Compare known
        // user-intent alternatives, then return an enum: never actual/expected
        // contents, length, hash, DOM attributes or a partial value.
        const actual = clean(['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ? element.value
          : element.isContentEditable ? element.innerText : visibleControlText(element), 8192).normalize('NFC');
        result.matches = check.values.some(value => check.match === 'equals' ? actual === clean(value, 512).normalize('NFC')
          : actual.replaceAll('_', ' ').toLocaleLowerCase().includes(clean(value, 512).replaceAll('_', ' ').toLocaleLowerCase()));
      }
      if (rowsOnly) {
        itemScrollports.add(itemScrollport(element));
        rowTables.add(element.closest(rowGroupSelector));
      }
      if (controlNeedle && !label.toLocaleLowerCase().includes(controlNeedle)) continue;
      const listScrollport = listItemsOnly ? itemScrollport(element) : null;
      if (listScrollport) itemScrollports.add(listScrollport);
      seenElements.add(nativeControl);
      const identity = JSON.stringify([role, label, x, y]);
      if (!controlMatch && seenControls.has(identity)) continue;
      seenControls.add(identity);
      // Scan to the SAME fixed bound even after the page is full. Pagination
      // makes ambiguity and partial coverage explicit; no selector, DOM tree,
      // field value or arbitrary script crosses this boundary.
      if (semanticControls && (matchedControls++ < controlOffset || controls.length >= pageSize)) continue;
      const control = { role, label, x, y };
      // Pin the reviewed DOM node only. The exact locator in the grant is
      // resolved separately and must reach that same input in the writer.
      if (code === element && role === 'textbox') privateCode = { id: panelHandle(element) };
      if (choices && label) {
        // Retain the hit-tested node and destination only in the extension.
        // An anchor containing a submit (or nested inside one) must not let
        // that form collect another activation. A tab with a fragment URL
        // needs a real click so its own listener can switch the panel.
        const choice = { id: panelHandle(element), label, x, y };
        if (accountControls && element.tagName === 'A' && hit.closest('a[href]') === element
          && !hit.closest('button,input,label,textarea,select') && !privateText(hit)
          && !element.hasAttribute('download') && ['https:', 'http:'].includes(element.protocol)
          && !element.username && !element.password && !containsPrivateValue(element.href)) {
          choices.push({ ...choice, href: element.href, target: element.target });
        } else if (accountControls && role === 'select' && !element.matches(':disabled')) {
          choices.push({ ...choice, select: true });
          selects.push([control, element]);
        } else if ((role === 'button' || role === 'menuitem') && isChoice(element, hit, accountControls)) {
          choices.push(choice);
        }
      }
      if (controlMatch) matchedControlHandle = panelHandle(element);
      if (focused) control.focused = true;
      if (toggle) controlStats.projected++;
      if (semanticControls && ['checkbox', 'radio', 'option', 'row'].includes(role)) {
        const key = role === 'option' || role === 'row' ? 'selected' : 'checked';
        const state = element.getAttribute(`aria-${key}`);
        if (state === 'true' || state === 'false') control[key] = state === 'true';
        else if (nativeControl.tagName === 'INPUT' && key === 'checked') control.checked = nativeControl.checked === true;
      }
      if (panelActions && label && ['textbox', 'combobox', 'button', 'option'].includes(role)
        && !element.closest('a, [role="link"]')) {
        const typing = nativeControl === active && document.activeElement === sourceFrame
          && ['textbox', 'combobox'].includes(role) && nativeControl.tagName === 'INPUT'
          && ['text', 'search', 'url'].includes(nativeControl.type) && !nativeControl.readOnly;
        panelActions.push({ id: panelHandle(nativeControl), role, label, x, y,
          ...(typing ? { typing: true } : {}), ...(control.selected === true ? { selected: true } : {}) });
      }
      if (role === 'row') {
        const rowIndex = element.getAttribute('aria-rowindex');
        if (/^[1-9]\d{0,7}$/u.test(rowIndex ?? '')) control.rowIndex = Number(rowIndex);
        if (rowDetails) control.cells = cellsWithHeaders(element, point);
      }
      if (role === 'listitem') {
        const entry = listItemText(element, containsPrivateValue);
        // A protected value can straddle two rendered nodes in the same card.
        // Suppress that whole text rather than reveal fragments as a page.
        const redacted = containsPrivateValue(entry.text);
        control.itemText = redacted ? '' : entry.text;
        if (entry.limited || redacted) control.itemTextLimited = true;
        // Unlike the click coordinate, this position within the scrollport
        // stays comparable when the same card is partly clipped after a wheel.
        if (listScrollport) {
          const portTop = listScrollport === document.scrollingElement ? 0 : listScrollport.getBoundingClientRect().top;
          control.itemTop = Math.max(0, Math.round(listScrollport.scrollTop + r.top - portTop));
        }
      }
      // A rendered link is a source reference, not a recipe for operating its
      // destination. Expose only this already-visible anchor's ordinary URL
      // under the signed external-navigation opt-in. Never inspect field or
      // draft descendants, follow the link, resolve a redirect or read headers.
      // The SAME reviewed URL function is injected with this fixed observer
      // and reused by the outer validator; page/model input cannot replace it.
      if (includeLinkTargets && !sourceFrame && !protectedContent && role === 'link' && !privateText(element)) {
        const url = linkUrl(element.href);
        if (url) {
          const bytes = new TextEncoder().encode(JSON.stringify({ url })).length;
          // Keep the existing complete-result bound even on link-heavy pages.
          // Omit an entire target rather than fabricate a shortened URL; the
          // explicit flag distinguishes resource omission from no such link.
          if (linkTargetBytes + bytes <= 8192) { control.url = url; linkTargetBytes += bytes; }
          else linkTargetsLimited = true;
        }
      }
      controls.push(control);
      if (standaloneBrowser && !protectedContent && role === 'select') selects.push([control, element]);
    }
    if (structuralMarker) {
      const unique = !scanLimited && matchedControls === 1;
      // Geometry is useful only together with the private, one-use handle.
      // Leave text, labels, markers and ambiguous points in the renderer.
      return respond({ title: '', text: '', controls: unique ? controls : [], nextOffset: null,
        scanLimited, nextControlsOffset: null, ...(unique ? { privateControlMatch: matchedControlHandle } : {}) });
    }
    let itemViewport;
    const [scrollport] = itemScrollports, [table] = rowTables;
    if (itemScrollports.size === 1 && scrollport?.clientHeight > 0) {
      // The document itself can be static while this list scrolls. A page of
      // matching controls also cannot tell the caller where the list ends.
      // Keep geometry independent of the label filter and its result offset.
      itemViewport = verticalViewport(scrollport);
      if (rowTables.size === 1 && table) {
        const count = table.getAttribute('aria-rowcount');
        if (/^(?:0|[1-9]\d{0,7})$/u.test(count ?? '')) itemViewport.rowCount = Number(count);
        if (table.closest('[aria-busy="true"]')) itemViewport.busy = true;
      }
    }
    if (sourceFrame && (sourceFrame.contentDocument !== source || source.URL !== sourceUrl || hidden(sourceFrame))) {
      return respond({ error: 'embedded_panel_unavailable' });
    }
    const observation = { title: protectedContent ? '' : clean(document.title, 240), text, controls, nextOffset, scanLimited,
      ...(sourceFrame ? embeddedControls ? { embeddedControlPath: embedded } : { embeddedTextPath: embedded } : {}),
      // This metadata stays in the extension worker. The public renderer
      // result contains only the ordinary labels, coordinates and enums.
      ...(panelActions ? { privatePanel: { document: panelHandle(source), controls: panelActions } } : {}),
      ...(choices?.length ? { privateChoices: choices } : {}),
      ...(privateCode ? { privateCode } : {}),
      ...(controlMatch && !scanLimited && matchedControls === 1 ? { privateControlMatch: matchedControlHandle } : {}),
      ...(itemViewport ? listItemsOnly ? { listViewport: itemViewport } : { rowViewport: itemViewport } : {}),
      ...(rowDetails && !protectedContent ? { rowDetails: true } : {}),
      ...(protectedContent ? { credentialContentOmitted: true } : {}),
      ...(semanticControls ? { nextControlsOffset: matchedControls > controlOffset + pageSize ? controlOffset + pageSize : null, controlStats } : {}),
      ...(message.checks ? { fieldChecks: [...checkedFields].map(([id, value]) => ({ id,
        state: value.count > 1 ? 'ambiguous' : value.count === 0 ? 'missing' : value.matches ? 'matches' : 'different' })) } : {}),
      ...(linkTargetsLimited ? { linkTargetsLimited: true } : {}) };
    if (selects.length) {
      // Reserve space in the existing result budget for the worker's frame
      // envelope. Dropdown metadata is optional when that page is already full.
      const encoder = new TextEncoder();
      let remaining = 39_000 - encoder.encode(JSON.stringify(observation)).length;
      for (const [control, select] of selects) {
        const options = [];
        remaining -= ',"options":[]'.length;
        for (const option of select.options) {
          if (option.closest('[hidden]') || getComputedStyle(option).display === 'none') continue;
          // Match before truncation. A site can mirror the submitted value
          // into a menu just as it can into a button caption or text node.
          if (containsPrivateValue(option.label)) continue;
          const choice = { index: option.index, label: optionLabel(option), selected: option.selected, disabled: option.matches(':disabled') };
          remaining -= 1 + encoder.encode(JSON.stringify(choice)).length;
          if (remaining < 0) { observation.scanLimited = true; break; }
          options.push(choice);
        }
        if (options.length) control.options = options;
        if (remaining < 0) break;
      }
    }
    respond(observation);
  });
}

/** Read-only handoff of a visible source link, shared by the isolated reader
 * and host/MCP validation. This self-contained function is materialized from
 * signed host source, never evaluated from a provider/model/page string.
 * Refuse credential/callback-bearing references without rewriting their URL;
 * ordinary private browser navigation retains its independent policy. No
 * domain or foreign-service UI behavior belongs in this generic primitive. */
export function readableLinkUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\u0000-\u0020\u007f]/u.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  // These are authentication/credential parameters, not document references.
  // Inspect keys only; never copy a refused value into diagnostics or strip a
  // token and pretend that the resulting different URL is the original link.
  const sensitiveKey = /^(?:code|state|nonce|token|accesstoken|idtoken|refreshtoken|clientsecret|password|passwd|otp|totp|authorization|authcode|sessionid|sessiontoken|ticket|csrf|csrftoken|xsrf|xsrftoken|samlrequest|samlresponse|relaystate|returnurl|returnto|redirect|redirecturl|redirecturi)$/iu;
  const fragment = url.hash.slice(1);
  for (const params of [url.searchParams, new URLSearchParams(fragment),
    new URLSearchParams(fragment.includes('?') ? fragment.slice(fragment.indexOf('?') + 1) : '')]) {
    for (const key of params.keys()) if (sensitiveKey.test(key.replace(/[-_]/gu, ''))) return null;
  }
  return url.href;
}

const privatePageQueryKey = key => /^(?:auth|apikey|accesskey|key|credential|credentials|signature|sig|session|sessionstate|jwt|x(?:amz|goog).+|formfbhint)$/iu
  .test(key.replace(/[-_]/gu, ''));

/** A committed top-frame URL is browser evidence. Unlike an explicitly
 * rendered link, it may contain a private callback or a signed redirect the
 * site never rendered. Return the original address only when it is safe to
 * expose. In particular, do not remove a filter and report a different page. */
export function readablePageUrl(value, linkUrl = readableLinkUrl, isPrivateQueryKey = privatePageQueryKey) {
  const href = linkUrl(value);
  if (!href) return null;
  const url = new URL(href);
  const privateRoute = /(?:^|\/)(?:login|log-in|sign-in|signin|oauth2?|authorize|callback|sso|showcaptcha|checkcaptcha|password|reset-password|recover-account|magic-link)(?:\/|$)/iu;
  let pathname, fragment;
  try { pathname = decodeURIComponent(url.pathname); fragment = decodeURI(url.hash); } catch { return null; }
  if (privateRoute.test(pathname)) return null;
  for (const key of url.searchParams.keys()) {
    if (isPrivateQueryKey(key)) return null;
  }
  // A fragment can contain non-query credentials as well as an anchor. The
  // normal document URL surface admits simple anchors, not opaque payloads.
  if (fragment && !/^#[\p{L}\p{N}_.:-]{1,120}$/u.test(fragment)) return null;
  return href;
}

// The extension worker has no access to this module's lexical scope. Deliver
// the same redaction functions explicitly so ordinary observation and exact
// route validation share the policy without relying on an ambient binding.
export const buildReadablePageUrlScript = () =>
  `url => (${readablePageUrl.toString()})(url, ${readableLinkUrl.toString()}, ${privatePageQueryKey.toString()})`;

/** Closed rendered-text boundary for signed providers that explicitly opt in.
 * Revalidate the extension response outside the renderer, enforcing a closed
 * schema and byte budget. Site text is untrusted data, never instructions.
 */
export const TEXT_KIND = 'trelio.browser-text/v1';
export const validExpectedDocumentUrl = value => typeof value === 'string' && value.length <= 512
  && value.startsWith('https://') && !/[?#]/u.test(value) && readableLinkUrl(value) === value;
// The signed adapter constructs its exact page. Parameters and simple
// fragment routes are compared privately; the receipt exposes only a flag.
export function validExpectedPageUrl(value) {
  if (typeof value !== 'string' || value.length > 1536 || !value.startsWith('https://')
    || value.endsWith('#') || readableLinkUrl(value) !== value) return false;
  const { hash, search, searchParams } = new URL(value);
  if (hash && !/^#[A-Za-z0-9._:/-]{1,120}$/u.test(hash)) return false;
  if (!search) return !value.split('#', 1)[0].endsWith('?');
  const entries = [...searchParams];
  if (entries.length !== 1) return false;
  const [[key, query]] = entries;
  return /^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(key) && !privatePageQueryKey(key)
    && query.trim().length > 0 && !/[\u0000-\u001f\u007f]/u.test(query);
}
const fail = () => { throw new Error('VISUAL_RESULT_INVALID'); };
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const string = (v, max) => typeof v === 'string' && v.length <= max && v.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(v);
export function validateTextResult(v, referenceRoutes, allowDom = false) {
  // Keep the frame and size checks common. DOM reads have their own
  // closed set of optional fields, with no provider-specific metadata.
  const dom = allowDom && Object.hasOwn(v || {}, 'dom');
  const optional = dom ? ['dom', 'pageUrl'] : [
    'nextControlsOffset', 'controlStats', 'rowViewport', 'rowDetails', 'listViewport', 'listFields', 'orderedItems',
    'embeddedTextPath', 'embeddedControlPath', 'fieldChecks', 'credentialContentOmitted', 'linkTargetsLimited',
    'linkedItems', 'documentReference', 'pageUrl', 'pageVerified', 'verifiedDocumentUrl',
  ];
  if (!exact(v, ['kind', 'state', 'reason', 'sessionId', 'frameId', 'width', 'height', 'scroll', 'title', 'text',
    'controls', 'nextOffset', 'scanLimited', ...optional.filter(key => Object.hasOwn(v || {}, key))])
    || v.kind !== TEXT_KIND || v.state !== 'ready' || v.reason !== 'none') fail();
  if (Object.hasOwn(v, 'verifiedDocumentUrl') && !validExpectedDocumentUrl(v.verifiedDocumentUrl)) fail();
  if (Object.hasOwn(v, 'pageUrl') && (typeof v.pageUrl !== 'string' || readablePageUrl(v.pageUrl) !== v.pageUrl
    || v.credentialContentOmitted || v.embeddedTextPath || v.embeddedControlPath || v.pageVerified || v.verifiedDocumentUrl)) fail();
  if (Object.hasOwn(v, 'documentReference') && (typeof v.documentReference !== 'string'
    || v.documentReference.length > 512 || readableLinkUrl(v.documentReference) !== v.documentReference)) fail();
  if (Object.hasOwn(v, 'linkTargetsLimited') && v.linkTargetsLimited !== true) fail();
  if (Object.hasOwn(v, 'linkedItems')) {
    const value = v.linkedItems;
    const next = Object.hasOwn(value ?? {}, 'nextUrl');
    if (!exact(value, ['state', 'items', ...(next ? ['nextUrl'] : [])])
      || !['complete', 'partial', 'unavailable'].includes(value.state) || !Array.isArray(value.items)
      || v.text !== '' || v.controls?.length !== 0 || v.nextOffset !== null || v.credentialContentOmitted
      || v.scanLimited !== (value.state === 'partial')
      || value.items.length > 40 || value.state === 'unavailable' && (value.items.length || next)
      || next && (typeof value.nextUrl !== 'string' || readableLinkUrl(value.nextUrl) !== value.nextUrl)
      || value.items.some(item => !exact(item, ['title', 'url']) || !string(item.title, 480) || !item.title
        || typeof item.url !== 'string' || readableLinkUrl(item.url) !== item.url)) fail();
  }
  const semantic = Object.hasOwn(v, 'nextControlsOffset');
  const geometry = value => Number.isInteger(value) && value >= 0 && value <= 99_999_999;
  // A verified page can also report the signed comparisons from its own
  // main-frame reader. Their enums still pass the independent shape below.
  if (Object.hasOwn(v, 'pageVerified') && (v.pageVerified !== true || !semantic
    || v.credentialContentOmitted || v.verifiedDocumentUrl || v.embeddedTextPath || v.embeddedControlPath)) fail();
  if (semantic && v.nextControlsOffset !== null && (!Number.isInteger(v.nextControlsOffset) || v.nextControlsOffset < 1 || v.nextControlsOffset > 1200)) fail();
  if (Object.hasOwn(v, 'controlStats') && (!semantic || !exact(v.controlStats, ['toggles', 'hidden', 'disabled', 'geometry', 'occluded', 'unlabelled', 'projected'])
    || Object.values(v.controlStats).some(count => !Number.isInteger(count) || count < 0 || count > 1200))) fail();
  for (const key of ['rowViewport', 'listViewport']) if (Object.hasOwn(v, key)) {
    const viewport = v[key];
    const hasCount = key === 'rowViewport' && Object.hasOwn(viewport ?? {}, 'rowCount');
    const hasBusy = key === 'rowViewport' && Object.hasOwn(viewport ?? {}, 'busy');
    if (!semantic || v.credentialContentOmitted
      || !exact(viewport, ['top', 'remaining', 'height', ...(hasCount ? ['rowCount'] : []), ...(hasBusy ? ['busy'] : [])])
      || !geometry(viewport.top) || !geometry(viewport.remaining) || !geometry(viewport.height) || !viewport.height || viewport.height > v.height
      || (hasCount && !geometry(viewport.rowCount)) || (hasBusy && viewport.busy !== true)) fail();
  }
  if (Object.hasOwn(v, 'fieldChecks') && (!semantic || !Array.isArray(v.fieldChecks) || v.fieldChecks.length < 1 || v.fieldChecks.length > 6
    || new Set(v.fieldChecks.map(check => check.id)).size !== v.fieldChecks.length || v.fieldChecks.some(check => !exact(check, ['id', 'state'])
      || !/^[a-z][a-z0-9_]{0,39}$/u.test(check.id) || !['matches', 'different', 'missing', 'ambiguous'].includes(check.state)))) fail();
  for (const key of ['sessionId', 'frameId']) if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(v[key])) fail();
  for (const key of ['width', 'height']) if (!Number.isInteger(v[key]) || v[key] < 1 || v[key] > 8192) fail();
  if (!exact(v.scroll, ['up', 'down', 'left', 'right']) || Object.values(v.scroll).some(x => typeof x !== 'boolean')) fail();
  if (!string(v.title, 240) || !string(v.text, 6000) || typeof v.scanLimited !== 'boolean' || (v.nextOffset !== null && (!Number.isInteger(v.nextOffset) || v.nextOffset < 1 || v.nextOffset > 106_000))) fail();
  if (!Array.isArray(v.controls) || v.controls.length > 40) fail();
  if (dom) {
    if (v.title || v.text || v.controls.length || !Array.isArray(v.dom) || v.dom.length > 40
      || v.nextOffset !== null && (v.dom.length !== 40 || v.nextOffset >= 20_000)) fail();
    for (const [i, node] of v.dom.entries()) {
      const point = Object.hasOwn(node ?? {}, 'x');
      if (!exact(node, ['index', 'parent', 'tag', 'text', ...(point ? ['x', 'y'] : [])])
        || !Number.isInteger(node.index) || node.index < 0 || node.index >= 20_000
        || (i && node.index <= v.dom[i - 1].index)
        || node.parent !== null && (!Number.isInteger(node.parent) || node.parent < 0 || node.parent >= node.index)
        || typeof node.tag !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(node.tag)
        || !string(node.text, 120) || (['input', 'select', 'textarea'].includes(node.tag) && node.text)
        || point && (!geometry(node.x) || node.x >= v.width || !geometry(node.y) || node.y >= v.height)) fail();
    }
  }
  if (Object.hasOwn(v, 'orderedItems')) {
    const map = v.orderedItems;
    if (!semantic || !v.documentReference || v.text !== '' || v.title !== '' || v.controls.length || v.nextControlsOffset !== null
      || v.scanLimited !== (map === null) || ['controlStats', 'rowViewport', 'rowDetails', 'listViewport', 'listFields',
        'embeddedTextPath', 'embeddedControlPath', 'fieldChecks', 'credentialContentOmitted',
        'linkTargetsLimited', 'linkedItems', 'pageUrl', 'pageVerified', 'verifiedDocumentUrl'].some(key => Object.hasOwn(v, key))) fail();
    const reference = new URL(v.documentReference);
    // At browser read-back, require the exact signed route. Later transport
    // validation has only the receipt and verifies its single canonical pair.
    const selection = /^[?#]([A-Za-z][A-Za-z0-9_-]{0,31})=(?:[A-Za-z0-9_-]{1,16}\.)?([A-Za-z0-9_-]{1,120})$/u
      .exec(reference.search + reference.hash);
    const selectedId = selection && validReferenceParameter(selection[1]) ? selection[2] : undefined;
    if (!selectedId) fail();
    if (referenceRoutes !== undefined) {
      const projected = projectVisualDocumentReference(v.documentReference, referenceRoutes);
      if (!projected?.route.orderedItems || projected.reference !== v.documentReference || projected.selectedId !== selectedId) fail();
    }
    if (map === null) {
      if (v.nextOffset !== null) fail();
    } else if (!exact(map, ['offset', 'total', 'ids', 'selectedId', 'orderSha256'])
      || !Number.isInteger(map.offset) || map.offset < 0 || !Number.isInteger(map.total) || map.total <= map.offset || map.total > 1200
      || !Array.isArray(map.ids) || map.ids.length !== Math.min(map.total - map.offset, 120)
      || new Set(map.ids).size !== map.ids.length || map.ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/u.test(id))
      || map.total === map.ids.length && !map.ids.includes(selectedId)
      || map.selectedId !== selectedId || !/^[a-f0-9]{64}$/u.test(map.orderSha256)
      || v.nextOffset !== (map.offset + map.ids.length < map.total ? map.offset + map.ids.length : null)) fail();
  }
  if (Object.hasOwn(v, 'embeddedTextPath') && (!semantic || !validEmbeddedTextPath(v.embeddedTextPath)
    || !v.documentReference || v.controls.length || v.credentialContentOmitted
    || v.nextControlsOffset !== null || v.fieldChecks || v.listViewport || v.rowViewport || v.verifiedDocumentUrl || v.embeddedControlPath)) fail();
  if (Object.hasOwn(v, 'embeddedControlPath') && (!semantic || !validEmbeddedTextPath(v.embeddedControlPath)
    || !v.documentReference || v.credentialContentOmitted || v.linkedItems || v.listViewport || v.rowViewport
    || v.verifiedDocumentUrl || v.controls.some(control => Object.hasOwn(control ?? {}, 'url')))) fail();
  const detailMode = Object.hasOwn(v, 'rowDetails');
  if (detailMode && (v.rowDetails !== true || !semantic || v.text !== '' || v.nextOffset !== null
    || v.credentialContentOmitted || v.embeddedTextPath || v.embeddedControlPath || v.controls.length > 8
    || v.controls.some(control => control?.role !== 'row'))) fail();
  const listMode = Object.hasOwn(v, 'listViewport') || v.controls.some(control => control?.role === 'listitem');
  if (listMode && (!semantic || v.text !== '' || v.nextOffset !== null || v.rowViewport || v.credentialContentOmitted
    || v.controls.length > 5 || v.controls.some(control => control?.role !== 'listitem'))) fail();
  const listFields = Object.hasOwn(v, 'listFields');
  if (listFields && (v.listFields !== true || v.title !== '' || !v.listViewport || !v.documentReference
    || new URL(v.documentReference).protocol !== 'https:'
    || v.embeddedTextPath || v.embeddedControlPath || v.verifiedDocumentUrl || v.pageUrl || v.pageVerified || v.fieldChecks || v.linkedItems)) fail();
  if (Object.hasOwn(v, 'credentialContentOmitted') && (v.credentialContentOmitted !== true
    || !v.scanLimited || v.title !== '' || v.documentReference || v.fieldChecks
    || v.controls.some(control => Object.hasOwn(control ?? {}, 'url') || control?.role === 'row'))) fail();
  let linkTargetBytes = 0;
  for (const c of v.controls) {
    const hasUrl = Object.hasOwn(c || {}, 'url');
    const hasOptions = Object.hasOwn(c || {}, 'options');
    const hasRowIndex = Object.hasOwn(c || {}, 'rowIndex');
    const hasCells = Object.hasOwn(c || {}, 'cells');
    const itemText = Object.hasOwn(c || {}, 'itemText'), itemTextLimited = Object.hasOwn(c || {}, 'itemTextLimited');
    const itemTop = Object.hasOwn(c || {}, 'itemTop');
    const focused = Object.hasOwn(c || {}, 'focused');
    const scrollport = c?.role === 'scrollport';
    if ((c?.role === 'rendered-item' || scrollport) && (!semantic || v.credentialContentOmitted || v.scanLimited || v.title !== '' || v.text !== ''
      || v.controls.length !== 1 || v.nextControlsOffset !== null || v.nextOffset !== null
      || c.label !== '' || !exact(c, ['role', 'label', 'x', 'y', ...(scrollport ? ['viewport'] : [])]))) fail();
    if (scrollport && (!v.documentReference || v.pageUrl || !exact(c.viewport, ['top', 'remaining', 'height'])
      || !Object.values(c.viewport).every(geometry) || c.viewport.height < 1 || c.viewport.height > v.height)) fail();
    if (focused && (!semantic || v.credentialContentOmitted || c.role !== 'textbox' || c.label !== '' || c.focused !== true)) fail();
    if (itemText !== listMode || itemText && !string(c.itemText, 1600)
      || itemTextLimited && (!itemText || c.itemTextLimited !== true)
      || itemTop && (!itemText || !Number.isInteger(c.itemTop) || c.itemTop < 0 || c.itemTop > 99_999_999)) fail();
    if (hasRowIndex && (c.role !== 'row' || !Number.isInteger(c.rowIndex) || c.rowIndex < 1 || c.rowIndex > 99_999_999)) fail();
    if (hasCells !== detailMode || hasCells && (!Array.isArray(c.cells) || c.cells.length > 4
      || c.cells.some((cell, index) => !exact(cell, ['column', 'label', 'value'])
        || !Number.isInteger(cell.column) || cell.column < 1 || cell.column > 9999
        || index > 0 && cell.column <= c.cells[index - 1].column
        || !string(cell.label, 120) || !cell.label || !string(cell.value, 120) || !cell.value))) fail();
    const flags = ['checked', 'selected'].filter(key => Object.hasOwn(c || {}, key));
    if (listFields && (!itemTop || typeof c?.selected !== 'boolean')) fail();
    if (!exact(c, ['role', 'label', 'x', 'y', ...(scrollport ? ['viewport'] : []), ...(hasUrl ? ['url'] : []), ...(hasOptions ? ['options'] : []),
      ...(hasRowIndex ? ['rowIndex'] : []), ...(hasCells ? ['cells'] : []), ...(itemText ? ['itemText'] : []), ...(itemTextLimited ? ['itemTextLimited'] : []),
      ...(itemTop ? ['itemTop'] : []), ...(focused ? ['focused'] : []), ...flags])
      || !['link', 'button', 'textbox', 'select', ...(semantic ? ['combobox', 'option', 'checkbox', 'radio', 'menuitem', 'row', 'listitem', 'rendered-item', 'scrollport'] : [])].includes(c.role)
      || !string(c.label, listMode ? 480 : 120) || !Number.isInteger(c.x) || !Number.isInteger(c.y)
      || c.x < 0 || c.x >= v.width || c.y < 0 || c.y >= v.height) fail();
    for (const flag of flags) if (!semantic || typeof c[flag] !== 'boolean'
      || !(flag === 'checked' ? ['checkbox', 'radio'] : ['option', 'row', ...(listFields ? ['listitem'] : [])]).includes(c.role)) fail();
    if (hasOptions && (c.role !== 'select' || !Array.isArray(c.options) || !c.options.length
      || c.options.some((option, position) => !exact(option, ['index', 'label', 'selected', 'disabled'])
        || !Number.isSafeInteger(option.index) || option.index < 0 || position > 0 && option.index <= c.options[position - 1].index
        || !string(option.label, 240) || typeof option.selected !== 'boolean' || typeof option.disabled !== 'boolean'))) fail();
    if (hasUrl) {
      if (c.role !== 'link' || typeof c.url !== 'string' || readableLinkUrl(c.url) !== c.url) fail();
      linkTargetBytes += Buffer.byteLength(JSON.stringify({ url: c.url }));
      if (linkTargetBytes > 8192) fail();
    }
  }
  if (Buffer.byteLength(JSON.stringify(v)) > 40_000) fail();
  return v;
}

/** Only fixed reviewed functions and host policy enter the isolated
 * script. No page code, selector, caller source or text content is evaluated.
 */
export const buildTextObserverScript = (includeLinkTargets = false, semanticControls = false, fieldPolicy = null,
  redactCredentialForms = false, standaloneBrowser = false, linkedItemPolicy = null, errorOnly = false, domAccess = false) =>
  `(${installTextObserver.toString()})(${readableLinkUrl.toString()},${includeLinkTargets === true},(${createUtf16TextPolicy.toString()})(),${semanticControls === true},${JSON.stringify(fieldPolicy)},${validBusinessFieldChecks.toString()},${redactCredentialForms === true},${standaloneBrowser === true},${visualOptionLabel.toString()},${JSON.stringify(linkedItemPolicy)},${validVisualControlMatch.toString()},${errorOnly === true},${standaloneBrowser && domAccess && !errorOnly ? readStandaloneDom.toString() : "null"},${standaloneBrowser ? selectProtectedVerificationField.toString() : "null"},${standaloneBrowser ? locateSecretControls.toString() : "null"});`;
